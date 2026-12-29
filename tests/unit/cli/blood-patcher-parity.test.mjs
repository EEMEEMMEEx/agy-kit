import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as asar from '@electron/asar';
import { compatibilityFor } from '../../../src/features/patcher/scripts/compatibility.mjs';
import { recordVerdict, readLedger } from '../../../src/features/patcher/scripts/compatibility-ledger.mjs';
import { fingerprint, stateDirectory } from '../../../src/features/patcher/scripts/deploy.mjs';
import { planRuntimePatch } from '../../../src/features/patcher/scripts/runtime-patch.mjs';
import { staticSidebarReport } from '../../../src/features/patcher/scripts/verify-sidebar.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const BIN_NAME = process.platform === 'win32' ? 'agy-patcher.exe' : 'agy-patcher';
const BLOOD_PATCHER = path.join(REPO_ROOT, 'target', 'blood', BIN_NAME);
const PACKAGE_VERSION = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')).version;
const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

const CUSTOM_PRELOAD_STUB =
  "\"use strict\";\n" +
  "const electron_1 = require('electron');\n" +
  "window.addEventListener('DOMContentLoaded', () => electron_1.ipcRenderer.invoke('models:get-custom-models'));\n";
const CONTEXT_PRELOAD_STUB = '// context preload fixture\n';

function hasBin() {
  return fs.existsSync(BLOOD_PATCHER);
}

function runPatcher(args) {
  const out = execFileSync(BLOOD_PATCHER, args, { encoding: 'utf8', windowsHide: true });
  return JSON.parse(out);
}

function runPatcherAllowFail(args) {
  try {
    const stdout = execFileSync(BLOOD_PATCHER, args, {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, json: JSON.parse(stdout), stderr: '' };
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

async function createSampleAsar(targetDir, version, { withMarker = false, withGuard = true } = {}) {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-bl-asar-src-'));
  try {
    fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify({ name: 'antigravity', version, main: 'dist/main.js' }));
    fs.mkdirSync(path.join(src, 'dist'), { recursive: true });
    fs.writeFileSync(
      path.join(src, 'dist', 'main.js'),
      withMarker ? `/* agy-kit: vendor-runtime-v2 */\n// main ${version}\n` : `// main ${version}\n`,
    );
    fs.writeFileSync(
      path.join(src, 'dist', 'preload.js'),
      withGuard
        ? '// __agyKitMendelFlagRetry GetMendelFlags enable-plugins enable-sidebar-redesign enable-sidecars\n'
        : '// plain preload\n',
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

function writeValidPatchState({ stateHome, origResources, patchedResources, version = '2.42.0' }) {
  const original = fingerprint(origResources);
  const patched = fingerprint(patchedResources);
  const slug = String(version).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 50) || 'unknown';
  const backupId = `v-${slug}-${sha256(JSON.stringify(original)).slice(0, 16)}`;
  const stateDir = stateDirectory(patchedResources, { stateHome });
  const backupDir = path.join(stateDir, 'backups', backupId);
  fs.mkdirSync(backupDir, { recursive: true });
  fs.copyFileSync(path.join(origResources, 'app.asar'), path.join(backupDir, 'app.asar'));
  fs.writeFileSync(
    path.join(stateDir, 'state.json'),
    JSON.stringify({ schema: 2, version, backupId, original, patched }, null, 2) + '\n',
  );
  return { stateDir, backupDir, backupId, original, patched };
}

test('Blood agy-patcher matches Node fingerprint, asar-info, compat, and ledger drift', { skip: !hasBin() }, async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-bl-patcher-'));
  try {
    const stateHome = path.join(work, 'state');
    const resources = path.join(work, 'app', 'resources');
    await createSampleAsar(resources, '2.42.0', { withMarker: false, withGuard: true });
    const expectedFp = fingerprint(resources);

    const bFp = runPatcher(['fingerprint', resources]);
    assert.equal(bFp.sha256, expectedFp.archive);

    const entries = runPatcher(['asar-info', path.join(resources, 'app.asar')]);
    assert.deepEqual(
      entries.map((e) => e.path).sort(),
      ['dist/main.js', 'dist/preload.js', 'package.json'],
    );

    for (const ver of ['2.42.0', '2.42.1', '2.43.1', '2.44.0', '2.42.0-beta.1', '2..42..0', 'not-a-version']) {
      const nodeCompat = compatibilityFor(ver);
      const bOut = runPatcher(['compat', '--version', ver, '--state-home', stateHome]);
      assert.equal(bOut.compatibility.status, nodeCompat.status, `status mismatch for ${ver}`);
    }

    // Record via Node and read via Blood, then record via Blood and read via Node.
    recordVerdict(stateHome, {
      version: '2.44.0',
      verdict: 'verified-local',
      archiveSha256: expectedFp.archive,
      anchors: 'ok',
    });
    const { ledger } = readLedger(stateHome);
    const nodeOk = compatibilityFor('2.44.0', { ledger, archiveHash: expectedFp.archive });
    const bOk = runPatcher(['compat', '--version', '2.44.0', '--state-home', stateHome, '--archive-hash', expectedFp.archive]);
    assert.equal(bOk.compatibility.status, nodeOk.status);

    const staleHash = '0'.repeat(64);
    const nodeStale = compatibilityFor('2.44.0', { ledger, archiveHash: staleHash });
    const bStale = runPatcher(['compat', '--version', '2.44.0', '--state-home', stateHome, '--archive-hash', staleHash]);
    assert.equal(bStale.compatibility.status, nodeStale.status);
    assert.equal(bStale.compatibility.stale, true);

    const rec = runPatcher(['compat-record', '--version', '2.45.0', '--verdict', 'failed-local', '--state-home', stateHome, '--archive-hash', 'aabbcc']);
    assert.equal(rec.ok, true);
    const { ledger: updated } = readLedger(stateHome);
    assert.equal(updated.entries['2.45.0']?.verdict, 'failed-local');
    assert.equal(updated.entries['2.45.0']?.archiveSha256, 'aabbcc');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

test('Blood agy-patcher sidebar-check, self-test, backup-original/restore, repair, and macos-clone parity', { skip: !hasBin() }, async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-bl-flows-'));
  try {
    const stateHome = path.join(work, 'state');
    const emptyStateHome = path.join(work, 'empty-state');
    const emptyHome = path.join(work, 'empty-home');
    const resources = path.join(work, 'app', 'resources');
    const archive = await createSampleAsar(resources, '2.42.0', { withMarker: false, withGuard: true });
    const expectedFp = fingerprint(resources);

    const versionOut = execFileSync(BLOOD_PATCHER, ['--version'], { encoding: 'utf8', windowsHide: true }).trim();
    assert.equal(versionOut, `agy-patcher ${PACKAGE_VERSION}`);

    // Unpatched sample archive: both Node and Blood report archiveOk === false
    const nodeRep = staticSidebarReport({ resources, stateHome, home: emptyHome });
    const bRep = runPatcherAllowFail(['sidebar-check', '--resources', resources, '--state-home', stateHome, '--home', emptyHome, '--json']);
    assert.equal(Boolean(bRep.json?.archiveOk), Boolean(nodeRep.archiveOk));

    // self-test fails on unpatched archive
    const stUnpatched = runPatcherAllowFail(['self-test', '--resources', resources, '--state-home', stateHome]);
    assert.notEqual(stUnpatched.status, 0);
    assert.equal(stUnpatched.json?.ok, false);

    // Marker-only archive without recorded restore state must NOT pass (Node reports unmanaged/archiveOk=false)
    const patchedResources = path.join(work, 'patched', 'resources');
    await createSampleAsar(patchedResources, '2.42.0', { withMarker: true, withGuard: true });
    const nodeNoState = staticSidebarReport({ resources: patchedResources, stateHome: emptyStateHome, home: emptyHome });
    const bPatchedSbNoState = runPatcherAllowFail(['sidebar-check', '--resources', patchedResources, '--state-home', emptyStateHome, '--home', emptyHome, '--json']);
    assert.equal(Boolean(bPatchedSbNoState.json?.archiveOk), Boolean(nodeNoState.archiveOk));
    assert.equal(bPatchedSbNoState.json?.archiveOk, false);
    const stPatchedNoState = runPatcherAllowFail(['self-test', '--resources', patchedResources, '--state-home', emptyStateHome]);
    assert.notEqual(stPatchedNoState.status, 0);
    assert.equal(stPatchedNoState.json?.ok, false);
    assert.equal(stPatchedNoState.json?.status, 'unmanaged');

    // Missing restore state makes repair plan request reapply
    const planNoState = runPatcher(['repair', '--resources', patchedResources, '--state-home', emptyStateHome]);
    assert.ok(planNoState.steps.some((step) => step.id === 'reapply'));

    // Valid recorded state + verified backup makes self-test and sidebar-check pass
    const recorded = writeValidPatchState({ stateHome, origResources: resources, patchedResources });
    const stPatched = runPatcher(['self-test', '--resources', patchedResources, '--state-home', stateHome]);
    assert.equal(stPatched.ok, true);
    assert.equal(stPatched.status, 'patched');
    assert.equal(stPatched.canonicalCount, 1);
    const bPatchedSb = runPatcherAllowFail(['sidebar-check', '--resources', patchedResources, '--state-home', stateHome, '--home', emptyHome, '--json']);
    assert.equal(bPatchedSb.json?.archiveOk, true);
    assert.equal(bPatchedSb.json?.passed, 3);
    assert.equal(bPatchedSb.json?.pluginOk, false);

    // Corrupting the original backup fails both self-test and sidebar archive check
    fs.writeFileSync(path.join(recorded.backupDir, 'app.asar'), 'corrupt-backup');
    const stBadBackup = runPatcherAllowFail(['self-test', '--resources', patchedResources, '--state-home', stateHome]);
    assert.notEqual(stBadBackup.status, 0);
    assert.equal(stBadBackup.json?.ok, false);
    const bSbBadBackup = runPatcherAllowFail(['sidebar-check', '--resources', patchedResources, '--state-home', stateHome, '--home', emptyHome, '--json']);
    assert.equal(bSbBadBackup.json?.archiveOk, false);

    // Explicit text targets retain marker-only verification
    const textTarget = path.join(work, 'text-target.js');
    fs.writeFileSync(textTarget, '/* agy-kit: vendor-runtime-v2 */\nconsole.log("text target");\n');
    const stText = runPatcher(['self-test', '--target', textTarget]);
    assert.equal(stText.ok, true);
    assert.equal(stText.canonicalCount, 1);

    // Option token in place of flag value must be rejected
    const missingFlag = runPatcherAllowFail(['backup-original', '--resources', resources, '--state-home', '--skip-process-check']);
    assert.notEqual(missingFlag.status, 0);
    assert.match(missingFlag.stderr, /requires --state-home/);

    // Backup/restore (S2/S5) on isolated temp copy
    const badS5 = runPatcherAllowFail(['backup-original', '--resources', resources, '--state-home', path.join(resources, 'bad'), '--skip-process-check']);
    assert.notEqual(badS5.status, 0);

    const bkp = runPatcher(['backup-original', '--resources', resources, '--state-home', stateHome, '--skip-process-check']);
    assert.equal(bkp.ok, true);
    assert.equal(bkp.action, 'created-backup');

    const bkp2 = runPatcher(['backup-original', '--resources', resources, '--state-home', stateHome, '--skip-process-check']);
    assert.equal(bkp2.action, 'preserved-existing-backup');

    fs.writeFileSync(archive, 'mutated-content');
    // Without --version on a corrupt archive, restore must refuse rather than guess a backup version (S2).
    const rstRefused = runPatcherAllowFail(['restore', '--resources', resources, '--state-home', stateHome, '--skip-process-check']);
    assert.notEqual(rstRefused.status, 0);
    // With explicit --version, restore recovers exact byte-for-byte SHA-256.
    const rst = runPatcher(['restore', '--resources', resources, '--state-home', stateHome, '--version', '2.42.0', '--skip-process-check']);
    assert.equal(rst.ok, true);
    assert.equal(fingerprint(resources).archive, expectedFp.archive);

    // Repair plan & macos-clone
    const plan = runPatcher(['repair', '--resources', resources, '--state-home', stateHome, '--dry-run']);
    assert.ok(Array.isArray(plan.steps));
    const srcApp = path.join(work, 'Antigravity.app');
    const dstApp = path.join(work, 'Antigravity (Clone).app');
    const cloneOk = runPatcher(['macos-clone', '--source', srcApp, '--dest', dstApp]);
    assert.equal(cloneOk.ok, true);
    const cloneBad = runPatcherAllowFail(['macos-clone', '--source', srcApp, '--dest', srcApp]);
    assert.notEqual(cloneBad.status, 0);

    // reapply --dry-run produces safe plan without mutating anything
    const dryReapply = runPatcher(['reapply', '--resources', resources, '--state-home', emptyStateHome, '--dry-run']);
    assert.equal(dryReapply.mode, 'dry-run');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

test('Blood agy-patcher ast-check keeps ASCII continuations in Unicode identifiers', { skip: !hasBin() }, () => {
  const fixturesDir = path.join(REPO_ROOT, 'native', 'research', 'ast-fixtures');
  const fixture = JSON.parse(fs.readFileSync(path.join(fixturesDir, '2.17-inline-endpoints.json'), 'utf8'));
  fixture.inputs['dist/main.js'] = "const 模块require = () => {}; 模块require('./proxy');\n" + fixture.inputs['dist/main.js'];
  const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-bl-unicode-'));
  try {
    const fixturePath = path.join(fixtureDir, 'unicode-ident.json');
    fs.writeFileSync(fixturePath, JSON.stringify(fixture));
    const res = runPatcherAllowFail(['ast-check', fixturePath]);
    assert.equal(res.status, 0, JSON.stringify(res));
    assert.equal(res.json?.ok, true);
  } finally {
    fs.rmSync(fixtureDir, { recursive: true, force: true });
  }
});

test('Blood agy-patcher ast-check matches all 45 ADR-006 golden parity fixtures', { skip: !hasBin() }, () => {
  const fixturesDir = path.join(REPO_ROOT, 'native', 'research', 'ast-fixtures');
  const manifest = JSON.parse(fs.readFileSync(path.join(fixturesDir, 'manifest.json'), 'utf8'));
  assert.ok(Array.isArray(manifest.fixtures) && manifest.fixtures.length >= 40);

  for (const item of manifest.fixtures) {
    const fixturePath = path.join(fixturesDir, item.file);
    const rawBytes = fs.readFileSync(fixturePath);
    assert.equal(sha256(rawBytes), item.sha256, `manifest sha256 mismatch for ${item.file}`);
    const fixture = JSON.parse(rawBytes.toString('utf8'));
    const res = runPatcherAllowFail(['ast-check', fixturePath]);
    assert.equal(res.json?.engine, 'blood-anchor-preflight', `unexpected engine for ${item.file}`);
    assert.equal(Boolean(res.json?.ok), Boolean(fixture.expected.ok), `ast-check ok mismatch for ${item.file}: ${JSON.stringify(res.json)}`);
    assert.equal(res.json?.code ?? null, fixture.expected.code ?? null, `ast-check code mismatch for ${item.file}`);
    assert.equal(res.json?.mode ?? null, fixture.expected.mode ?? null, `ast-check mode mismatch for ${item.file}`);
    if (fixture.expected.anchors) {
      assert.deepEqual(res.json?.anchors, fixture.expected.anchors, `ast-check anchors mismatch for ${item.file}`);
    }
    if (fixture.expected.ok) {
      const plan = planRuntimePatch(
        (name) => {
          if (!(name in fixture.inputs)) throw new Error(`ENOENT: ${name}`);
          return Buffer.from(fixture.inputs[name], 'utf8');
        },
        (name) => Buffer.from(fixture.inputs[name] ?? (name === 'customPreload.js' ? CUSTOM_PRELOAD_STUB : CONTEXT_PRELOAD_STUB), 'utf8'),
      );
      assert.deepEqual(Object.keys(fixture.expected.patched), [...plan.keys()]);
    }
  }
});

test('Blood agy-patcher matches Node planRuntimePatch on a read-only COPY of installed app.asar (never touches live install)', { skip: !hasBin() }, () => {
  const hostAsar = process.platform === 'win32' && process.env.LOCALAPPDATA
    ? path.join(process.env.LOCALAPPDATA, 'Programs', 'Antigravity', 'resources', 'app.asar')
    : process.platform === 'darwin'
      ? '/Applications/Antigravity.app/Contents/Resources/app.asar'
      : '/opt/Antigravity/resources/app.asar';
  if (!fs.existsSync(hostAsar)) return;

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-bl-asar-copy-'));
  try {
    const copyAsar = path.join(work, 'app.asar');
    fs.copyFileSync(hostAsar, copyAsar);
    const before = fs.statSync(copyAsar);

    let nodeOk = true;
    let nodeCode = null;
    try {
      planRuntimePatch(
        (rel) => asar.extractFile(copyAsar, rel),
        (name) => Buffer.from(name === 'customPreload.js' ? CUSTOM_PRELOAD_STUB : CONTEXT_PRELOAD_STUB, 'utf8'),
      );
    } catch (err) {
      nodeOk = false;
      nodeCode = err.code ?? null;
    }

    const bRes = runPatcherAllowFail(['ast-check', copyAsar]);
    const after = fs.statSync(copyAsar);
    assert.equal(after.size, before.size);
    assert.equal(after.mtimeMs, before.mtimeMs);
    assert.equal(Boolean(bRes.json?.ok), nodeOk, `copied app.asar ok mismatch: ${JSON.stringify(bRes.json)}`);
    assert.equal(bRes.json?.code ?? null, nodeCode);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

test('Blood agy-kit routes read-only patch subcommands to agy-patcher with Node fallback switches', { skip: !hasBin() }, async () => {
  const cliBin = path.join(REPO_ROOT, 'target', 'blood', process.platform === 'win32' ? 'agy-kit.exe' : 'agy-kit');
  if (!fs.existsSync(cliBin)) return;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-bl-cli-patch-'));
  try {
    const stateHome = path.join(work, 'state');
    const resources = path.join(work, 'app', 'resources');
    const archive = await createSampleAsar(resources, '2.42.0', { withMarker: false, withGuard: true });
    const expectedFp = fingerprint(resources);

    const fpOut = JSON.parse(execFileSync(cliBin, ['patch', 'fingerprint', resources], { encoding: 'utf8', windowsHide: true }));
    assert.equal(fpOut.sha256, expectedFp.archive);

    const infoOut = JSON.parse(execFileSync(cliBin, ['patch', 'asar-info', archive], { encoding: 'utf8', windowsHide: true }));
    assert.deepEqual(infoOut.map((e) => e.path).sort(), ['dist/main.js', 'dist/preload.js', 'package.json']);

    const compatOut = JSON.parse(
      execFileSync(cliBin, ['patch', 'compat', 'export', '--version', '2.42.0', '--state-home', stateHome], { encoding: 'utf8', windowsHide: true }),
    );
    assert.equal(compatOut.compatibility.status, compatibilityFor('2.42.0').status);

    // Human-readable compat show stays on Node CLI for exact text formatting parity.
    const showText = execFileSync(cliBin, ['patch', 'compat', 'show', '--version', '2.42.0', '--state-home', stateHome], {
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.match(showText, /Compatibility ledger:/);

    // AGY_USE_NODE_PATCHER=1 forces Node fallback (Node patcher does not implement standalone fingerprint subcommand).
    let fallbackStatus = 0;
    try {
      execFileSync(cliBin, ['patch', 'fingerprint', resources], {
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, AGY_USE_NODE_PATCHER: '1' },
      });
    } catch (err) {
      fallbackStatus = err.status ?? 1;
    }
    assert.notEqual(fallbackStatus, 0);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});
