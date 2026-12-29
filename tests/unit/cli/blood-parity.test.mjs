import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { walkTreeManifest } from '../../../src/core/index.mjs';

const REPO_ROOT = path.resolve(
  path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')),
  '../../..',
);
const BLOOD_BIN = path.join(REPO_ROOT, 'target', 'blood', process.platform === 'win32' ? 'agy-kit.exe' : 'agy-kit');
const NODE_CLI = path.join(REPO_ROOT, 'bin', 'agy-kit.mjs');

function hasBloodBin() {
  return fs.existsSync(BLOOD_BIN);
}

function runBlood(args, env = {}) {
  return spawnSync(BLOOD_BIN, args, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

function runNode(args, env = {}) {
  return spawnSync(process.execPath, [NODE_CLI, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

test('Blood CLI matches Node CLI for --version and --help', { skip: !hasBloodBin() }, () => {
  const bv = runBlood(['--version']);
  const nv = runNode(['--version']);
  assert.equal(bv.status, 0);
  assert.equal(bv.stdout.trim(), nv.stdout.trim());

  const bh = runBlood(['--help']);
  const nh = runNode(['--help']);
  assert.equal(bh.status, 0);
  assert.equal(bh.stdout.trim(), nh.stdout.trim());
});

test('Blood CLI matches Node CLI for install/uninstall --dry-run --all --json with zero writes', { skip: !hasBloodBin() }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-blood-parity-'));
  try {
    const home = path.join(root, 'home');
    const stateDir = path.join(root, 'state');
    fs.mkdirSync(home, { recursive: true });
    const beforeHash = walkTreeManifest(home).treeHash;

    const bIns = runBlood(['install', '--dry-run', '--all', '--json', '--home', home, '--state-dir', stateDir]);
    const nIns = runNode(['install', '--dry-run', '--all', '--json', '--home', home, '--state-dir', stateDir]);
    assert.equal(bIns.status, 0, bIns.stderr);
    assert.equal(nIns.status, 0, nIns.stderr);
    const bp = JSON.parse(bIns.stdout.trim());
    const np = JSON.parse(nIns.stdout.trim());
    assert.deepEqual(bp.order, np.order);
    assert.equal(bp.ok, np.ok);
    assert.equal(bp.mode, np.mode);
    assert.equal(bp.dryRun, true);
    assert.deepEqual(
      bp.actions.map((a) => ({ component: a.component, op: a.op, lockScope: a.lockScope, retainsData: a.retainsData })),
      np.actions.map((a) => ({ component: a.component, op: a.op, lockScope: a.lockScope, retainsData: a.retainsData })),
    );
    assert.equal(fs.existsSync(stateDir), false);
    assert.equal(walkTreeManifest(home).treeHash, beforeHash);

    const bUn = runBlood(['uninstall', '--dry-run', '--all', '--json', '--home', home, '--state-dir', stateDir]);
    const nUn = runNode(['uninstall', '--dry-run', '--all', '--json', '--home', home, '--state-dir', stateDir]);
    assert.equal(bUn.status, 0, bUn.stderr);
    assert.equal(nUn.status, 0, nUn.stderr);
    const bup = JSON.parse(bUn.stdout.trim());
    const nup = JSON.parse(nUn.stdout.trim());
    assert.deepEqual(bup.order, nup.order);
    assert.equal(bup.keepSettings, nup.keepSettings);
    assert.equal(bup.purgeData, nup.purgeData);
    assert.equal(bup.preservesNativeChatHistory, true);
    assert.equal(fs.existsSync(stateDir), false);
    assert.equal(walkTreeManifest(home).treeHash, beforeHash);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Blood CLI matches Node CLI for config providers/pricing, update apply --dry-run, and reapply conflict', { skip: !hasBloodBin() }, () => {
  const bProv = runBlood(['config', 'providers', '--json']);
  const nProv = runNode(['config', 'providers', '--json']);
  assert.equal(bProv.status, 0);
  assert.deepEqual(JSON.parse(bProv.stdout), JSON.parse(nProv.stdout));

  const bPrice = runBlood(['config', 'pricing', 'Gemini 4 Neon (High)']);
  const nPrice = runNode(['config', 'pricing', 'Gemini 4 Neon (High)']);
  assert.equal(bPrice.status, 0);
  assert.deepEqual(JSON.parse(bPrice.stdout), JSON.parse(nPrice.stdout));

  const bUpd = runBlood(['update', 'apply', '--dry-run', '--json']);
  const nUpd = runNode(['update', 'apply', '--dry-run', '--json']);
  assert.equal(bUpd.status, 0);
  const bu = JSON.parse(bUpd.stdout);
  const nu = JSON.parse(nUpd.stdout);
  assert.equal(bu.ok, true);
  assert.deepEqual(bu.steps, nu.steps);

  const bConflict = runBlood(['install', '--reapply', '--all']);
  assert.equal(bConflict.status, 1);
  assert.match(bConflict.stderr, /cannot be combined with --all/);
});

test('Blood CLI migrates legacy plugin data without clobbering on isolated home copy', { skip: !hasBloodBin() }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-blood-mig-'));
  try {
    const home = path.join(root, 'home');
    const legacyFile = path.join(home, '.gemini', 'antigravity', 'plugin_data', 'agy-powertools', 'prefs.json');
    fs.mkdirSync(path.dirname(legacyFile), { recursive: true });
    fs.writeFileSync(legacyFile, '{"ok":true}', 'utf8');

    const dry = runBlood(['migrate', '--dry-run', '--home', home, '--json']);
    assert.equal(dry.status, 0, dry.stderr);
    const dp = JSON.parse(dry.stdout);
    assert.equal(dp.powertools.detected, true);
    assert.equal(dp.powertools.copied, 1);

    const kitFile = path.join(home, '.gemini', 'antigravity', 'plugin_data', 'agy-kit', 'prefs.json');
    assert.equal(fs.existsSync(kitFile), false);

    const live = runBlood(['migrate', '--home', home, '--json']);
    assert.equal(live.status, 0, live.stderr);
    assert.equal(fs.readFileSync(kitFile, 'utf8'), '{"ok":true}');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('install.ps1 --all --dry-run routes through Blood binary with identical output and zero writes', { skip: process.platform !== 'win32' || !hasBloodBin() }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-blood-ps1-'));
  try {
    const home = path.join(root, 'home');
    const stateDir = path.join(root, 'state');
    fs.mkdirSync(home, { recursive: true });
    const beforeHash = walkTreeManifest(home).treeHash;

    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(REPO_ROOT, 'install.ps1'),
        '-Mode', 'Install', '-DryRun', '-Home', home, '-StateDir', stateDir, '--all', '--json',
      ],
      { cwd: REPO_ROOT, encoding: 'utf8', env: { ...process.env, AGY_USE_NODE_CLI: '' } },
    ).trim();

    const parsed = JSON.parse(out);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.mode, 'install');
    assert.equal(parsed.dryRun, true);
    assert.deepEqual(parsed.order, ['plugin', 'patch', 'gateway', 'proxy', 'ide', 'autostart']);
    assert.equal(fs.existsSync(stateDir), false);
    assert.equal(walkTreeManifest(home).treeHash, beforeHash);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Blood CLI install --all rolls back plugin on patch failure (no-change-on-failure on isolated home)', { skip: !hasBloodBin() }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-blood-rb-'));
  try {
    const home = path.join(root, 'home');
    const stateDir = path.join(root, 'state');
    const fakeResources = path.join(root, 'missing-resources');
    fs.mkdirSync(home, { recursive: true });

    const res = runBlood([
      'install', '--all',
      '--home', home,
      '--state-dir', stateDir,
      '--resources', fakeResources,
    ]);
    assert.notEqual(res.status, 0, 'install --all must fail when patch resources are invalid');

    const pluginInstallDir = path.join(home, '.gemini', 'config', 'plugins', 'agy-kit');
    assert.equal(fs.existsSync(pluginInstallDir), false, 'plugin must be rolled back on patch failure');

    const journalPath = path.join(stateDir, 'run', 'installer-journal.json');
    assert.equal(fs.existsSync(journalPath), true, 'installer journal must be written');
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8'));
    assert.equal(journal.phase, 'rolled-back');
    assert.equal(journal.mode, 'install');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
