import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  COMPONENT_ORDER,
  applyInstall,
  applyUninstall,
  createComponentRegistry,
  loadInstallerJournal,
  planInstall,
  planUninstall,
  resolveInstallOrder,
  resolveUninstallOrder,
} from '../../src/installer/index.mjs';
import { resolveStateLayout, walkTreeManifest } from '../../src/core/index.mjs';

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../..');

function makeTemp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function findShBinary() {
  if (process.platform !== 'win32') return 'sh';
  const candidates = [
    'C:\\Program Files\\Git\\bin\\sh.exe',
    'C:\\Program Files\\Git\\usr\\bin\\sh.exe',
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

test('component registry resolves forward dependency order and exact reverse teardown order', () => {
  const registry = createComponentRegistry();
  assert.deepEqual(Array.from(registry.keys()), COMPONENT_ORDER);

  // Requesting only autostart + gateway must pull in patch and plugin dependencies first.
  const installOrder = resolveInstallOrder(['autostart', 'gateway'], registry).map((c) => c.id);
  assert.ok(installOrder.indexOf('patch') < installOrder.indexOf('autostart'));
  assert.ok(installOrder.indexOf('plugin') < installOrder.indexOf('gateway'));

  // Full uninstall order tears down dependents before dependencies.
  const uninstallOrder = resolveUninstallOrder(COMPONENT_ORDER, registry).map((c) => c.id);
  assert.ok(uninstallOrder.indexOf('autostart') < uninstallOrder.indexOf('patch'));
  assert.ok(uninstallOrder.indexOf('gateway') < uninstallOrder.indexOf('plugin'));
  assert.ok(uninstallOrder.indexOf('ide') < uninstallOrder.indexOf('proxy'));

  assert.throws(() => resolveInstallOrder(['unknown-comp'], registry), { code: 'UNKNOWN_COMPONENT' });
  assert.throws(() => resolveUninstallOrder(['unknown-comp'], registry), { code: 'UNKNOWN_COMPONENT' });
});

test('install and uninstall dry-runs perform zero writes; apply rolls back on failure and honors retention', async () => {
  const root = makeTemp('agy-kit-inst-');
  try {
    const home = path.join(root, 'home');
    const stateDir = path.join(root, 'state');
    fs.mkdirSync(home, { recursive: true });
    const beforeHash = walkTreeManifest(home).treeHash;

    const dryInstall = await applyInstall({ home, stateDirOverride: stateDir, dryRun: true });
    assert.equal(dryInstall.dryRun, true);
    assert.equal(dryInstall.ok, true);
    assert.equal(fs.existsSync(stateDir), false);
    assert.equal(walkTreeManifest(home).treeHash, beforeHash);

    const dryUninstall = await applyUninstall({ home, stateDirOverride: stateDir, dryRun: true });
    assert.equal(dryUninstall.dryRun, true);
    assert.equal(dryUninstall.keepSettings, true);
    assert.equal(dryUninstall.purgeData, false);
    assert.equal(dryUninstall.preservesNativeChatHistory, true);
    assert.equal(fs.existsSync(stateDir), false);

    // Mid-install failure rolls back previously installed components in reverse order.
    const events = [];
    const mkAdapter = (id, fail = false) => ({
      install: async () => {
        events.push(`install:${id}`);
        if (fail) throw new Error(`FAIL_${id}`);
        return { ok: true };
      },
      verify: async () => ({ ok: true }),
      uninstall: async () => {
        events.push(`uninstall:${id}`);
        return { ok: true };
      },
    });
    const failingRegistry = createComponentRegistry({
      plugin: mkAdapter('plugin'),
      patch: mkAdapter('patch'),
      gateway: mkAdapter('gateway', true),
    });
    await assert.rejects(
      () => applyInstall({
        components: ['plugin', 'patch', 'gateway'],
        home,
        stateDirOverride: stateDir,
        registry: failingRegistry,
      }),
      /FAIL_gateway/,
    );
    assert.deepEqual(events, ['install:plugin', 'install:patch', 'install:gateway', 'uninstall:patch', 'uninstall:plugin']);
    const layout = resolveStateLayout({ home, override: stateDir });
    assert.equal(loadInstallerJournal(layout).phase, 'rolled-back');

    // Successful install followed by reverse uninstall preserves data by default.
    const orderLog = [];
    const okAdapter = (id) => ({
      detect: () => ({ installed: true, hasState: true, configured: true, registered: true }),
      install: async () => { orderLog.push(`+:${id}`); return { ok: true }; },
      verify: async () => ({ ok: true }),
      uninstall: async () => { orderLog.push(`-:${id}`); return { ok: true }; },
    });
    const okRegistry = createComponentRegistry(
      Object.fromEntries(COMPONENT_ORDER.map((id) => [id, okAdapter(id)])),
    );
    const ins = await applyInstall({ home, stateDirOverride: stateDir, registry: okRegistry });
    assert.equal(ins.ok, true);
    const un = await applyUninstall({ home, stateDirOverride: stateDir, registry: okRegistry });
    assert.equal(un.ok, true);
    assert.equal(un.purgeData, false);
    assert.equal(un.preservesNativeChatHistory, true);
    assert.ok(un.retainedData.length >= 2);
    assert.equal(loadInstallerJournal(layout).phase, 'completed');
    assert.ok(orderLog.indexOf('-:autostart') < orderLog.indexOf('-:patch'));
    assert.ok(orderLog.indexOf('-:gateway') < orderLog.indexOf('-:plugin'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('isolated install.ps1 remote dry-run reports DEFERRED with zero writes; -PayloadDir runs local CLI', { skip: process.platform !== 'win32' }, () => {
  const root = makeTemp('agy-kit-ps1-iso-');
  try {
    const isolatedDir = path.join(root, 'isolated');
    const emptyHome = path.join(root, 'empty-home');
    const emptyState = path.join(root, 'empty-state');
    const fakePayload = path.join(root, 'payload');
    fs.mkdirSync(isolatedDir, { recursive: true });
    fs.mkdirSync(emptyHome, { recursive: true });
    fs.mkdirSync(emptyState, { recursive: true });
    fs.copyFileSync(path.join(REPO_ROOT, 'install.ps1'), path.join(isolatedDir, 'install.ps1'));

    // 1. Remote dry-run outside checkout: zero network, zero writes, CLI plan DEFERRED.
    const remoteOut = execFileSync(
      'powershell.exe',
      [
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(isolatedDir, 'install.ps1'),
        '-Mode', 'Install', '-DryRun', '-Home', emptyHome, '-StateDir', emptyState, '--json',
      ],
      { cwd: isolatedDir, encoding: 'utf8', env: { ...process.env, AGY_KIT_HOME: '' } },
    ).trim();
    const parsed = JSON.parse(remoteOut);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.mode, 'remote-dry-run');
    assert.equal(parsed.networkAttempted, false);
    assert.equal(parsed.writesPerformed, false);
    assert.equal(parsed.cliPlan, 'DEFERRED');
    assert.deepEqual(fs.readdirSync(emptyHome), []);
    assert.deepEqual(fs.readdirSync(emptyState), []);

    // 2. Offline local dry-run via -PayloadDir executes local CLI without DEFERRED.
    const stubCli = path.join(fakePayload, 'bin', 'agy-kit.mjs');
    fs.mkdirSync(path.dirname(stubCli), { recursive: true });
    fs.writeFileSync(
      stubCli,
      'console.log(JSON.stringify({ ok: true, mode: "local-dry-run", argv: process.argv.slice(2) }));\n',
    );
    const localOut = execFileSync(
      'powershell.exe',
      [
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(isolatedDir, 'install.ps1'),
        '-Mode', 'Install', '-DryRun', '-PayloadDir', fakePayload, '-Home', emptyHome, '-StateDir', emptyState, '--all',
      ],
      { cwd: isolatedDir, encoding: 'utf8' },
    ).trim();
    const localParsed = JSON.parse(localOut);
    assert.equal(localParsed.mode, 'local-dry-run');
    assert.equal(localParsed.argv.includes('--dry-run'), true);
    assert.equal(localParsed.argv.includes('--all'), true);
    assert.equal(localParsed.argv.includes('--home'), true);
    assert.equal(localParsed.argv.includes('--state-dir'), true);
    assert.deepEqual(fs.readdirSync(emptyHome), []);
    assert.deepEqual(fs.readdirSync(emptyState), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('isolated install.sh remote dry-run reports DEFERRED with zero writes; --payload-dir runs local CLI', { skip: !findShBinary() }, () => {
  const sh = findShBinary();
  const root = makeTemp('agy-kit-sh-iso-');
  try {
    const isolatedDir = path.join(root, 'isolated');
    const emptyHome = path.join(root, 'empty-home');
    const emptyState = path.join(root, 'empty-state');
    const fakePayload = path.join(root, 'payload');
    fs.mkdirSync(isolatedDir, { recursive: true });
    fs.mkdirSync(emptyHome, { recursive: true });
    fs.mkdirSync(emptyState, { recursive: true });
    fs.copyFileSync(path.join(REPO_ROOT, 'install.sh'), path.join(isolatedDir, 'install.sh'));

    const toPosix = (p) => p.replace(/\\/g, '/');

    const remoteOut = execFileSync(
      sh,
      [
        toPosix(path.join(isolatedDir, 'install.sh')),
        '--dry-run', '--home', toPosix(emptyHome), '--state-dir', toPosix(emptyState), '--json',
      ],
      { cwd: isolatedDir, encoding: 'utf8', env: { ...process.env, AGY_KIT_HOME: '' } },
    ).trim();
    const parsed = JSON.parse(remoteOut);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.mode, 'remote-dry-run');
    assert.equal(parsed.networkAttempted, false);
    assert.equal(parsed.writesPerformed, false);
    assert.equal(parsed.cliPlan, 'DEFERRED');
    assert.deepEqual(fs.readdirSync(emptyHome), []);
    assert.deepEqual(fs.readdirSync(emptyState), []);

    const stubCli = path.join(fakePayload, 'bin', 'agy-kit.mjs');
    fs.mkdirSync(path.dirname(stubCli), { recursive: true });
    fs.writeFileSync(
      stubCli,
      'console.log(JSON.stringify({ ok: true, mode: "local-dry-run", argv: process.argv.slice(2) }));\n',
    );
    const localOut = execFileSync(
      sh,
      [
        toPosix(path.join(isolatedDir, 'install.sh')),
        '--dry-run', '--payload-dir', toPosix(fakePayload),
        '--home', toPosix(emptyHome), '--state-dir', toPosix(emptyState), '--all',
      ],
      { cwd: isolatedDir, encoding: 'utf8' },
    ).trim();
    const localParsed = JSON.parse(localOut);
    assert.equal(localParsed.mode, 'local-dry-run');
    assert.equal(localParsed.argv.includes('--dry-run'), true);
    assert.equal(localParsed.argv.includes('--all'), true);
    assert.deepEqual(fs.readdirSync(emptyHome), []);
    assert.deepEqual(fs.readdirSync(emptyState), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
