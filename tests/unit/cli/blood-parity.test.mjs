import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { walkTreeManifest } from '../../../src/core/index.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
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

  const priceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-blood-price-'));
  try {
    const appData = path.join(priceRoot, 'appdata');
    const kitData = path.join(appData, 'plugin_data', 'agy-kit');
    fs.mkdirSync(kitData, { recursive: true });
    fs.writeFileSync(
      path.join(kitData, 'kit-config.json'),
      JSON.stringify({
        schema: 1,
        providers: [],
        pricingOverrides: { 'custom-fast': { provider: 'openrouter', input: 0.1, output: 0.4 } },
      }),
    );
    const priceEnv = { AGY_KIT_APP_DATA_DIR: appData };
    for (const args of [
      ['config', 'pricing', 'custom-fast', '--provider', 'openrouter'],
      ['config', 'pricing', 'custom-fast'],
    ]) {
      const bOv = runBlood(args, priceEnv);
      const nOv = runNode(args, priceEnv);
      assert.equal(bOv.status, 0, bOv.stderr);
      assert.equal(nOv.status, 0, nOv.stderr);
      assert.deepEqual(JSON.parse(bOv.stdout), JSON.parse(nOv.stdout));
      assert.equal(JSON.parse(bOv.stdout).source, 'user-override');
    }
  } finally {
    fs.rmSync(priceRoot, { recursive: true, force: true });
  }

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

test('Blood CLI delegates migrate and --dry-run to the v2 migration engine like Node CLI', { skip: !hasBloodBin() }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-blood-mig-'));
  try {
    const home = path.join(root, 'home');
    const legacyFile = path.join(home, '.gemini', 'antigravity', 'plugin_data', 'agy-powertools', 'settings.json');
    fs.mkdirSync(path.dirname(legacyFile), { recursive: true });
    fs.writeFileSync(legacyFile, '{"theme":"dark"}', 'utf8');
    const stateDir = path.join(root, 'state');

    const dryB = runBlood(['migrate', '--dry-run', '--home', home, '--state-dir', stateDir, '--json']);
    const dryN = runNode(['migrate', '--dry-run', '--home', home, '--state-dir', stateDir, '--json']);
    assert.equal(dryB.status, 0, dryB.stderr);
    assert.equal(dryN.status, 0, dryN.stderr);
    const plan = JSON.parse(dryB.stdout);
    const planN = JSON.parse(dryN.stdout);
    for (const p of [plan, planN]) {
      for (const check of p.diskCheck?.checks || []) check.availableBytes = 0;
    }
    assert.deepEqual(plan, planN);
    assert.equal(plan.nothingToMigrate, false);
    assert.ok(plan.sourceKinds.includes('legacy-plugin'));
    assert.equal(fs.existsSync(legacyFile), true, 'dry-run must not modify legacy data');

    const liveB = runBlood(['migrate', '--home', home, '--state-dir', stateDir, '--json']);
    assert.equal(liveB.status, 0, liveB.stderr);
    const liveResult = JSON.parse(liveB.stdout);
    assert.equal(liveResult.ok, true);
    assert.equal(typeof liveResult.phase, 'string');
    const migratedConfig = path.join(stateDir, 'config.json');
    assert.equal(fs.existsSync(migratedConfig), true, 'v2 migration must write state config');
    const migrated = JSON.parse(fs.readFileSync(migratedConfig, 'utf8'));
    assert.equal(migrated.plugin.theme, 'dark');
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

test('Blood CLI install --all restores existing plugin package and config on patch failure', { skip: !hasBloodBin() }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-blood-rb-existing-'));
  try {
    const home = path.join(root, 'home');
    const stateDir = path.join(root, 'state');
    const pluginDir = path.join(home, '.gemini', 'config', 'plugins', 'agy-kit');
    const configPath = path.join(home, '.gemini', 'config', 'config.json');
    fs.mkdirSync(pluginDir, { recursive: true });
    fs.writeFileSync(path.join(pluginDir, 'plugin.json'), JSON.stringify({ name: 'agy-kit', version: '0.0.1' }));
    fs.writeFileSync(path.join(pluginDir, 'previous-install.txt'), 'previous-plugin', 'utf8');
    const beforeConfig = `${JSON.stringify({ plugins: { 'agy-kit': { enabled: true, custom: 'keep' } } }, null, 2)}\n`;
    fs.writeFileSync(configPath, beforeConfig, 'utf8');

    const res = runBlood([
      'install', '--all',
      '--home', home,
      '--state-dir', stateDir,
      '--resources', path.join(root, 'missing-resources'),
    ]);
    assert.notEqual(res.status, 0, 'install --all must fail when patch resources are invalid');

    assert.equal(fs.existsSync(pluginDir), true, 'existing plugin package must remain after rollback');
    assert.equal(fs.readFileSync(path.join(pluginDir, 'previous-install.txt'), 'utf8'), 'previous-plugin');
    assert.equal(fs.readFileSync(configPath, 'utf8'), beforeConfig, 'previous host config must be restored');

    const journalPath = path.join(stateDir, 'run', 'installer-journal.json');
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8'));
    assert.equal(journal.phase, 'rolled-back');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
