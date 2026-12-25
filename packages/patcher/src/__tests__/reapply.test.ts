import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as asar from '@electron/asar';
import { deploy, fingerprint, REQUIRED_BUILD_FILES, stateDirectory } from '../../scripts/deploy.mjs';
import { compatibilityFor } from '../../scripts/compatibility.mjs';
import { readLedger } from '../../scripts/compatibility-ledger.mjs';
import {
  autostartPath,
  autostartStatus,
  buildAutostartCommand,
  checkAutostartHealth,
  installAutostart,
  parseReapplyArgs,
  reapply,
  removeAutostart,
  renderLaunchdPlist,
  renderSystemdUnits,
  systemdServicePath,
  waitForStableFile,
} from '../../scripts/reapply.mjs';
import { listPosixProcesses, parsePosixPsOutput } from '../../scripts/update-preflight.mjs';
import { CHECKS as SIDEBAR_CHECKS, runStaticCheck, staticSidebarReport } from '../../scripts/verify-sidebar.mjs';

vi.setConfig({ testTimeout: 20000 });
const roots: string[] = [];

function put(filename: string, contents: string | Buffer) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
}

function root() {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-reapply-test-')));
  roots.push(directory);
  return directory;
}

async function installVendor(resources: string, version: string, options: { brokenAnchors?: boolean } = {}) {
  const parent = path.dirname(resources);
  fs.mkdirSync(parent, { recursive: true });
  const source = fs.mkdtempSync(path.join(parent, 'vendor-'));
  put(path.join(source, 'package.json'), JSON.stringify({ name: 'antigravity', version, main: 'dist/main.js' }));
  put(
    path.join(source, 'dist/main.js'),
    `// original ${version}\nconst electron_1 = require('electron');\nelectron_1.app.whenReady().then(async () => { /* vendor boot */ });\n`,
  );
  put(
    path.join(source, 'dist/preload.js'),
    `// original preload\nconst electron_1 = require('electron');\nelectron_1.contextBridge.exposeInMainWorld('wsl', { getState: () => electron_1.ipcRenderer.invoke('wsl:get-state') });\n`,
  );
  put(
    path.join(source, 'dist/languageServer.js'),
    options.brokenAnchors
      ? '// new upstream startup architecture with no recognized anchors\n'
      : `function startLanguageServer(port, csrf, options = {}) {\n const { headless, wsl } = options;\n return new Promise((resolve, reject) => {\n const args = ['--https_server_port', String(port), '--api_server_url', 'https://generativelanguage.googleapis.com', '--cloud_code_endpoint', 'https://daily-cloudcode-pa.googleapis.com', '--enable_sidecars'];\n resolve({ port, args });\n });\n}\n`,
  );
  fs.mkdirSync(resources, { recursive: true });
  const unpacked = path.join(resources, 'app.asar.unpacked');
  if (fs.existsSync(unpacked)) fs.rmSync(unpacked, { recursive: true, force: true });
  await asar.createPackage(source, path.join(resources, 'app.asar'));
  asar.uncache(path.join(resources, 'app.asar'));
}

async function fixture(version = '2.41.1') {
  const dir = root();
  const resources = path.join(dir, 'Programs', 'antigravity', 'resources');
  const dist = path.join(dir, 'build');
  for (const file of REQUIRED_BUILD_FILES) {
    put(
      path.join(dist, file),
      file === 'customPreload.js'
        ? "// patch customPreload.js\nconst guard = { __agyKitMendelFlagRetry: true, procedure: '/GetMendelFlags', flags: ['enable-plugins', 'enable-sidebar-redesign', 'enable-sidecars'] };\n"
        : `// patch ${file}\n`,
    );
  }
  await installVendor(resources, version);
  return { root: dir, resources, dist, stateHome: path.join(dir, 'state'), platform: 'win32' as const };
}

const noProcesses = () => ({ listProcesses: vi.fn(async () => []) as never });

afterEach(() => {
  asar.uncacheAll();
  for (const directory of roots.splice(0)) {
    expect(path.dirname(directory)).toBe(fs.realpathSync(os.tmpdir()));
    expect(path.basename(directory)).toMatch(/^agy-reapply-test-/);
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe('compatibility table', () => {
  it('classifies verified, recognized and untested Antigravity versions', () => {
    expect(compatibilityFor('2.42.0')).toMatchObject({ status: 'verified', verified: true });
    expect(compatibilityFor('2.41.1')).toMatchObject({ status: 'verified', verified: true });
    expect(compatibilityFor('2.40.1')).toMatchObject({ status: 'verified', verified: true });
    expect(compatibilityFor('2.35.2')).toMatchObject({ status: 'verified', verified: true });
    expect(compatibilityFor('2.42.1')).toMatchObject({ status: 'recognized', verified: false });
    expect(compatibilityFor('2.32.0')).toMatchObject({ status: 'recognized', verified: false });
    expect(compatibilityFor('2.43.0')).toMatchObject({ status: 'verified', verified: true });
    expect(compatibilityFor('2.43.1')).toMatchObject({ status: 'verified', verified: true });
    expect(compatibilityFor('2.43.5')).toMatchObject({ status: 'recognized', verified: false });
    expect(compatibilityFor('2.44.0')).toMatchObject({ status: 'untested', verified: false });
    expect(compatibilityFor('not-a-version')).toMatchObject({ status: 'unknown' });
    expect(compatibilityFor('2.41.1').anchors.join(' ')).toContain('baseLsArgs');
  });
});

describe('idempotent reapply', () => {
  it('skips an already patched, self-test-clean installation without writing', async () => {
    const f = await fixture();
    await deploy(f);
    const before = fingerprint(f.resources);
    const hooks = noProcesses();
    const result = await reapply(f, hooks);
    expect(result).toMatchObject({ ok: true, action: 'skip', status: 'patched', exitCode: 0 });
    expect(result.selfTest.ok).toBe(true);
    expect(result.selfTest.compatibility.status).toBe('verified');
    expect(fingerprint(f.resources)).toEqual(before);
    expect(hooks.listProcesses).not.toHaveBeenCalled();
    const check = await reapply({ ...f, check: true });
    expect(check).toMatchObject({ ok: true, action: 'check', status: 'patched', exitCode: 0 });
    expect(fingerprint(f.resources)).toEqual(before);
  });

  it('upgrades an older patched build that only lacks the sidebar guard from its verified backup', async () => {
    const f = await fixture();
    const customPreload = path.join(f.dist, 'customPreload.js');
    put(customPreload, '// older addon build without sidebar guard\n');
    await deploy(f, { selfTest: () => ({ ok: true, status: 'patched', checks: [] }) });
    const originalState = JSON.parse(fs.readFileSync(path.join(stateDirectory(f.resources, f), 'state.json'), 'utf8'));
    put(
      customPreload,
      "// rebuilt addon\nconst guard = { __agyKitMendelFlagRetry: true, procedure: '/GetMendelFlags', flags: ['enable-plugins', 'enable-sidebar-redesign', 'enable-sidecars'] };\n",
    );
    const result = await reapply(f, noProcesses());
    expect(result).toMatchObject({ ok: true, action: 'apply', status: 'patched', exitCode: 0 });
    expect(result.selfTest.ok).toBe(true);
    expect(result.selfTest.checks).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'sidebar-menu-guard', status: 'pass' })]),
    );
    const archive = path.join(f.resources, 'app.asar');
    asar.uncache(archive);
    expect(asar.extractFile(archive, path.normalize('dist/preload.js')).toString()).toContain('__agyKitMendelFlagRetry');
    const nextState = JSON.parse(fs.readFileSync(path.join(stateDirectory(f.resources, f), 'state.json'), 'utf8'));
    expect(nextState.original).toEqual(originalState.original);
    expect(nextState.backupId).toBe(originalState.backupId);
  });

  it('applies an unpatched install and is idempotent on the next run', async () => {
    const f = await fixture();
    const hooks = noProcesses();
    const first = await reapply(f, hooks);
    expect(first).toMatchObject({ ok: true, action: 'apply', version: '2.41.1' });
    expect(first.selfTest.ok).toBe(true);
    expect(fs.existsSync(first.backup)).toBe(true);
    expect(hooks.listProcesses).toHaveBeenCalledTimes(1);
    const second = await reapply(f, hooks);
    expect(second.action).toBe('skip');
    expect(hooks.listProcesses).toHaveBeenCalledTimes(1);
  });

  it('re-applies after an app update, preserves the old backup, and records the new version', async () => {
    const f = await fixture('2.0.1');
    const first = await reapply(f, noProcesses());
    const oldBackup = first.backup;
    await installVendor(f.resources, '2.0.2');
    const hooks = noProcesses();
    const second = await reapply(f, hooks);
    expect(second).toMatchObject({ ok: true, action: 'apply', version: '2.0.2' });
    expect(second.backup).not.toBe(oldBackup);
    expect(fs.existsSync(oldBackup)).toBe(true);
    expect(fs.existsSync(second.backup)).toBe(true);
    expect(second.selfTest.ok).toBe(true);
    const backups = fs.readdirSync(path.join(stateDirectory(f.resources, f), 'backups'));
    expect(backups).toHaveLength(2);
  });

  it('refuses same-version external drift and leaves every byte untouched', async () => {
    const f = await fixture();
    await deploy(f);
    put(path.join(f.resources, 'app.asar.unpacked', 'changed.dat'), 'changed outside installer');
    const before = fingerprint(f.resources);
    await expect(reapply(f, noProcesses())).rejects.toThrow('REAPPLY_REFUSED');
    expect(fingerprint(f.resources)).toEqual(before);
  });

  it('reports missing anchors, preserves the previous backup, and changes no files', async () => {
    const f = await fixture('2.0.1');
    const first = await reapply(f, noProcesses());
    await installVendor(f.resources, '2.0.2', { brokenAnchors: true });
    const before = fingerprint(f.resources);
    await expect(reapply(f, noProcesses())).rejects.toThrow(/UNSUPPORTED_RUNTIME.*Automatic rollback/);
    expect(fingerprint(f.resources)).toEqual(before);
    expect(fs.existsSync(first.backup)).toBe(true);
    expect(fs.existsSync(path.join(stateDirectory(f.resources, f), 'state.json'))).toBe(true);
  });

  it('blocks when Antigravity or its language server is running, without touching files', async () => {
    const f = await fixture();
    const executable = path.join(path.dirname(f.resources), 'Antigravity.exe');
    put(executable, 'fixture executable, never run');
    const before = fingerprint(f.resources);
    const hooks = {
      listProcesses: vi.fn(async () => [{ pid: 4242, name: 'Antigravity.exe', executable }]),
    };
    const result = await reapply(f, hooks);
    expect(result).toMatchObject({ ok: false, action: 'blocked', exitCode: 3 });
    expect(result.message).toContain('never stops or launches');
    expect(result.message).toContain('4242');
    expect(fingerprint(f.resources)).toEqual(before);
    expect(fs.existsSync(path.join(stateDirectory(f.resources, f), 'state.json'))).toBe(false);
  });

  it('fails closed when process inspection is unavailable', async () => {
    const f = await fixture();
    const before = fingerprint(f.resources);
    const hooks = { listProcesses: vi.fn(async () => { throw new Error('CIM unavailable'); }) };
    const result = await reapply(f, hooks);
    expect(result).toMatchObject({ ok: false, action: 'blocked', exitCode: 3 });
    expect(result.message).toContain('process inspection failed');
    expect(fingerprint(f.resources)).toEqual(before);
  });

  it('refuses to apply when user models/settings resolve inside the app directory', async () => {
    const f = await fixture();
    const before = fingerprint(f.resources);
    for (const inside of [path.join(f.resources, 'user-data'), path.join(path.dirname(f.resources), 'user-data')]) {
      const env = { ...process.env, ANTIGRAVITY_APP_DATA_DIR: inside };
      await expect(reapply({ ...f, env }, noProcesses())).rejects.toThrow(/REAPPLY_REFUSED.*inside the installation directory/);
    }
    expect(fingerprint(f.resources)).toEqual(before);
  });
});

describe('logon autostart trigger', () => {
  it('parses reapply and autostart flags and rejects conflicts', () => {
    expect(parseReapplyArgs(['--auto', '--json'])).toMatchObject({ auto: true, json: true });
    expect(parseReapplyArgs(['--resources=App', '--quiet'])).toMatchObject({ resources: 'App', quiet: true });
    expect(() => parseReapplyArgs(['--install-autostart', '--remove-autostart'])).toThrow('USAGE');
    expect(() => parseReapplyArgs(['--check', '--autostart-status'])).toThrow('USAGE');
    expect(() => parseReapplyArgs(['--unknown'])).toThrow('USAGE');
  });

  it('builds a hidden, local-only logon launcher and can remove it', async () => {
    const f = await fixture();
    const startupDir = path.join(f.root, 'Startup');
    const options = {
      ...f,
      startupDir,
      nodePath: 'C:\\Program Files\\nodejs\\node.exe',
      scriptPath: 'C:\\agy-kit\\packages\\patcher\\scripts\\reapply.mjs',
    };
    const target = autostartPath(options);
    expect(target).toBe(path.join(startupDir, 'agy-kit-patch-reapply.vbs'));
    const command = buildAutostartCommand(options);
    expect(command.args).toEqual(expect.arrayContaining(['--auto', '--quiet', '--resources', f.resources, '--state-home', f.stateHome]));
    expect(command.command).toContain('--resources');
    const installed = installAutostart(options);
    const before = fingerprint(f.resources);
    expect(installed).toMatchObject({ action: 'autostart-installed', path: target });
    expect(fs.existsSync(target)).toBe(true);
    const content = fs.readFileSync(target, 'utf16le');
    expect(content).toContain('WScript.Shell');
    expect(content).toContain('shell.Run');
    expect(content).toContain(', 0, False');
    expect(content).toContain('--auto');
    expect(content).toContain('--quiet');
    expect(content).not.toMatch(/curl|wget|Invoke-WebRequest|https?:\/\//i);
    expect(autostartStatus(options)).toMatchObject({ installed: true, path: target });
    const removed = removeAutostart(options);
    expect(removed).toMatchObject({ action: 'autostart-removed', removed: true });
    expect(fs.existsSync(target)).toBe(false);
    expect(autostartStatus(options).installed).toBe(false);
    // The fixture app is untouched by managing the logon trigger.
    expect(fingerprint(f.resources)).toEqual(before);
  });
});

describe('post-update sidebar verification', () => {
  it('checks all four sidebar entries (New Conversation, Automations, Plugins, Agy Kit)', async () => {
    expect(SIDEBAR_CHECKS.map(([name]) => name)).toEqual([
      'New Conversation',
      'Automations',
      'Plugins',
      'Agy Kit',
    ]);
    const f = await fixture();
    await reapply(f, noProcesses());
    const fakeHome = path.join(f.root, 'home');
    // Fails when Agy Kit plugin/sidecar manifest is missing.
    expect(runStaticCheck({ resources: f.resources, stateHome: f.stateHome, home: fakeHome })).toBe(1);
    // Passes when both the patched preload guard and Agy Kit plugin/sidecar manifest are present.
    put(path.join(fakeHome, '.gemini', 'config', 'plugins', 'agy-powertools', 'plugin.json'), '{"name":"agy-powertools"}\n');
    put(
      path.join(fakeHome, '.gemini', 'config', 'plugins', 'agy-powertools', 'sidecars', 'inspector', 'sidecar.json'),
      '{"display_name":"Agy Kit"}\n',
    );
    expect(runStaticCheck({ resources: f.resources, stateHome: f.stateHome, home: fakeHome })).toBe(0);
    const report = staticSidebarReport({ resources: f.resources, stateHome: f.stateHome, home: fakeHome });
    expect(report).toMatchObject({ ok: true, archiveOk: true, pluginOk: true, passed: 4, total: 4, missing: [] });
  });
});

describe('automatic version check and compatibility ledger', () => {
  it('records verified-local on a new version (2.44.0) without editing compatibility.mjs', async () => {
    const f = await fixture('2.44.0');
    const applied = await reapply({ ...f, auto: true }, noProcesses());
    expect(applied.ok).toBe(true);
    expect(applied.compatibility.status).toBe('verified-local');
    const { ledger, warning } = readLedger(f.stateHome);
    expect(warning).toBeNull();
    expect(ledger.entries['2.44.0']).toMatchObject({
      verdict: 'verified-local',
      anchors: 'ok',
      source: 'reapply-auto',
      sidebarStatic: { archiveOk: true, total: 4 },
    });
    expect(ledger.entries['2.44.0'].selfTest?.failed).toBe(0);
    expect(ledger.entries['2.44.0'].archiveSha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it('records failed-local on missing anchors with zero app bytes changed', async () => {
    const f = await fixture('2.44.0');
    await installVendor(f.resources, '2.44.0', { brokenAnchors: true });
    const before = fingerprint(f.resources);
    await expect(reapply(f, noProcesses())).rejects.toThrow(/UNSUPPORTED_RUNTIME/);
    expect(fingerprint(f.resources)).toEqual(before);
    const { ledger } = readLedger(f.stateHome);
    expect(ledger.entries['2.44.0']).toMatchObject({
      verdict: 'failed-local',
      anchors: 'UNSUPPORTED_RUNTIME',
    });
  });

  it('records pending when blocked by a running Antigravity process', async () => {
    const f = await fixture('2.44.0');
    const exe = path.join(path.dirname(f.resources), 'Antigravity.exe');
    put(exe, '');
    const blocked = await reapply(f, {
      listProcesses: vi.fn(async () => [{ pid: 99, name: 'Antigravity.exe', executable: exe }]) as never,
    });
    expect(blocked.action).toBe('blocked');
    expect(blocked.exitCode).toBe(3);
    const { ledger } = readLedger(f.stateHome);
    expect(ledger.entries['2.44.0']?.verdict).toBe('pending');
  });
});

describe('POSIX process guard and macOS/Linux triggers', () => {
  it('parses ps output and fails closed when POSIX process inspection fails', async () => {
    const parsed = parsePosixPsOutput(
      [
        '  101 /opt/antigravity/antigravity /opt/antigravity/antigravity --flag',
        '  202 bash bash -l',
        '  303 language_server /opt/antigravity/resources/bin/language_server',
      ].join('\n'),
    );
    expect(parsed).toEqual([
      { pid: 101, name: 'antigravity', executable: '/opt/antigravity/antigravity' },
      { pid: 202, name: 'bash', executable: null },
      { pid: 303, name: 'language_server', executable: '/opt/antigravity/resources/bin/language_server' },
    ]);

    await expect(
      listPosixProcesses({
        platform: 'darwin',
        exec: vi.fn(async () => {
          throw new Error('ps unavailable');
        }) as never,
      }),
    ).rejects.toThrow(/PROCESS_CHECK_UNAVAILABLE/);
  });

  it('installs, checks health, and removes macOS launchd plist and Linux systemd units', async () => {
    const f = await fixture();
    const launchAgents = path.join(f.root, 'LaunchAgents');
    const macOpts = {
      ...f,
      platform: 'darwin' as const,
      startupDir: launchAgents,
      nodePath: process.execPath,
      scriptPath: path.join(f.root, 'reapply.mjs'),
    };
    put(macOpts.scriptPath, '// stub');
    const plist = renderLaunchdPlist(macOpts);
    expect(plist).toContain('com.agy-kit.reapply');
    expect(plist).toContain('<key>WatchPaths</key>');
    expect(plist).toContain('<key>RunAtLoad</key>');
    expect(plist).toContain('--wait-stable');
    expect(plist).toContain('--mac-clone');
    expect(() => renderLaunchdPlist({ ...macOpts, macMode: 'inplace' })).toThrow(/MACOS_INPLACE_REFUSED/);
    const macInstalled = installAutostart(macOpts);
    expect(macInstalled.action).toBe('autostart-installed');
    expect(macInstalled.macMode).toBe('clone');
    expect(fs.existsSync(autostartPath(macOpts))).toBe(true);
    expect(checkAutostartHealth(macOpts).status).toBe('ok');
    removeAutostart(macOpts);
    expect(fs.existsSync(autostartPath(macOpts))).toBe(false);

    const systemdDir = path.join(f.root, 'systemd-user');
    const linuxOpts = {
      ...f,
      platform: 'linux' as const,
      startupDir: systemdDir,
      nodePath: process.execPath,
      scriptPath: macOpts.scriptPath,
      forceUserUnit: true,
    };
    const units = renderSystemdUnits(linuxOpts);
    expect(units.pathUnit).toContain('PathChanged=');
    expect(units.serviceUnit).toContain('Type=oneshot');
    expect(units.serviceUnit).toContain('--wait-stable');
    const linuxInstalled = installAutostart(linuxOpts);
    expect(linuxInstalled.action).toBe('autostart-installed');
    expect(fs.existsSync(autostartPath(linuxOpts))).toBe(true);
    expect(fs.existsSync(systemdServicePath(linuxOpts))).toBe(true);
    expect(checkAutostartHealth(linuxOpts).status).toBe('ok');
    fs.rmSync(systemdServicePath(linuxOpts));
    expect(checkAutostartHealth(linuxOpts).status).toBe('missing');
    removeAutostart(linuxOpts);
    expect(fs.existsSync(autostartPath(linuxOpts))).toBe(false);
  });

  it('waitForStableFile settles once size/mtime stop changing and fails closed on timeout or missing', async () => {
    let clock = 0;
    const samples = [
      { size: 10, mtimeMs: 1 },
      { size: 20, mtimeMs: 2 },
      { size: 20, mtimeMs: 2 },
      { size: 20, mtimeMs: 2 },
    ];
    let idx = 0;
    const ok = await waitForStableFile('/tmp/fake.asar', {
      stableMs: 2000,
      timeoutMs: 10000,
      pollMs: 1000,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      stat: () => samples[Math.min(idx++, samples.length - 1)],
    });
    expect(ok).toMatchObject({ stable: true, size: 20, mtimeMs: 2 });

    let t = 0;
    const unstable = await waitForStableFile('/tmp/fake.asar', {
      stableMs: 2000,
      timeoutMs: 3000,
      pollMs: 1000,
      now: () => t,
      sleep: async (ms) => {
        t += ms;
      },
      stat: () => ({ size: t, mtimeMs: t }),
    });
    expect(unstable).toMatchObject({ stable: false, reason: 'timeout' });

    const missing = await waitForStableFile('/tmp/missing.asar', {
      stat: () => {
        throw new Error('ENOENT');
      },
    });
    expect(missing).toMatchObject({ stable: false, reason: 'missing' });
  });
});
