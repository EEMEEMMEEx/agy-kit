#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LEGACY_LITERAL_SCAN_RE } from '../src/core/migration/legacy-vocabulary.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const EXEMPT_EXACT = new Set([
  'src/core/migration/legacy-vocabulary.mjs',
  'LICENSE',
  'NOTICE',
  'UPSTREAM.md',
]);

const EXEMPT_PREFIXES = [
  'licenses/',
  '.git/',
];

const V2_PREFIXES = [
  'bin/',
  'src/core/',
  'src/installer/',
  'src/cli/main.mjs',
  'src/features/patch/',
  'src/features/routing/',
  'src/features/accounts/',
  'src/features/models/',
  'src/features/gateway/index.mjs',
  'tools/',
  'tests/unit/core/',
  'tests/unit/features/',
  'tests/unit/cli/root-cli-and-runner.test.mjs',
  'tests/integration/',
];

function isExempt(relPosix) {
  if (EXEMPT_EXACT.has(relPosix)) return true;
  if (relPosix.endsWith('.lock') || relPosix === 'package-lock.json') return true;
  if (relPosix.startsWith('agy-kit v2.0.0') && relPosix.endsWith('.md')) return true;
  if (EXEMPT_PREFIXES.some((prefix) => relPosix.startsWith(prefix))) return true;
  return false;
}

function listCandidateFiles(scope) {
  if (scope === 'v2') {
    const out = [];
    const walk = (target) => {
      if (!fs.existsSync(target)) return;
      const rootStat = fs.lstatSync(target);
      if (rootStat.isSymbolicLink()) return;
      if (rootStat.isFile()) {
        out.push(path.relative(ROOT, target).replace(/\\/g, '/'));
        return;
      }
      for (const entry of fs.readdirSync(target).sort()) {
        walk(path.join(target, entry));
      }
    };
    for (const prefix of V2_PREFIXES) {
      walk(path.join(ROOT, prefix));
    }
    return out.sort();
  }
  const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' })
    .split(/\r?\n/)
    .filter(Boolean);
  return tracked.map((p) => p.replace(/\\/g, '/')).sort();
}

const argv = process.argv.slice(2);
const scopeIdx = argv.indexOf('--scope');
const scope = scopeIdx >= 0 && argv[scopeIdx + 1] ? argv[scopeIdx + 1] : 'all';
const reportOnly = argv.includes('--report');
const jsonMode = argv.includes('--json');

const files = listCandidateFiles(scope);
const hits = [];

for (const rel of files) {
  if (isExempt(rel)) continue;
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) continue;
  const buf = fs.readFileSync(full);
  if (buf.includes(0)) continue; // skip binary files
  const lines = buf.toString('utf8').split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    if (LEGACY_LITERAL_SCAN_RE.test(lines[i])) {
      hits.push({ file: rel, line: i + 1, text: lines[i].trim().slice(0, 120) });
    }
  }
}

if (jsonMode) {
  console.log(JSON.stringify({ ok: hits.length === 0, scope, scannedFiles: files.length, hitCount: hits.length, hits }, null, 2));
} else if (hits.length === 0) {
  console.log(`legacy-name-scan (${scope}): CLEAN (${files.length} files scanned)`);
} else {
  const byDir = new Map();
  for (const h of hits) {
    const key = h.file.split('/').slice(0, 2).join('/');
    byDir.set(key, (byDir.get(key) || 0) + 1);
  }
  console.log(`legacy-name-scan (${scope}): ${hits.length} hit(s) across ${files.length} scanned files`);
  for (const [dir, count] of Array.from(byDir.entries()).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${dir}: ${count}`);
  }
  if (!reportOnly && scope === 'v2') {
    for (const h of hits.slice(0, 20)) {
      console.log(`  ${h.file}:${h.line}: ${h.text}`);
    }
  }
}

if (!reportOnly && hits.length > 0) {
  process.exit(1);
}
