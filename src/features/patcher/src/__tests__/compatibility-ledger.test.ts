import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  LEDGER_FILE,
  MAX_LEDGER_ENTRIES,
  exportLedgerEntry,
  ledgerPath,
  lookupVerdict,
  readLedger,
  recordVerdict,
  summarizeSelfTest,
} from '../../scripts/compatibility-ledger.mjs';
import { compatibilityFor, formatCompatibility } from '../../scripts/compatibility.mjs';
import { proposePromotions } from '../../../../../scripts/promote-compat.mjs';

const dirs: string[] = [];
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-compat-ledger-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('compatibility ledger', () => {
  it('writes, reads, and preserves firstSeen across updates', () => {
    const state = tempDir();
    const first = recordVerdict(
      state,
      {
        version: '2.43.0',
        layoutId: 'shared-ls-defaults-http-port',
        archiveSha256: 'a'.repeat(64),
        verdict: 'pending',
        source: 'reapply-auto',
        anchors: 'pending',
      },
      { now: '2026-12-21T01:00:00.000Z' },
    );
    expect(first.ok).toBe(true);
    expect(first.path).toBe(path.join(state, LEDGER_FILE));

    const second = recordVerdict(
      state,
      {
        version: '2.43.0',
        archiveSha256: 'a'.repeat(64),
        verdict: 'verified-local',
        anchors: 'ok',
        selfTest: { passed: 12, failed: 0, warned: 0, failedIds: [] },
        sidebarStatic: { passed: 4, total: 4, missing: [], archiveOk: true, pluginOk: true },
      },
      { now: '2026-12-21T02:00:00.000Z' },
    );
    expect(second.ok).toBe(true);
    const { ledger, warning } = readLedger(state);
    expect(warning).toBeNull();
    expect(ledger.entries['2.43.0']).toMatchObject({
      verdict: 'verified-local',
      firstSeen: '2026-12-21T01:00:00.000Z',
      lastChecked: '2026-12-21T02:00:00.000Z',
      selfTest: { passed: 12, failed: 0, warned: 0, failedIds: [] },
      sidebarStatic: { passed: 4, total: 4, missing: [], archiveOk: true, pluginOk: true },
    });

    // A subsequent blocked/pending run must never downgrade verified-local.
    recordVerdict(state, { version: '2.43.0', verdict: 'pending', anchors: 'pending' }, { now: '2026-12-21T03:00:00.000Z' });
    expect(readLedger(state).ledger.entries['2.43.0'].verdict).toBe('verified-local');
  });

  it('recovers gracefully from corrupt or wrong-schema ledger files', () => {
    const state = tempDir();
    fs.writeFileSync(ledgerPath(state), '{not json');
    const corrupt = readLedger(state);
    expect(corrupt.ledger.entries).toEqual({});
    expect(corrupt.warning).toBeTruthy();

    fs.writeFileSync(ledgerPath(state), JSON.stringify({ schema: 99, entries: {} }));
    const wrongSchema = readLedger(state);
    expect(wrongSchema.ledger.entries).toEqual({});
    expect(wrongSchema.warning).toContain('schema');
  });

  it('caps stored entries to MAX_LEDGER_ENTRIES keeping newest', () => {
    const state = tempDir();
    for (let i = 0; i < MAX_LEDGER_ENTRIES + 5; i++) {
      const ts = new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString();
      recordVerdict(
        state,
        { version: `2.50.${i}`, verdict: 'verified-local', archiveSha256: String(i).padStart(64, '0') },
        { now: ts },
      );
    }
    const { ledger } = readLedger(state);
    expect(Object.keys(ledger.entries).length).toBe(MAX_LEDGER_ENTRIES);
    expect(ledger.entries['2.50.0']).toBeUndefined();
    expect(ledger.entries[`2.50.${MAX_LEDGER_ENTRIES + 4}`]).toBeDefined();
  });

  it('marks verified-local as stale when archive hash changes', () => {
    const state = tempDir();
    recordVerdict(state, {
      version: '2.44.0',
      verdict: 'verified-local',
      archiveSha256: '1'.repeat(64),
    });
    const { ledger } = readLedger(state);
    expect(lookupVerdict(ledger, '2.44.0', '1'.repeat(64))).toMatchObject({ stale: false });
    expect(lookupVerdict(ledger, '2.44.0', '2'.repeat(64))).toMatchObject({ stale: true });

    const matched = compatibilityFor('2.44.0', { ledger, archiveHash: '1'.repeat(64) });
    expect(matched.status).toBe('verified-local');
    expect(formatCompatibility(matched)).toContain('verified on this machine');

    const drifted = compatibilityFor('2.44.0', { ledger, archiveHash: '2'.repeat(64) });
    expect(drifted.status).toBe('untested');
    expect(drifted.stale).toBe(true);
  });

  it('enforces shipped verified > verified-local > recognized > failed-local > untested', () => {
    const state = tempDir();
    recordVerdict(state, { version: '2.42.0', verdict: 'failed-local', archiveSha256: 'a'.repeat(64) });
    recordVerdict(state, { version: '2.42.1', verdict: 'verified-local', archiveSha256: 'b'.repeat(64) });
    recordVerdict(state, { version: '2.44.0', verdict: 'failed-local', archiveSha256: 'c'.repeat(64) });
    const { ledger } = readLedger(state);
    expect(compatibilityFor('2.42.0', { ledger, archiveHash: 'a'.repeat(64) }).status).toBe('verified');
    expect(compatibilityFor('2.43.0', { ledger, archiveHash: 'a'.repeat(64) }).status).toBe('verified');
    expect(compatibilityFor('2.43.1', { ledger, archiveHash: 'a'.repeat(64) }).status).toBe('verified');
    expect(compatibilityFor('2.42.1', { ledger, archiveHash: 'b'.repeat(64) }).status).toBe('verified-local');
    expect(compatibilityFor('2.42.2', { ledger }).status).toBe('recognized');
    expect(compatibilityFor('2.44.0', { ledger, archiveHash: 'c'.repeat(64) }).status).toBe('failed-local');
    expect(compatibilityFor('2.45.0', { ledger }).status).toBe('untested');
  });

  it('summarizes selfTest and proposes promotions via promote-compat helper', () => {
    const summary = summarizeSelfTest({
      checks: [
        { id: 'a', status: 'pass' },
        { id: 'b', status: 'warn' },
        { id: 'c', status: 'fail' },
      ],
    });
    expect(summary).toEqual({ passed: 1, failed: 1, warned: 1, failedIds: ['c'] });

    const state = tempDir();
    recordVerdict(state, {
      version: '2.44.0',
      verdict: 'verified-local',
      archiveSha256: 'd'.repeat(64),
      selfTest: { passed: 12, failed: 0, warned: 0, failedIds: [] },
    });
    const exported = exportLedgerEntry(readLedger(state).ledger, '2.44.0');
    const proposals = proposePromotions(exported);
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({ version: '2.44.0', targetRow: 'new-row' });
  });
});
