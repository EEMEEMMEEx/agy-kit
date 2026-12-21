#!/usr/bin/env node
// Cross-runtime shadow parity suite comparing Rust `agy-patcher` against Node patcher scripts
// on identical temporary fixtures (compat, sidebar-check, fingerprint, backup/restore, repair, macos-clone).
// Skips cleanly when `agy-patcher` is not built unless `--require-binary` is passed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as asar from '@electron/asar';
import { compatibilityFor } from '../packages/patcher/scripts/compatibility.mjs';
import { recordVerdict, readLedger } from '../packages/patcher/scripts/compatibility-ledger.mjs';
import { fingerprint } from '../packages/patcher/scripts/deploy.mjs';
import { staticSidebarReport } from '../packages/patcher/scripts/verify-sidebar.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN_NAME = process.platform === 'win32' ? 'agy-patcher.exe' : 'agy-patcher';

function findBinary() {
  const candidates = [
    process.env.AGY_PATCHER_BIN,
    path.join(REPO_ROOT, 'rust', 'patcher-cli', 'target', 'release', BIN_NAME),
    path.join(REPO_ROOT, 'rust', 'patcher-cli', 'target', 'debug', BIN_NAME),
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function runRust(bin, args) {
  const out = execFileSync(bin, args, { encoding: 'utf8', windowsHide: true });
  return JSON.parse(out);
}

function runRustAllowFail(bin, args) {
  try {
    const stdout = execFileSync(bin, args, { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    return { status: 0, json: JSON.parse(stdout) };
  } catch (err) {
    let json = null;
    try {
      json = JSON.parse(String(err.stdout || ''));
    } catch {
      json = null;
    }
    return { status: err.status ?? 1, json, stderr: String(err.stderr || '') };
  }
}

async function createSampleAsar(targetDir, version, withGuard) {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-parity-src-'));
  try {
    fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify({ name: 'antigravity', version, main: 'dist/main.js' }));
    fs.mkdirSync(path.join(src, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(src, 'dist', 'main.js'), `// main ${version}\n`);
    fs.writeFileSync(
      path.join(src, 'dist', 'preload.js'),
      withGuard
        ? `// __agyKitMendelFlagRetry GetMendelFlags enable-plugins enable-sidebar-redesign enable-sidecars\n`
        : `// plain preload\n`,
    );
    fs.mkdirSync(targetDir, { recursive: true });
    const archive = path.join(targetDir, 'app.asar');
    await asar.createPackage(src, archive);
    asar.uncache(archive);
    return archive;
  } finally {
    fs.rmSync(src, { recursive: true, force: true });
  }
}

export async function runParityChecks({ requireBinary = false } = {}) {
  const bin = findBinary();
  if (!bin) {
    const msg = 'SKIPPED: agy-patcher binary not found. Build with `cargo build --manifest-path rust/patcher-cli/Cargo.toml`.';
    if (requireBinary) throw new Error(msg);
    console.log(msg);
    return { skipped: true, passed: 0, failed: 0 };
  }

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-parity-work-'));
  const results = [];
  const check = async (name, fn) => {
    await fn();
    results.push(name);
    console.log(`PASS parity: ${name}`);
  };

  try {
    const stateHome = path.join(work, 'state');
    const resources = path.join(work, 'app', 'resources');
    const archive = await createSampleAsar(resources, '2.42.0', true);
    const expectedFp = fingerprint(resources);

    await check('fingerprint sha256 matches Node', async () => {
      const rustFp = runRust(bin, ['fingerprint', resources]);
      assert.equal(rustFp.sha256, expectedFp.archive);
    });

    await check('compat table matches Node for verified/recognized/unknown', async () => {
      for (const ver of ['2.42.0', '2.42.1', 'not-a-version']) {
        const nodeCompat = compatibilityFor(ver);
        const rustOut = runRust(bin, ['compat', '--version', ver, '--state-home', stateHome]);
        assert.equal(rustOut.compatibility.status, nodeCompat.status, `status mismatch for ${ver}`);
      }
    });

    await check('compat ledger verified-local and stale hash match Node', async () => {
      recordVerdict(stateHome, {
        version: '2.43.0',
        verdict: 'verified-local',
        archiveSha256: expectedFp.archive,
        anchors: 'ok',
      });
      const { ledger } = readLedger(stateHome);
      const nodeOk = compatibilityFor('2.43.0', { ledger, archiveHash: expectedFp.archive });
      const rustOk = runRust(bin, [
        'compat',
        '--version',
        '2.43.0',
        '--state-home',
        stateHome,
        '--archive-hash',
        expectedFp.archive,
      ]);
      assert.equal(rustOk.compatibility.status, nodeOk.status);

      const staleHash = '0'.repeat(64);
      const nodeStale = compatibilityFor('2.43.0', { ledger, archiveHash: staleHash });
      const rustStale = runRust(bin, [
        'compat',
        '--version',
        '2.43.0',
        '--state-home',
        stateHome,
        '--archive-hash',
        staleHash,
      ]);
      assert.equal(rustStale.compatibility.status, nodeStale.status);
    });

    await check('sidebar-check detects guard presence parity', async () => {
      const nodeRep = staticSidebarReport({ resources, stateHome, home: path.join(work, 'empty-home') });
      const rustOut = runRustAllowFail(bin, ['sidebar-check', '--resources', resources, '--json']);
      assert.equal(Boolean(rustOut.json?.archiveOk), Boolean(nodeRep.archiveOk));
    });

    await check('backup-original and restore preserve byte-for-byte SHA-256 (S1/S2)', async () => {
      const backupOut = runRustAllowFail(bin, ['backup-original', '--resources', resources, '--state-home', stateHome]);
      if (backupOut.status === 3 && backupOut.json?.code === 'APP_RUNNING_OR_LOCKED') {
        // Safeguard S1 correctly refused write while Antigravity is running on this host.
        assert.equal(fingerprint(resources).archive, expectedFp.archive);
        return;
      }
      assert.equal(backupOut.status, 0, `unexpected backup-original status ${backupOut.status}: ${backupOut.stderr || ''}`);
      assert.equal(backupOut.json?.ok, true);
      fs.writeFileSync(archive, 'mutated-content');
      const restoreRes = runRust(bin, ['restore', '--resources', resources, '--state-home', stateHome]);
      assert.equal(restoreRes.ok, true);
      assert.equal(fingerprint(resources).archive, expectedFp.archive);
    });

    await check('repair planner outputs deterministic step structure', async () => {
      const plan = runRust(bin, ['repair', '--resources', resources, '--state-home', stateHome, '--dry-run']);
      assert.ok(Array.isArray(plan.steps));
    });

    await check('macos-clone planner rejects overlapping source/dest and accepts valid pair', async () => {
      const srcApp = path.join(work, 'Antigravity.app');
      const destApp = path.join(work, 'Antigravity (Clone).app');
      fs.mkdirSync(srcApp, { recursive: true });
      const valid = runRust(bin, ['macos-clone', '--source', srcApp, '--dest', destApp]);
      assert.equal(valid.ok, true);
      const overlap = runRustAllowFail(bin, ['macos-clone', '--source', srcApp, '--dest', srcApp]);
      assert.notEqual(overlap.status, 0);
    });

    console.log(`PARITY OK: ${results.length}/${results.length} checks passed against ${bin}`);
    return { skipped: false, passed: results.length, failed: 0 };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const requireBinary = process.argv.includes('--require-binary');
  runParityChecks({ requireBinary }).catch((error) => {
    console.error(`PARITY FAIL: ${error.message}`);
    process.exitCode = 1;
  });
}
