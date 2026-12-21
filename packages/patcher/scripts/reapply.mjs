#!/usr/bin/env node
// Local-only drift detection and idempotent re-application after an Antigravity update.
// Never starts, stops, or kills Antigravity and never makes network calls.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deploy, resolveResources, selfTest, stateHome } from './deploy.mjs';
import { classifyUpdateProcesses, listWindowsProcesses } from './update-preflight.mjs';
import { compatibilityFor, formatCompatibility } from './compatibility.mjs';
import { assertNodeVersion, expandArgv, resolveAbsoluteEnvPath } from './lib/cli-utils.mjs';

const AUTOSTART_FILE = 'agy-kit-patch-reapply.vbs';
const USAGE = [
  'Usage: node scripts/reapply.mjs [--resources PATH] [--check] [--json] [--quiet]',
  '       [--install-autostart|--remove-autostart|--autostart-status] [--log FILE]',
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
    if (arg === '--resources' || arg === '--log' || arg === '--state-home') {
      const value = args[index + 1];
      if (!value || value.startsWith('--')) fail('USAGE', `${arg} requires a value.`);
      index += 1;
      if (arg === '--resources') options.resources = value;
      else if (arg === '--log') options.log = path.resolve(value);
      else options.stateHome = path.resolve(value);
    } else if (arg === '--json') options.json = true;
    else if (arg === '--quiet') options.quiet = true;
    else if (arg === '--check') options.check = true;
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
  if (platform !== 'win32') {
    fail(
      'AUTOSTART_UNSUPPORTED',
      'Logon autostart management is implemented for Windows only. On macOS/Linux, run reapply.mjs --auto from launchd/systemd/cron.',
    );
  }
  if (options.startupDir) return path.resolve(options.startupDir);
  const env = options.env || process.env;
  const home = options.home || os.homedir();
  const appData = resolveAbsoluteEnvPath(env.APPDATA, path.join(home, 'AppData', 'Roaming'));
  return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
}

export function autostartPath(options = {}) {
  return path.join(startupDirectory(options), AUTOSTART_FILE);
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

export function installAutostart(options = {}) {
  const file = autostartPath(options);
  const command = buildAutostartCommand(options);
  const content = [
    "' agy-kit patch reapply logon trigger. Managed by: agy-kit patch reapply --install-autostart",
    'Set shell = CreateObject("WScript.Shell")',
    `shell.Run ${vbsString(command.command)}, 0, False`,
    '',
  ].join('\r\n');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `\ufeff${content}`, 'utf16le');
  return { action: 'autostart-installed', path: file, command: command.command, log: command.log, resources: command.resources };
}

export function removeAutostart(options = {}) {
  const file = autostartPath(options);
  const removed = fs.existsSync(file);
  if (removed) fs.rmSync(file, { force: true });
  return { action: 'autostart-removed', path: file, removed };
}

export function autostartStatus(options = {}) {
  const file = autostartPath(options);
  const installed = fs.existsSync(file);
  let content = null;
  if (installed) {
    try {
      content = fs.readFileSync(file, 'utf16le').replace(/^\ufeff/, '');
    } catch {
      content = null;
    }
  }
  return { action: 'autostart-status', path: file, installed, content };
}

async function inspectRunningProcesses(resources, options, hooks) {
  const platform = options.platform || process.platform;
  if (platform !== 'win32') {
    return {
      supported: false,
      blocked: false,
      matching: [],
      otherInstallations: [],
      unverifiable: [],
      warning: 'Process guard is Windows-only; close Antigravity before re-applying on this platform.',
    };
  }
  try {
    const processes = await (hooks.listProcesses || listWindowsProcesses)(options);
    const installation = fs.realpathSync(path.dirname(resources));
    const classified = classifyUpdateProcesses(installation, processes, options);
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
    const result = {
      ok: true,
      action: 'skip',
      status: 'patched',
      exitCode: 0,
      ...base,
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
    const result = blockedResult(report, processes, resources, options);
    appendLog(options, `blocked: ${result.message}`);
    return result;
  }
  let deployed;
  try {
    deployed = await deploy({ ...options, resources });
  } catch (error) {
    appendLog(options, `failed: ${error.message}`);
    throw error;
  }
  if (!deployed.selfTest?.ok) {
    fail(
      'SELF_TEST_FAILED',
      'The patch command completed without a passing post-patch self-test. Run "patch self-test" and inspect the installation before reopening Antigravity.',
    );
  }
  const result = {
    ok: true,
    action: 'apply',
    status: 'patched',
    exitCode: 0,
    resources,
    version: deployed.version,
    compatibility: deployed.compatibility || base.compatibility,
    backup: deployed.backup,
    selfTest: deployed.selfTest,
    processes,
    message:
      `Reapplied patch to standalone ${deployed.version}. Close/reopen Antigravity if it was open; this command did not stop or launch it.` +
      (processes.warning ? ` ${processes.warning}` : ''),
  };
  appendLog(options, `apply: patched ${deployed.version}; backup=${deployed.backup}; self-test=PASS`);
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
  if (options.removeAutostart || options.autostartStatus) {
    if (options.json) console.log(JSON.stringify(autostart, null, 2));
    else if (!options.quiet) {
      if (autostart.action === 'autostart-installed') console.log(`Autostart installed: ${autostart.path}`);
      else if (autostart.action === 'autostart-removed')
        console.log(autostart.removed ? `Autostart removed: ${autostart.path}` : `Autostart was not installed: ${autostart.path}`);
      else console.log(`Autostart ${autostart.installed ? 'installed' : 'not installed'}: ${autostart.path}`);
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
