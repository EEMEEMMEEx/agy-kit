#!/usr/bin/env node
// Read-only check for the three persistent Antigravity sidebar entries.
// Requires a running Antigravity Hub launched with a DevTools port (Agy Kit launcher).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CHECKS = [
  ['New Conversation', '[data-testid="new-conversation-button"]'],
  ['Automations', '[data-testid="automations-button"]'],
  ['Plugins', '[data-testid="plugins-button"]'],
];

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
  const portInfo = devToolsPortFile();
  if (!portInfo) {
    console.error('FAIL: Antigravity DevTools port was not found. Start Antigravity through the Agy Kit launcher first.');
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
  console.log('PASS: New Conversation, Automations and Plugins are visible in the sidebar.');
}

main().catch((error) => {
  console.error(`FAIL: ${error.message}`);
  process.exit(1);
});
