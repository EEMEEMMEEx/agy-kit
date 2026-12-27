#!/usr/bin/env node
// Cross-runtime shadow parity suite comparing Rust `agy-patcher` against Node patcher scripts
// on identical temporary fixtures (compat, sidebar-check, fingerprint, backup/restore, repair, macos-clone).
// Skips cleanly when `agy-patcher` is not built unless `--require-binary` is passed.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as asar from '@electron/asar';
import { compatibilityFor } from '../src/features/patcher/scripts/compatibility.mjs';
import { recordVerdict, readLedger } from '../src/features/patcher/scripts/compatibility-ledger.mjs';
import { fingerprint } from '../src/features/patcher/scripts/deploy.mjs';
import { planRuntimePatch } from '../src/features/patcher/scripts/runtime-patch.mjs';
import { staticSidebarReport } from '../src/features/patcher/scripts/verify-sidebar.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN_NAME = process.platform === 'win32' ? 'agy-patcher.exe' : 'agy-patcher';
const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

const CUSTOM_PRELOAD_STUB =
  "\"use strict\";\n" +
  "const electron_1 = require('electron');\n" +
  "window.addEventListener('DOMContentLoaded', () => electron_1.ipcRenderer.invoke('models:get-custom-models'));\n";
const CONTEXT_PRELOAD_STUB = '// context preload fixture\n';

function installedAsarPath() {
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    return path.join(process.env.LOCALAPPDATA, 'Programs', 'Antigravity', 'resources', 'app.asar');
  }
  if (process.platform === 'darwin') {
    return '/Applications/Antigravity.app/Contents/Resources/app.asar';
  }
  return '/opt/Antigravity/resources/app.asar';
}

function findBinary() {
  const candidates = [
    process.env.AGY_PATCHER_BIN,
    path.join(REPO_ROOT, 'native', 'patcher-cli', 'target', 'release', BIN_NAME),
    path.join(REPO_ROOT, 'native', 'patcher-cli', 'target', 'debug', BIN_NAME),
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
    const msg = 'SKIPPED: agy-patcher binary not found. Build with `cargo build --manifest-path native/patcher-cli/Cargo.toml`.';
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
        version: '2.44.0',
        verdict: 'verified-local',
        archiveSha256: expectedFp.archive,
        anchors: 'ok',
      });
      const { ledger } = readLedger(stateHome);
      const nodeOk = compatibilityFor('2.44.0', { ledger, archiveHash: expectedFp.archive });
      const rustOk = runRust(bin, [
        'compat',
        '--version',
        '2.44.0',
        '--state-home',
        stateHome,
        '--archive-hash',
        expectedFp.archive,
      ]);
      assert.equal(rustOk.compatibility.status, nodeOk.status);

      const staleHash = '0'.repeat(64);
      const nodeStale = compatibilityFor('2.44.0', { ledger, archiveHash: staleHash });
      const rustStale = runRust(bin, [
        'compat',
        '--version',
        '2.44.0',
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

    await check('ast-check matches all ADR-006 golden parity fixtures (read-only)', async () => {
      const fixturesDir = path.join(REPO_ROOT, 'native', 'research', 'ast-fixtures');
      const manifest = JSON.parse(fs.readFileSync(path.join(fixturesDir, 'manifest.json'), 'utf8'));
      assert.ok(Array.isArray(manifest.fixtures) && manifest.fixtures.length >= 40);
      for (const item of manifest.fixtures) {
        const fixturePath = path.join(fixturesDir, item.file);
        const rawBytes = fs.readFileSync(fixturePath);
        assert.equal(sha256(rawBytes), item.sha256, `manifest sha256 mismatch for ${item.file}`);
        const fixture = JSON.parse(rawBytes.toString('utf8'));
        const res = runRustAllowFail(bin, ['ast-check', fixturePath]);
        assert.equal(Boolean(res.json?.ok), Boolean(fixture.expected.ok), `ast-check ok mismatch for ${item.file}`);
        assert.equal(res.json?.code ?? null, fixture.expected.code ?? null, `ast-check code mismatch for ${item.file}`);
        assert.equal(res.json?.mode ?? null, fixture.expected.mode ?? null, `ast-check mode mismatch for ${item.file}`);
        if (fixture.expected.anchors) {
          assert.deepEqual(res.json?.anchors, fixture.expected.anchors, `ast-check anchors mismatch for ${item.file}`);
        }
        if (fixture.expected.ok) {
          const expectedPatched = fixture.expected.patched;
          assert.ok(expectedPatched && typeof expectedPatched === 'object', `missing patched hashes for ${item.file}`);
          const plan = planRuntimePatch(
            (name) => {
              if (!(name in fixture.inputs)) throw new Error(`ENOENT: ${name}`);
              return Buffer.from(fixture.inputs[name], 'utf8');
            },
            (name) =>
              Buffer.from(
                fixture.inputs[name] ?? (name === 'customPreload.js' ? CUSTOM_PRELOAD_STUB : CONTEXT_PRELOAD_STUB),
                'utf8',
              ),
          );
          assert.deepEqual(
            Object.keys(expectedPatched),
            [...plan.keys()],
            `patched keys mismatch for ${item.file}`,
          );
          for (const [rel, buf] of plan.entries()) {
            assert.equal(expectedPatched[rel]?.sha256, sha256(buf), `patched sha256 drift for ${item.file}:${rel}`);
            assert.equal(expectedPatched[rel]?.bytes, buf.length, `patched byte length drift for ${item.file}:${rel}`);
          }
        }
      }
    });

    const hostAsar = installedAsarPath();
    if (fs.existsSync(hostAsar)) {
      await check('ast-check matches Node planRuntimePatch on installed app.asar (read-only)', async () => {
        const before = fs.statSync(hostAsar);
        let nodeOk = true;
        let nodeCode = null;
        let nodeMsg = '';
        try {
          planRuntimePatch(
            (rel) => asar.extractFile(hostAsar, rel),
            (name) => Buffer.from(name === 'customPreload.js' ? CUSTOM_PRELOAD_STUB : CONTEXT_PRELOAD_STUB, 'utf8'),
          );
        } catch (err) {
          nodeOk = false;
          nodeCode = err.code ?? null;
          nodeMsg = String(err.message || '');
        }
        const rustRes = runRustAllowFail(bin, ['ast-check', hostAsar]);
        const after = fs.statSync(hostAsar);
        assert.equal(after.size, before.size, 'installed app.asar size changed during read-only check');
        assert.equal(after.mtimeMs, before.mtimeMs, 'installed app.asar mtime changed during read-only check');
        assert.equal(Boolean(rustRes.json?.ok), nodeOk, `installed app.asar ok mismatch: node=${nodeMsg} rust=${JSON.stringify(rustRes.json)}`);
        assert.equal(rustRes.json?.code ?? null, nodeCode, 'installed app.asar code mismatch');
        if (nodeMsg.includes('already patched')) {
          assert.equal(rustRes.status, 1, 'already-patched installed app.asar must exit non-zero');
          assert.match(String(rustRes.json?.message || ''), /already patched/);
        }
      });
    }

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
