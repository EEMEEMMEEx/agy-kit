#!/usr/bin/env node
// Local-only drift detection and idempotent re-application after an Antigravity update.
// Never starts, stops, or kills Antigravity and never makes network calls.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deploy, resolveResources, selfTest, stateHome } from './deploy.mjs';
import { classifyUpdateProcesses, listPosixProcesses, listWindowsProcesses } from './update-preflight.mjs';
import { compatibilityFor, formatCompatibility } from './compatibility.mjs';
import { ledgerPath, readLedger, recordVerdict, summarizeSelfTest } from './compatibility-ledger.mjs';
import { staticSidebarReport } from './verify-sidebar.mjs';
import { cloneMacApp, DEFAULT_TARGET as DEFAULT_MAC_CLONE_TARGET } from './macos-clone.mjs';
import { assertNodeVersion, expandArgv, resolveAbsoluteEnvPath } from './lib/cli-utils.mjs';

const ROOT_PACKAGE_JSON = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'package.json');

function readKitVersionSafe() {
  try {
    const pkg = JSON.parse(fs.readFileSync(ROOT_PACKAGE_JSON, 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : null;
  } catch {
    return null;
  }
}

function recordReapplyVerdict(options, payload) {
  const result = recordVerdict(stateHome(options), {
    agyKitVersion: readKitVersionSafe(),
    source: options.auto ? 'reapply-auto' : 'reapply',
    ...payload,
  });
  if (!result.ok && options.log) appendLog(options, `ledger-warn: ${result.error}`);
  return result;
}

function toSidebarLedgerSummary(sidebar) {
  if (!sidebar) return undefined;
  return {
    passed: sidebar.passed,
    total: sidebar.total,
    missing: sidebar.missing || [],
    archiveOk: Boolean(sidebar.archiveOk),
    pluginOk: Boolean(sidebar.pluginOk),
  };
}

const AUTOSTART_FILE = 'agy-kit-patch-reapply.vbs';
const AUTOSTART_MARKER_FILE = 'autostart.json';
const LAUNCHD_LABEL = 'com.agy-kit.reapply';
const LAUNCHD_FILE = `${LAUNCHD_LABEL}.plist`;
const SYSTEMD_UNIT_BASE = 'agy-kit-reapply';
const USAGE = [
  'Usage: node scripts/reapply.mjs [--resources PATH] [--check] [--json] [--quiet]',
  '       [--install-autostart|--remove-autostart|--autostart-status] [--print] [--log FILE]',
  'Close Antigravity before re-applying; this command warns but never stops or launches it.',
  '--auto and --reapply are accepted aliases for the default one-shot reapply action.',
].join('\n');

function fail(code, message, exitCode = 1) {
  const error = new Error(`${code}: ${message}`);
  error.code = code;
  error.exitCode = exitCode;
  throw error;
}

export function parseReapplyArgs(rawArgs) {
  const args = expandArgv(rawArgs);
  const options = {};
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--resources' || arg === '--log' || arg === '--state-home' || arg === '--mac-mode' || arg === '--clone-target') {
      const value = args[index + 1];
      if (!value || value.startsWith('--')) fail('USAGE', `${arg} requires a value.`);
      index += 1;
      if (arg === '--resources') options.resources = value;
      else if (arg === '--log') options.log = path.resolve(value);
      else if (arg === '--state-home') options.stateHome = path.resolve(value);
      else if (arg === '--mac-mode') {
        if (!['clone', 'inplace'].includes(value)) fail('USAGE', `--mac-mode must be 'clone' or 'inplace'.`);
        options.macMode = value;
      } else options.cloneTarget = path.resolve(value);
    } else if (arg === '--json') options.json = true;
    else if (arg === '--quiet') options.quiet = true;
    else if (arg === '--check') options.check = true;
    else if (arg === '--print') options.print = true;
    else if (arg === '--wait-stable') options.waitStable = true;
    else if (arg === '--mac-clone') options.macClone = true;
    else if (arg === '--allow-inplace-macos') options.allowInplaceMacos = true;
    else if (arg === '--auto' || arg === '--reapply') options.auto = true;
    else if (arg === '--install-autostart') options.installAutostart = true;
    else if (arg === '--remove-autostart') options.removeAutostart = true;
    else if (arg === '--autostart-status') options.autostartStatus = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else fail('USAGE', `Unknown argument: ${arg}`);
  }
  const autostartModes = ['installAutostart', 'removeAutostart', 'autostartStatus'].filter((key) => options[key]);
  if (autostartModes.length > 1) fail('USAGE', 'Choose only one of --install-autostart, --remove-autostart or --autostart-status.');
  if (options.check && autostartModes.length) fail('USAGE', '--check cannot be combined with autostart management.');
  return options;
}

export function appendLog(options, message) {
  if (!options.log) return;
  try {
    fs.mkdirSync(path.dirname(options.log), { recursive: true });
    fs.appendFileSync(options.log, `[${new Date().toISOString()}] ${message}\n`);
  } catch {
    // Logging must never turn a safe no-op or a completed patch into a failure.
  }
}

function windowsArg(value) {
  const text = String(value);
  if (!/[\s"]/.test(text)) return text;
  return `"${text.replaceAll('"', '\\"')}"`;
}

function vbsString(value) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

export function startupDirectory(options = {}) {
  const platform = options.platform || process.platform;
  if (options.startupDir) return path.resolve(options.startupDir);
  const env = options.env || process.env;
  const home = options.home || os.homedir();
  if (platform === 'darwin') {
    return path.join(home, 'Library', 'LaunchAgents');
  }
  if (platform === 'linux') {
    return path.join(resolveAbsoluteEnvPath(env.XDG_CONFIG_HOME, path.join(home, '.config')), 'systemd', 'user');
  }
  const appData = resolveAbsoluteEnvPath(env.APPDATA, path.join(home, 'AppData', 'Roaming'));
  return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
}

export function autostartPath(options = {}) {
  const platform = options.platform || process.platform;
  const dir = startupDirectory(options);
  if (platform === 'darwin') return path.join(dir, LAUNCHD_FILE);
  if (platform === 'linux') return path.join(dir, `${SYSTEMD_UNIT_BASE}.path`);
  return path.join(dir, AUTOSTART_FILE);
}

export function systemdServicePath(options = {}) {
  return path.join(startupDirectory({ ...options, platform: 'linux' }), `${SYSTEMD_UNIT_BASE}.service`);
}

function xmlEscape(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function systemdQuote(value) {
  const text = String(value);
  if (!/[\s"'\\]/.test(text)) return text;
  return `"${text.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}

export async function waitForStableFile(filePath, options = {}) {
  const stableMs = options.stableMs ?? 10000;
  const timeoutMs = options.timeoutMs ?? 120000;
  const pollMs = options.pollMs ?? 1000;
  const statFn = options.stat || ((target) => fs.statSync(target));
  const nowFn = options.now || (() => Date.now());
  const sleepFn = options.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const start = nowFn();
  let lastSize = null;
  let lastMtime = null;
  let stableSince = null;
  while (true) {
    let st;
    try {
      st = statFn(filePath);
    } catch {
      return { stable: false, reason: 'missing', elapsedMs: Math.max(0, nowFn() - start) };
    }
    const now = nowFn();
    if (lastSize === st.size && lastMtime === st.mtimeMs) {
      if (stableSince === null) stableSince = now;
      if (now - stableSince >= stableMs) {
        return { stable: true, elapsedMs: Math.max(0, now - start), size: st.size, mtimeMs: st.mtimeMs };
      }
    } else {
      lastSize = st.size;
      lastMtime = st.mtimeMs;
      stableSince = now;
    }
    if (now - start >= timeoutMs) {
      return { stable: false, reason: 'timeout', elapsedMs: Math.max(0, now - start), size: st.size, mtimeMs: st.mtimeMs };
    }
    await sleepFn(pollMs);
  }
}

export function renderLaunchdPlist(options = {}) {
  const macMode = options.macMode || 'clone';
  if (macMode === 'inplace' && !options.allowInplaceMacos) {
    fail(
      'MACOS_INPLACE_REFUSED',
      'Refusing unattended in-place patching of a signed macOS .app bundle. Use default --mac-mode clone, or pass --allow-inplace-macos explicitly.',
    );
  }
  const resources = resolveResources(options.resources, 'darwin', options.env);
  const state = stateHome(options);
  const log = path.resolve(options.log || path.join(state, 'reapply.log'));
  const node = options.nodePath || process.execPath;
  const script = options.scriptPath || fileURLToPath(import.meta.url);
  const cloneTarget = path.resolve(options.cloneTarget || DEFAULT_MAC_CLONE_TARGET);
  const watchPath = path.join(resources, 'app.asar');
  const args = [
    node,
    script,
    '--auto',
    '--quiet',
    '--wait-stable',
    ...(macMode === 'clone' ? ['--mac-clone', '--clone-target', cloneTarget] : ['--allow-inplace-macos']),
    '--log',
    log,
    '--resources',
    resources,
    '--state-home',
    state,
  ];
  const programArgs = args.map((a) => `      <string>${xmlEscape(a)}</string>`).join('\n');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '  <dict>',
    '    <key>Label</key>',
    `    <string>${LAUNCHD_LABEL}</string>`,
    '    <key>ProgramArguments</key>',
    '    <array>',
    programArgs,
    '    </array>',
    '    <key>RunAtLoad</key>',
    '    <true/>',
    '    <key>ThrottleInterval</key>',
    '    <integer>15</integer>',
    '    <key>WatchPaths</key>',
    '    <array>',
    `      <string>${xmlEscape(watchPath)}</string>`,
    '    </array>',
    '    <key>StandardOutPath</key>',
    `    <string>${xmlEscape(log)}</string>`,
    '    <key>StandardErrorPath</key>',
    `    <string>${xmlEscape(log)}</string>`,
    '  </dict>',
    '</plist>',
    '',
  ].join('\n');
}

export function renderSystemdUnits(options = {}) {
  const resources = resolveResources(options.resources, 'linux', options.env);
  const state = stateHome(options);
  const log = path.resolve(options.log || path.join(state, 'reapply.log'));
  const node = options.nodePath || process.execPath;
  const script = options.scriptPath || fileURLToPath(import.meta.url);
  const execLine = [node, script, '--auto', '--quiet', '--wait-stable', '--log', log, '--resources', resources, '--state-home', state]
    .map(systemdQuote)
    .join(' ');
  const pathUnit = [
    '[Unit]',
    'Description=Watch Antigravity app.asar for updates (agy-kit)',
    '',
    '[Path]',
    `PathChanged=${path.join(resources, 'app.asar')}`,
    `Unit=${SYSTEMD_UNIT_BASE}.service`,
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n');
  const serviceUnit = [
    '[Unit]',
    'Description=Re-apply agy-kit patch after Antigravity update',
    '',
    '[Service]',
    'Type=oneshot',
    `ExecStart=${execLine}`,
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n');
  return { pathUnit, serviceUnit, execLine, resources, state, log, node, script };
}

function isWritableDir(target) {
  try {
    fs.accessSync(target, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export function buildAutostartCommand(options = {}) {
  const resources = resolveResources(options.resources, options.platform, options.env);
  const state = stateHome(options);
  const log = path.resolve(options.log || path.join(state, 'reapply.log'));
  const node = options.nodePath || process.execPath;
  const script = options.scriptPath || fileURLToPath(import.meta.url);
  const args = [node, script, '--auto', '--quiet', '--log', log, '--resources', resources, '--state-home', state];
  return { resources, state, log, args, command: args.map(windowsArg).join(' ') };
}

export function autostartMarkerPath(options = {}) {
  return path.join(stateHome(options), AUTOSTART_MARKER_FILE);
}

export function readAutostartMarker(options = {}) {
  const file = autostartMarkerPath(options);
  if (!fs.existsSync(file)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function installAutostart(options = {}) {
  const platform = options.platform || process.platform;
  const file = autostartPath(options);
  const markerPath = autostartMarkerPath(options);
  if (platform === 'darwin') {
    const resources = resolveResources(options.resources, 'darwin', options.env);
    const state = stateHome(options);
    const log = path.resolve(options.log || path.join(state, 'reapply.log'));
    const node = options.nodePath || process.execPath;
    const script = options.scriptPath || fileURLToPath(import.meta.url);
    const plist = renderLaunchdPlist({ ...options, resources, stateHome: state, log, nodePath: node, scriptPath: script });
    if (options.print) {
      return { action: 'autostart-printed', platform, path: file, content: plist, resources, log };
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, plist, 'utf8');
    const marker = {
      optedIn: true,
      platform,
      macMode: options.macMode || 'clone',
      cloneTarget: path.resolve(options.cloneTarget || DEFAULT_MAC_CLONE_TARGET),
      waitStable: true,
      targetPath: file,
      nodePath: node,
      scriptPath: script,
      resources,
      stateHome: state,
      log,
      installedAt: new Date().toISOString(),
    };
    fs.mkdirSync(path.dirname(markerPath), { recursive: true });
    fs.writeFileSync(markerPath, `${JSON.stringify(marker, null, 2)}\n`, 'utf8');
    return {
      action: 'autostart-installed',
      platform,
      macMode: marker.macMode,
      cloneTarget: marker.cloneTarget,
      path: file,
      markerPath,
      resources,
      log,
      note:
        marker.macMode === 'clone'
          ? `Configured macOS clone trigger -> ${marker.cloneTarget}; load with: launchctl load -w ${file}`
          : `Configured macOS in-place trigger; load with: launchctl load -w ${file}`,
    };
  }
  if (platform === 'linux') {
    const rendered = renderSystemdUnits(options);
    const serviceFile = systemdServicePath(options);
    const writable = options.forceUserUnit || isWritableDir(rendered.resources);
    if (options.print || !writable) {
      return {
        action: writable ? 'autostart-printed' : 'system-hook-required',
        platform,
        path: file,
        servicePath: serviceFile,
        resources: rendered.resources,
        log: rendered.log,
        pathUnit: rendered.pathUnit,
        serviceUnit: rendered.serviceUnit,
        note: writable
          ? 'Review these units or rerun without --print to write them.'
          : `${rendered.resources} is not writable by this user (root-owned install). Use the pacman hook (scripts/linux/agy-kit-reapply.hook) or dpkg hook (scripts/linux/99agy-kit-reapply) with ANTIGRAVITY_ADDON_STATE_DIR=/var/lib/agy-kit instead.`,
      };
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, rendered.pathUnit, 'utf8');
    fs.writeFileSync(serviceFile, rendered.serviceUnit, 'utf8');
    const marker = {
      optedIn: true,
      platform,
      targetPath: file,
      servicePath: serviceFile,
      nodePath: rendered.node,
      scriptPath: rendered.script,
      resources: rendered.resources,
      stateHome: rendered.state,
      log: rendered.log,
      installedAt: new Date().toISOString(),
    };
    fs.mkdirSync(path.dirname(markerPath), { recursive: true });
    fs.writeFileSync(markerPath, `${JSON.stringify(marker, null, 2)}\n`, 'utf8');
    return {
      action: 'autostart-installed',
      platform,
      path: file,
      servicePath: serviceFile,
      markerPath,
      resources: rendered.resources,
      log: rendered.log,
      note: 'Enable with: systemctl --user daemon-reload && systemctl --user enable --now agy-kit-reapply.path',
    };
  }
  const command = buildAutostartCommand(options);
  const content = [
    "' agy-kit patch reapply logon trigger. Managed by: agy-kit patch reapply --install-autostart",
    'Set shell = CreateObject("WScript.Shell")',
    `shell.Run ${vbsString(command.command)}, 0, False`,
    '',
  ].join('\r\n');
  if (options.print) {
    return { action: 'autostart-printed', platform, path: file, content, command: command.command, resources: command.resources, log: command.log };
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `\ufeff${content}`, 'utf16le');
  const marker = {
    optedIn: true,
    platform,
    targetPath: file,
    nodePath: command.args[0],
    scriptPath: command.args[1],
    resources: command.resources,
    stateHome: command.state,
    log: command.log,
    installedAt: new Date().toISOString(),
  };
  fs.mkdirSync(path.dirname(markerPath), { recursive: true });
  fs.writeFileSync(markerPath, `${JSON.stringify(marker, null, 2)}\n`, 'utf8');
  return { action: 'autostart-installed', platform, path: file, markerPath, command: command.command, log: command.log, resources: command.resources };
}

export function removeAutostart(options = {}) {
  const platform = options.platform || process.platform;
  const file = autostartPath(options);
  const removed = fs.existsSync(file);
  if (removed) fs.rmSync(file, { force: true });
  let serviceRemoved = false;
  if (platform === 'linux') {
    const svc = systemdServicePath(options);
    if (fs.existsSync(svc)) {
      fs.rmSync(svc, { force: true });
      serviceRemoved = true;
    }
  }
  const markerPath = autostartMarkerPath(options);
  if (fs.existsSync(markerPath)) fs.rmSync(markerPath, { force: true });
  return { action: 'autostart-removed', platform, path: file, markerPath, removed: removed || serviceRemoved };
}

export function autostartStatus(options = {}) {
  const platform = options.platform || process.platform;
  const file = autostartPath(options);
  const installed = fs.existsSync(file) && (platform !== 'linux' || fs.existsSync(systemdServicePath(options)));
  const marker = readAutostartMarker(options);
  let content = null;
  if (fs.existsSync(file)) {
    try {
      content = platform === 'win32'
        ? fs.readFileSync(file, 'utf16le').replace(/^\ufeff/, '')
        : fs.readFileSync(file, 'utf8');
    } catch {
      content = null;
    }
  }
  return { action: 'autostart-status', platform, path: file, markerPath: autostartMarkerPath(options), optedIn: Boolean(marker?.optedIn), installed, marker, content };
}

export function checkAutostartHealth(options = {}) {
  const platform = options.platform || process.platform;
  const markerPath = autostartMarkerPath(options);
  const marker = readAutostartMarker(options);
  const optedIn = Boolean(marker?.optedIn);
  if (!['win32', 'darwin', 'linux'].includes(platform)) {
    return { supported: false, optedIn, installed: false, status: 'unsupported', reasons: [], path: null, markerPath, marker };
  }
  let file = null;
  try {
    file = autostartPath(options);
  } catch {
    return { supported: false, optedIn, installed: false, status: 'unsupported', reasons: [], path: null, markerPath, marker };
  }
  const serviceExists = platform !== 'linux' || fs.existsSync(systemdServicePath(options));
  const installed = fs.existsSync(file) && serviceExists;
  if (!optedIn) {
    return { supported: true, optedIn: false, installed, status: 'not-opted-in', reasons: [], path: file, markerPath, marker };
  }
  if (!installed) {
    const missingDetail = platform === 'linux' && fs.existsSync(file) && !serviceExists
      ? 'systemd .service unit is missing'
      : 'autostart launcher file is missing';
    return { supported: true, optedIn: true, installed: false, status: 'missing', reasons: [missingDetail], path: file, markerPath, marker };
  }
  const canonical = (p) => {
    try { return fs.existsSync(p) ? fs.realpathSync(p) : path.resolve(p); }
    catch { return path.resolve(p); }
  };
  const reasons = [];
  if (marker.nodePath && !fs.existsSync(marker.nodePath)) reasons.push(`node executable missing: ${marker.nodePath}`);
  if (marker.scriptPath && !fs.existsSync(marker.scriptPath)) reasons.push(`reapply script missing: ${marker.scriptPath}`);
  if (options.resources && marker.resources && canonical(options.resources) !== canonical(marker.resources)) {
    reasons.push(`resources path mismatch (${marker.resources} vs ${path.resolve(options.resources)})`);
  }
  const expectedState = stateHome(options);
  if (marker.stateHome && canonical(expectedState) !== canonical(marker.stateHome)) {
    reasons.push(`stateHome mismatch (${marker.stateHome} vs ${path.resolve(expectedState)})`);
  }
  return {
    supported: true,
    optedIn: true,
    installed: true,
    status: reasons.length ? 'stale' : 'ok',
    reasons,
    path: file,
    markerPath,
    marker,
  };
}

async function inspectRunningProcesses(resources, options, hooks) {
  const platform = options.platform || process.platform;
  try {
    const lister = hooks.listProcesses || (platform === 'win32' ? listWindowsProcesses : listPosixProcesses);
    const processes = await lister({ ...options, platform });
    const installation = fs.realpathSync(path.dirname(resources));
    const classified = classifyUpdateProcesses(installation, processes, { ...options, platform });
    return { supported: true, blocked: false, ...classified };
  } catch (error) {
    return {
      supported: true,
      blocked: true,
      error: error.message,
      matching: [],
      otherInstallations: [],
      unverifiable: [],
    };
  }
}

function processList(processes) {
  return (processes.matching || [])
    .map((item) => `${item.name} (pid ${item.pid}${item.executable ? `, ${item.executable}` : ''})`)
    .join(', ');
}

function blockedResult(report, processes, resources, options) {
  let message;
  if (processes.blocked) {
    message = `Antigravity process inspection failed (${processes.error || 'unknown error'}); refusing to write. Close Antigravity and retry, or use the manual patch command.`;
  } else if (processes.unverifiable?.length) {
    message = `Antigravity-related process identity could not be verified (${processes.unverifiable.map((item) => `${item.name} pid ${item.pid}`).join(', ')}); close it and rerun. No files changed.`;
  } else {
    message = `Antigravity is running (${processList(processes)}). Close it and rerun; this command never stops or launches Antigravity. No files changed.`;
  }
  return {
    ok: false,
    action: 'blocked',
    status: report.status,
    exitCode: 3,
    resources,
    version: report.version,
    compatibility: report.compatibility,
    selfTest: report,
    processes,
    message,
  };
}

export async function reapply(options = {}, hooks = {}) {
  const resources = resolveResources(options.resources, options.platform, options.env);
  if (options.waitStable) {
    const waitFn = hooks.waitForStableFile || waitForStableFile;
    const settled = await waitFn(path.join(resources, 'app.asar'), {
      stableMs: options.stableMs,
      timeoutMs: options.stableTimeoutMs,
      pollMs: options.pollMs,
    });
    if (!settled.stable) {
      fail(
        'ARCHIVE_UNSTABLE',
        `app.asar did not stabilize (${settled.reason}, elapsed=${settled.elapsedMs}ms); refusing to patch. No files changed.`,
      );
    }
  }
  if (options.macClone) {
    const processes = await inspectRunningProcesses(resources, { ...options, platform: options.platform || 'darwin' }, hooks);
    if (processes.blocked || processes.matching?.length || processes.unverifiable?.length) {
      const dummyReport = { ok: false, status: 'updated', version: 'unknown', checks: [] };
      const result = blockedResult(dummyReport, processes, resources, options);
      appendLog(options, `blocked(mac-clone): ${result.message}`);
      return result;
    }
    const sourceApp = path.dirname(path.dirname(resources));
    const targetApp = path.resolve(options.cloneTarget || DEFAULT_MAC_CLONE_TARGET);
    const cloneFn = hooks.cloneMacApp || cloneMacApp;
    const cloned = await cloneFn({ source: sourceApp, target: targetApp });
    appendLog(options, `mac-clone: refreshed ${cloned.target} from ${cloned.source} (${cloned.version})`);
    return {
      ok: true,
      action: 'clone',
      status: 'patched',
      exitCode: 0,
      resources,
      version: cloned.version,
      cloneTarget: cloned.target,
      message: `Refreshed signed macOS clone at ${cloned.target} (${cloned.version}); official app untouched.`,
    };
  }
  const report = selfTest({ ...options, resources });
  const base = {
    resources,
    version: report.version,
    compatibility: report.compatibility || compatibilityFor(report.version),
    selfTest: report,
  };
  if (options.check) {
    const result = {
      ok: report.ok && report.status === 'patched',
      action: 'check',
      status: report.status,
      exitCode: report.ok && report.status === 'patched' ? 0 : 1,
      ...base,
      message:
        report.ok && report.status === 'patched'
          ? `Patch is current for standalone ${report.version}; no reapply is needed.`
          : `Patch is not current (status=${report.status}); run reapply after closing Antigravity.`,
    };
    appendLog(options, `${result.action}: ${result.status} (${report.version})`);
    return result;
  }
  if (report.ok && report.status === 'patched') {
    const sidebar = staticSidebarReport({ resources, stateHome: stateHome(options), home: options.home });
    const verdict = sidebar.archiveOk ? 'verified-local' : 'failed-local';
    const ledgerResult = recordReapplyVerdict(options, {
      version: report.version,
      layoutId: base.compatibility?.layoutId || null,
      archiveSha256: report.originalArchiveSha256 || null,
      patchedArchiveSha256: report.patchedArchiveSha256 || null,
      verdict,
      anchors: 'ok',
      selfTest: summarizeSelfTest(report),
      sidebarStatic: toSidebarLedgerSummary(sidebar),
    });
    const { ledger } = readLedger(stateHome(options));
    const compatibility = compatibilityFor(report.version, {
      ledger,
      archiveHash: report.originalArchiveSha256 || null,
    });
    const result = {
      ok: true,
      action: 'skip',
      status: 'patched',
      exitCode: 0,
      ...base,
      compatibility,
      sidebarStatic: toSidebarLedgerSummary(sidebar),
      ledgerPath: ledgerResult.path || ledgerPath(stateHome(options)),
      message: `Already patched: standalone ${report.version} matches verified patch state; no files changed.`,
    };
    appendLog(options, `skip: already patched (${report.version})`);
    return result;
  }
  if (report.status === 'patched' && !report.ok) {
    const problems = report.checks.filter((check) => check.status === 'fail').map((check) => check.detail);
    const failed = report.checks.filter((check) => check.status === 'fail');
    const backupVerified = report.checks.some((check) => check.id === 'original-backup' && check.status === 'pass');
    const onlyOutdatedSidebarGuard =
      failed.length > 0 && failed.every((check) => check.id === 'sidebar-menu-guard') && backupVerified;
    if (!onlyOutdatedSidebarGuard) {
      fail(
        'REAPPLY_REFUSED',
        `The installed patch failed verification (${problems.join('; ') || 'unknown failure'}). Refusing to overwrite it; existing backups were not changed. Run "patch self-test" for details.`,
      );
    }
  }
  if (['unmanaged', 'drifted', 'invalid'].includes(report.status)) {
    const problems = report.checks.filter((check) => check.status === 'fail').map((check) => check.detail);
    fail(
      'REAPPLY_REFUSED',
      `Refusing to reapply because the installation is ${report.status} (${problems.join('; ') || 'no detail'}). No files were changed and existing backups were preserved.`,
    );
  }
  const unsafePaths = report.checks.filter(
    (check) =>
      (check.id === 'user-data-outside-app' || check.id === 'restore-data-outside-app') && check.status === 'fail',
  );
  if (unsafePaths.length) {
    fail(
      'REAPPLY_REFUSED',
      `Refusing to reapply because user data or restore data is inside the app directory (${unsafePaths.map((check) => check.detail).join('; ')}). Move it outside the app directory, or unset the overriding path; no files were changed.`,
    );
  }
  const processes = await inspectRunningProcesses(resources, options, hooks);
  if (processes.blocked || processes.matching?.length || processes.unverifiable?.length) {
    recordReapplyVerdict(options, {
      version: report.version,
      layoutId: base.compatibility?.layoutId || null,
      archiveSha256: report.originalArchiveSha256 || null,
      verdict: 'pending',
      anchors: 'pending',
      selfTest: summarizeSelfTest(report),
    });
    const result = blockedResult(report, processes, resources, options);
    appendLog(options, `blocked: ${result.message}`);
    return result;
  }
  let deployed;
  try {
    deployed = await deploy({ ...options, resources, skipLedger: true });
  } catch (error) {
    recordReapplyVerdict(options, {
      version: report.version,
      layoutId: base.compatibility?.layoutId || null,
      archiveSha256: report.originalArchiveSha256 || null,
      verdict: 'failed-local',
      anchors: error.code || 'ERROR',
      selfTest: summarizeSelfTest(report),
    });
    appendLog(options, `failed: ${error.message}`);
    throw error;
  }
  if (!deployed.selfTest?.ok) {
    recordReapplyVerdict(options, {
      version: deployed.version || report.version,
      layoutId: deployed.compatibility?.layoutId || base.compatibility?.layoutId || null,
      archiveSha256: deployed.originalArchiveSha256 || report.originalArchiveSha256 || null,
      verdict: 'failed-local',
      anchors: 'SELF_TEST_FAILED',
      selfTest: summarizeSelfTest(deployed.selfTest),
    });
    fail(
      'SELF_TEST_FAILED',
      'The patch command completed without a passing post-patch self-test. Run "patch self-test" and inspect the installation before reopening Antigravity.',
    );
  }
  const sidebar = staticSidebarReport({ resources, stateHome: stateHome(options), home: options.home });
  const verdict = deployed.selfTest.ok && sidebar.archiveOk ? 'verified-local' : 'failed-local';
  const ledgerResult = recordReapplyVerdict(options, {
    version: deployed.version,
    layoutId: deployed.compatibility?.layoutId || base.compatibility?.layoutId || null,
    archiveSha256: deployed.originalArchiveSha256 || report.originalArchiveSha256 || null,
    patchedArchiveSha256: deployed.patchedArchiveSha256 || null,
    verdict,
    anchors: 'ok',
    selfTest: summarizeSelfTest(deployed.selfTest),
    sidebarStatic: toSidebarLedgerSummary(sidebar),
  });
  const { ledger } = readLedger(stateHome(options));
  const compatibility = compatibilityFor(deployed.version, {
    ledger,
    archiveHash: deployed.originalArchiveSha256 || report.originalArchiveSha256 || null,
  });
  const result = {
    ok: true,
    action: 'apply',
    status: 'patched',
    exitCode: 0,
    resources,
    version: deployed.version,
    compatibility,
    backup: deployed.backup,
    selfTest: deployed.selfTest,
    sidebarStatic: toSidebarLedgerSummary(sidebar),
    ledgerPath: ledgerResult.path || ledgerPath(stateHome(options)),
    processes,
    message:
      `Reapplied patch to standalone ${deployed.version}. Close/reopen Antigravity if it was open; this command did not stop or launch it.` +
      (processes.warning ? ` ${processes.warning}` : ''),
  };
  appendLog(options, `apply: patched ${deployed.version}; backup=${deployed.backup}; self-test=PASS; verdict=${verdict}`);
  return result;
}

export function formatResult(result) {
  const lines = [];
  const compat = result.compatibility ? formatCompatibility(result.compatibility) : 'unknown';
  if (result.action === 'skip') {
    lines.push(`ALREADY PATCHED (no files changed): standalone ${result.version} at ${result.resources}`);
    lines.push(`Compatibility: ${compat}`);
  } else if (result.action === 'apply') {
    lines.push(`REAPPLIED: standalone ${result.version} at ${result.resources}`);
    lines.push(`Compatibility: ${compat}`);
    if (result.backup) lines.push(`Original backup: ${result.backup}`);
    if (result.selfTest?.ok) lines.push(`Post-patch self-test: PASSED (${result.selfTest.checks.length} checks).`);
    if (result.processes?.warning) lines.push(result.processes.warning);
    lines.push('Reopen Antigravity manually if it was open. This command never stops or launches it.');
  } else if (result.action === 'clone') {
    lines.push(`CLONE REFRESHED: Antigravity ${result.version} -> ${result.cloneTarget}`);
    if (result.message) lines.push(result.message);
  } else if (result.action === 'blocked') {
    lines.push(`BLOCKED (no files changed): standalone ${result.version} at ${result.resources}`);
    lines.push(`Compatibility: ${compat}`);
    lines.push(result.message);
  } else {
    lines.push(`STATUS: ${result.status} — standalone ${result.version} at ${result.resources}`);
    lines.push(`Compatibility: ${compat}`);
    if (result.message) lines.push(result.message);
    const failed = (result.selfTest?.checks || []).filter((check) => check.status === 'fail');
    for (const check of failed) lines.push(`  [FAIL] ${check.id}: ${check.detail}`);
  }
  return lines.join('\n');
}

export async function runCli(argv = process.argv.slice(2)) {
  assertNodeVersion({ minMajor: 22, minMinor: 12, label: 'antigravity-add-model reapply' });
  const options = parseReapplyArgs(argv);
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  let autostart = null;
  if (options.removeAutostart) autostart = removeAutostart(options);
  else if (options.autostartStatus) autostart = autostartStatus(options);
  else if (options.installAutostart) autostart = installAutostart(options);
  if (options.removeAutostart || options.autostartStatus || options.print || autostart?.action === 'system-hook-required') {
    if (options.json) console.log(JSON.stringify(autostart, null, 2));
    else if (!options.quiet) {
      if (autostart.action === 'autostart-installed') console.log(`Autostart installed: ${autostart.path}`);
      else if (autostart.action === 'autostart-removed')
        console.log(autostart.removed ? `Autostart removed: ${autostart.path}` : `Autostart was not installed: ${autostart.path}`);
      else if (autostart.action === 'autostart-printed' || autostart.action === 'system-hook-required') {
        console.log(autostart.note);
        if (autostart.content) console.log(autostart.content);
        if (autostart.pathUnit) console.log(`# ${autostart.path}\n${autostart.pathUnit}`);
        if (autostart.serviceUnit) console.log(`# ${autostart.servicePath}\n${autostart.serviceUnit}`);
      } else console.log(`Autostart ${autostart.installed ? 'installed' : 'not installed'}: ${autostart.path}`);
    }
    return 0;
  }
  const result = await reapply({ ...options, installAutostart: false });
  if (autostart) result.autostart = autostart;
  if (result.action === 'skip' && autostart) appendLog(options, `autostart: ${autostart.path}`);
  if (options.json) console.log(JSON.stringify(result, null, 2));
  else if (!options.quiet) {
    console.log(formatResult(result));
    if (autostart?.action === 'autostart-installed') {
      console.log(`Logon autostart installed: ${autostart.path}`);
      console.log(`Autostart log: ${autostart.log}`);
    }
  }
  return result.exitCode ?? 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  let parsedForLog = null;
  try {
    parsedForLog = parseReapplyArgs(process.argv.slice(2));
    const code = await runCli(process.argv.slice(2));
    if (code !== 0) process.exitCode = code;
  } catch (error) {
    if (parsedForLog?.log) appendLog(parsedForLog, `error: ${error.message}`);
    if (parsedForLog?.json) console.log(JSON.stringify({ ok: false, error: error.message, code: error.code || null }, null, 2));
    else console.error(error.message.startsWith('USAGE:') ? error.message : `REAPPLY FAILED: ${error.message}`);
    process.exitCode = error.exitCode || 1;
  }
}
