#!/usr/bin/env node
// Read-only check for the four persistent Antigravity sidebar entries:
// New Conversation, Automations, Plugins, and Agy Kit.
// Requires a running Antigravity Hub launched with a DevTools port (Agy Kit launcher) for live CDP mode,
// or use --static for a read-only check of the installed patch archive and plugin registration.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as asar from '@electron/asar';
import { resolveResources, selfTest, SIDEBAR_REQUIRED_FLAGS } from './deploy.mjs';

export const CHECKS = [
  ['New Conversation', '[data-testid="new-conversation-button"]'],
  ['Automations', '[data-testid="automations-button"]'],
  ['Plugins', '[data-testid="plugins-button"]'],
  ['Agy Kit', '[data-testid="agy-management-trigger"]'],
];

const USAGE = [
  'Usage: node packages/patcher/scripts/verify-sidebar.mjs [--static] [--resources PATH] [--home PATH]',
  '  default   read-only CDP check against a running Antigravity Hub (DevTools port required)',
  '  --static  read-only check of the installed patch archive, sidebar flag guard, and Agy Kit plugin',
].join('\n');

export function parseVerifyArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--static') options.static = true;
    else if (arg === '--resources' || arg === '--home') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) throw new Error(`${arg} requires a path.`);
      if (arg === '--resources') options.resources = value;
      else options.home = value;
      index += 1;
    } else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

function checkAgyKitPlugin(homeDir) {
  const pluginsRoot = path.join(homeDir || os.homedir(), '.gemini', 'config', 'plugins');
  for (const id of ['agy-powertools', 'agy-kit']) {
    const dir = path.join(pluginsRoot, id);
    const manifestPath = path.join(dir, 'plugin.json');
    const sidecarPath = path.join(dir, 'sidecars', 'inspector', 'sidecar.json');
    if (fs.existsSync(manifestPath) && fs.existsSync(sidecarPath)) {
      return { ok: true, detail: `plugin ${id} and inspector sidecar present at ${dir}` };
    }
  }
  return {
    ok: false,
    detail: `Agy Kit plugin/sidecar manifest not found under ${pluginsRoot} (run install.ps1 --plugin)`,
  };
}

function readArchiveFile(archive, name) {
  asar.uncache(archive);
  return asar.extractFile(archive, path.normalize(name)).toString('utf8');
}

export function staticSidebarReport(options = {}) {
  let resources;
  let report;
  try {
    resources = resolveResources(options.resources);
    report = selfTest({ resources, stateHome: options.stateHome });
  } catch (error) {
    return {
      ok: false,
      archiveOk: false,
      pluginOk: false,
      passed: 0,
      total: CHECKS.length,
      missing: CHECKS.map(([name]) => name),
      missingFlags: [...SIDEBAR_REQUIRED_FLAGS],
      results: [],
      resources: options.resources || null,
      version: null,
      status: 'error',
      error: error.message,
      selfTest: null,
    };
  }
  if (!report.ok || report.status !== 'patched') {
    return {
      ok: false,
      archiveOk: false,
      pluginOk: checkAgyKitPlugin(options.home).ok,
      passed: 0,
      total: CHECKS.length,
      missing: CHECKS.map(([name]) => name),
      missingFlags: [...SIDEBAR_REQUIRED_FLAGS],
      results: [],
      resources,
      version: report.version,
      status: report.status,
      error: null,
      selfTest: report,
    };
  }
  let preload = '';
  try {
    preload = readArchiveFile(path.join(resources, 'app.asar'), 'dist/preload.js');
  } catch (error) {
    return {
      ok: false,
      archiveOk: false,
      pluginOk: checkAgyKitPlugin(options.home).ok,
      passed: 0,
      total: CHECKS.length,
      missing: CHECKS.map(([name]) => name),
      missingFlags: [...SIDEBAR_REQUIRED_FLAGS],
      results: [],
      resources,
      version: report.version,
      status: report.status,
      error: `cannot read patched dist/preload.js: ${error.message}`,
      selfTest: report,
    };
  }
  const guardPresent = preload.includes('__agyKitMendelFlagRetry') && preload.includes('GetMendelFlags');
  const hasFlag = (flag) => preload.includes(flag);
  const pluginCheck = checkAgyKitPlugin(options.home);
  const results = [
    ['New Conversation', report.ok && report.status === 'patched' && guardPresent, guardPresent ? 'sidebar navigation stays rendered' : 'sidebar guard is missing from dist/preload.js'],
    ['Automations', guardPresent && hasFlag('enable-sidecars'), 'requires enable-sidecars (extensibility.enabled)'],
    ['Plugins', guardPresent && hasFlag('enable-plugins') && hasFlag('enable-sidebar-redesign'), 'requires enable-plugins and enable-sidebar-redesign'],
    ['Agy Kit', pluginCheck.ok, pluginCheck.detail],
  ];
  const passed = results.filter(([, ok]) => ok).length;
  const missing = results.filter(([, ok]) => !ok).map(([name]) => name);
  const archiveOk = results.slice(0, 3).every(([, ok]) => ok);
  const missingFlags = SIDEBAR_REQUIRED_FLAGS.filter((flag) => !hasFlag(flag));
  return {
    ok: passed === results.length,
    archiveOk,
    pluginOk: pluginCheck.ok,
    passed,
    total: results.length,
    missing,
    missingFlags,
    results,
    resources,
    version: report.version,
    status: report.status,
    error: null,
    selfTest: report,
  };
}

export function runStaticCheck(options = {}) {
  const summary = staticSidebarReport(options);
  if (summary.error && !summary.version) {
    console.error(`FAIL: ${summary.error}`);
    return 1;
  }
  console.log(`Antigravity sidebar guard check (read-only, static): ${summary.version} at ${summary.resources}`);
  if (summary.error) {
    console.error(`FAIL: ${summary.error}`);
    return 1;
  }
  if (!summary.selfTest?.ok || summary.status !== 'patched') {
    for (const check of summary.selfTest?.checks || []) {
      if (check.status === 'fail' || check.status === 'warn') console.error(`FAIL ${check.id}: ${check.detail}`);
    }
    console.error('FAIL: the patch is not active/current. Close Antigravity and run install.ps1 --reapply.');
    return 1;
  }
  for (const [name, ok, detail] of summary.results) {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` (${detail})`}`);
  }
  if (!summary.ok) {
    const failed = summary.total - summary.passed;
    console.error(
      `FAIL: ${failed} of ${summary.total} sidebar entries are not covered by the installed patch/plugin` +
        (summary.missingFlags.length ? ` (missing flags: ${summary.missingFlags.join(', ')})` : '') +
        '. Run install.ps1 --reapply (and install.ps1 --plugin if Agy Kit is missing).',
    );
    return 1;
  }
  console.log('PASS: New Conversation, Automations, Plugins and Agy Kit are covered by the installed patch and plugin.');
  return 0;
}

function devToolsPortFile() {
  const fromEnv = process.env.ANTIGRAVITY_DEVTOOLS_PORT;
  if (fromEnv) return { port: Number(fromEnv), source: 'ANTIGRAVITY_DEVTOOLS_PORT' };
  const candidates =
    process.platform === 'win32'
      ? [path.join(process.env.APPDATA || '', 'Antigravity', 'DevToolsActivePort')]
      : process.platform === 'darwin'
        ? [path.join(os.homedir(), 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort')]
        : [path.join(os.homedir(), '.config', 'Antigravity', 'DevToolsActivePort'), path.join(os.homedir(), '.config', 'antigravity', 'DevToolsActivePort')];
  for (const file of candidates) {
    try {
      const port = Number(fs.readFileSync(file, 'utf8').split(/\r?\n/)[0].trim());
      if (Number.isInteger(port) && port > 0 && port < 65536) return { port, source: file };
    } catch {
      /* try next candidate */
    }
  }
  return null;
}

function isLoopback(value) {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
}

async function evaluate(wsUrl, expression) {
  const socket = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out connecting to the Antigravity DevTools target.')), 8000);
    socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Could not open the Antigravity DevTools WebSocket.')); }, { once: true });
  });
  try {
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out reading the Antigravity sidebar.')), 8000);
      socket.addEventListener('message', (event) => {
        const message = JSON.parse(String(event.data));
        if (message.id !== 1) return;
        clearTimeout(timer);
        if (message.error) reject(new Error(message.error.message || 'DevTools evaluation failed.'));
        else if (message.result?.exceptionDetails) reject(new Error(message.result.exceptionDetails.text || 'Sidebar check threw an exception.'));
        else resolve(message.result?.result?.value);
      });
      socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
    });
    return result;
  } finally {
    socket.close();
  }
}

async function main() {
  let options;
  try {
    options = parseVerifyArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`FAIL: ${error.message}`);
    process.exit(1);
  }
  if (options.help) {
    console.log(USAGE);
    return;
  }
  if (options.static) {
    process.exit(runStaticCheck(options));
  }
  const portInfo = devToolsPortFile();
  if (!portInfo) {
    console.error(
      'FAIL: Antigravity DevTools port was not found. Start Antigravity through the Agy Kit launcher first, or run with --static to verify the installed patch read-only.',
    );
    process.exit(1);
  }
  let targets;
  try {
    const response = await fetch(`http://127.0.0.1:${portInfo.port}/json/list`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    targets = await response.json();
  } catch (error) {
    console.error(`FAIL: Cannot read Antigravity DevTools targets on port ${portInfo.port} (${error.message}).`);
    process.exit(1);
  }
  const pages = (Array.isArray(targets) ? targets : []).filter((target) => target?.type === 'page' && isLoopback(target?.url));
  const page = pages.find((target) => /Antigravity/i.test(String(target.title || ''))) || pages[0];
  if (!page) {
    console.error('FAIL: No loopback Antigravity Hub page target was found.');
    process.exit(1);
  }
  const checks = JSON.stringify(CHECKS);
  const expression = `(() => {
    const checks = ${checks};
    const nav = document.querySelector('[data-testid="sidebar-navigation-items"]');
    return {
      url: location.href,
      checks: checks.map(([name, selector]) => {
        const element = document.querySelector(selector);
        if (!element) return { name, present: false, visible: false };
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
          name,
          present: true,
          visible: rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0',
        };
      }),
      navPresent: Boolean(nav),
    };
  })()`;
  let result;
  try {
    result = await evaluate(page.webSocketDebuggerUrl, expression);
  } catch (error) {
    console.error(`FAIL: ${error.message}`);
    process.exit(1);
  }
  console.log(`Antigravity sidebar check (read-only): ${String(result?.url || page.url).slice(0, 120)}`);
  let failed = 0;
  for (const check of result?.checks || []) {
    const ok = Boolean(check.present && check.visible);
    if (!ok) failed += 1;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${check.name}${check.present ? (check.visible ? '' : ' (present but hidden)') : ' (missing)'}`);
  }
  if (
    !result?.navPresent ||
    failed > 0 ||
    !Array.isArray(result?.checks) ||
    result.checks.length !== CHECKS.length
  ) {
    console.error(`FAIL: ${failed || CHECKS.length} of ${CHECKS.length} sidebar entries are not visible.`);
    process.exit(1);
  }
  console.log('PASS: New Conversation, Automations, Plugins and Agy Kit are visible in the sidebar.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`FAIL: ${error.message}`);
    process.exit(1);
  });
}
