import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createRehydrateGuard,
  extractRehydrateContext,
  redactSensitiveText,
  scanTranscriptJsonlBounded
} from '../lib/rehydrate.mjs';

test('redactSensitiveText strips API keys, tokens, and private keys', () => {
  const input = [
    'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig',
    'openai=sk-proj-1234567890abcdefghijklmnop',
    'google=AIzaSyA1234567890abcdefghijklmnopqrstuv',
    'gh=ghp_1234567890abcdefghijklmnopqrstuv',
    'aws=AKIAIOSFODNN7EXAMPLE',
    '-----BEGIN RSA PRIVATE KEY-----\nabc123\n-----END RSA PRIVATE KEY-----'
  ].join('\n');
  const clean = redactSensitiveText(input);
  assert.doesNotMatch(clean, /sk-proj-/);
  assert.doesNotMatch(clean, /AIzaSyA/);
  assert.doesNotMatch(clean, /ghp_/);
  assert.doesNotMatch(clean, /AKIAIOSFODNN7EXAMPLE/);
  assert.doesNotMatch(clean, /eyJhbGci/);
  assert.doesNotMatch(clean, /abc123/);
  assert.match(clean, /\[REDACTED/);
});

test('scanTranscriptJsonlBounded tail-scans large files and tolerates corrupt lines', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-rehydrate-scan-'));
  try {
    const file = join(dir, 'transcript.jsonl');
    const lines = [];
    for (let i = 0; i < 40; i++) {
      lines.push(JSON.stringify({ role: 'user', text: `Goal #${i} ${'x'.repeat(250)}` }));
    }
    lines.push('{corrupt json line');
    lines.push(JSON.stringify({ role: 'assistant', path: 'src/app.mjs', text: 'Done' }));
    writeFileSync(file, lines.join('\n') + '\n', 'utf8');

    const res = scanTranscriptJsonlBounded(file, { maxBytes: 4096, maxRecords: 50 });
    assert.equal(res.truncated, true);
    assert.ok(res.records.length > 0 && res.records.length < 41);
    assert.equal(res.records[res.records.length - 1].path, 'src/app.mjs');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('extractRehydrateContext respects maxBytes budget and redacts secrets', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-rehydrate-extract-'));
  try {
    const file = join(dir, 'transcript.jsonl');
    const rows = [
      { role: 'user', text: 'Fix login with token sk-ant-secret1234567890abcdef' },
      { role: 'tool', args: { path: 'src/auth.mjs' }, error: 'Error: EACCES permission denied' },
      { role: 'user', text: 'Long goal ' + 'word '.repeat(800) }
    ];
    writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n') + '\n', 'utf8');

    const out = extractRehydrateContext({
      transcriptPath: file,
      conversationId: 'conv-123',
      checkpointStep: 42,
      maxBytes: 2048,
      includeGit: false
    });
    assert.equal(out.ok, true);
    assert.ok(out.bytes <= 2048);
    assert.doesNotMatch(out.markdown, /sk-ant-secret/);
    assert.match(out.markdown, /src\/auth\.mjs/);
    assert.match(out.markdown, /EACCES/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createRehydrateGuard prevents livelock and detects step-count compaction', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-rehydrate-guard-'));
  try {
    const guard = createRehydrateGuard(dir, { maxSnapshots: 2 });
    assert.equal(guard.observeStepCount('c1', 12).compacted, false);
    assert.equal(guard.observeStepCount('c1', 5).compacted, true);

    assert.equal(guard.shouldTrigger('c1', 'PostCompact:5'), true);
    const saved = guard.recordSnapshot('c1', 'PostCompact:5', '# Snapshot c1\n');
    assert.ok(saved);
    assert.equal(guard.shouldTrigger('c1', 'PostCompact:5'), false);
    assert.equal(guard.shouldTrigger('c1', 'PostCompact:8'), true);
    assert.equal(guard.readSnapshot('c1'), '# Snapshot c1\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
