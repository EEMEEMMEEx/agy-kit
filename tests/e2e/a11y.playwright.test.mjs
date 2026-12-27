import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { startSidecarWebUi } from '../../src/features/plugin/lib/sidecar-ui.mjs';
import { renderDesignTokensCss } from '../../src/shared/src/design-tokens.mjs';
import { launchBrowserOrSkip } from './browser-helper.mjs';

const SHARED_TOKENS_CSS = `${renderDesignTokensCss()}\n`;
import {
  auditFocusOrder,
  assertNoViolations,
  injectAxe,
  resetA11yReport,
  runAxeAudit,
  settleAnimations,
  writeA11yReport,
} from './a11y-helper.mjs';

const DASHBOARD_DIR = path.resolve('src/features/gateway/dashboard');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const DASHBOARD_TABS = [
  'dashboard',
  'requests',
  'config',
  'models',
  'browse',
  'cost',
  'log',
  'history',
  'sessions',
  'model-options',
];

// Two session files so the Sessions tab renders rows and the compare dialog can be opened.
const FIXTURE_SESSIONS = [
  { file: 'sess-a.jsonl', requestCount: 2, models: ['gemini-3.5-flash'], duration: '1.2s', started_at: '2026-12-07T10:00:00.000Z' },
  { file: 'sess-b.jsonl', requestCount: 3, models: ['claude-sonnet-4-6-thinking'], duration: '2.4s', started_at: '2026-12-07T11:00:00.000Z' },
];
const FIXTURE_SESSION_REQUESTS = [
  { timestamp: '2026-12-07T10:00:00.000Z', model: 'gemini-3.5-flash', prompt_tokens: 10, output_tokens: 20, cost: 0.001 },
  { timestamp: '2026-12-07T10:05:00.000Z', model: 'claude-sonnet-4-6-thinking', prompt_tokens: 12, output_tokens: 30, cost: 0.002 },
];

const DIALOG_TIMEOUT = 5000;

// One report for the whole file: the accumulator is reset once here and every audit appends
// to it, so writeA11yReport() in each test's finally block always emits every surface so far.
resetA11yReport();

function startDashboardFixtureServer() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname.startsWith('/api/')) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      if (url.pathname === '/api/providers') {
        res.end(JSON.stringify({
          providers: [
            { id: 'openrouter', name: 'OpenRouter', envKey: 'OPENROUTER_API_KEY', baseUrlEnv: 'OPENROUTER_BASE_URL', baseUrl: 'https://openrouter.ai/api/v1' },
            { id: 'ollama', name: 'Ollama', envKey: '', baseUrlEnv: 'OLLAMA_BASE_URL', baseUrl: 'http://localhost:11434/v1' },
          ],
          priority: ['openrouter', 'ollama'],
        }));
      } else if (url.pathname === '/api/status') {
        res.end(JSON.stringify({
          configured: true,
          provider: 'openrouter',
          baseUrl: 'https://openrouter.ai/api/v1',
          proxyPort: 51000,
          apiPort: 51001,
          logLevel: 'info',
          stats: { totalRequests: 1, totalTokens: 30, prompt_tokens: 10, output_tokens: 20, totalToolCalls: 0, errors: 0 },
          env: { OPENROUTER_API_KEY: 'sk-โ€ขโ€ขโ€ข' },
          providers: [{ id: 'openrouter', hasKey: true }, { id: 'ollama', hasKey: false, enabled: true }],
          providerPriority: ['openrouter', 'ollama'],
        }));
      } else if (url.pathname === '/api/requests/by-date') {
        res.end(JSON.stringify([
          { id: 'req-1', timestamp: '2026-12-07T10:00:00.000Z', type: 'text', direction: 'incoming', provider: 'openrouter', model: 'gemini-3.5-flash', prompt_tokens: 10, output_tokens: 20, cost: 0.001, duration_ms: 120, content: 'hello' },
        ]));
      } else if (url.pathname === '/api/models') {
        res.end(JSON.stringify({ models: {}, defaults: {}, _provider_models: {} }));
      } else if (url.pathname === '/api/cost') {
        res.end(JSON.stringify({ total: { requests: 1, prompt_tokens: 10, output_tokens: 20, total_cost: 0.001 }, byProvider: [{ key: 'openrouter', requests: 1, prompt_tokens: 10, output_tokens: 20, total_cost: 0.001 }], byModel: [], byDay: [] }));
      } else if (url.pathname === '/api/pricing') {
        res.end(JSON.stringify({ '$meta': { autoFree: true }, openrouter: { default: { input: 1, output: 2 } } }));
      } else if (url.pathname === '/api/reasoning-effort') {
        res.end(JSON.stringify({ autoDetected: [], config: { models: {} } }));
      } else if (url.pathname === '/api/sessions') {
        const date = url.searchParams.get('date');
        res.end(JSON.stringify(date ? FIXTURE_SESSIONS : [{ date: '2026-12-07' }]));
      } else if (url.pathname === '/api/sessions/requests') {
        res.end(JSON.stringify(FIXTURE_SESSION_REQUESTS));
      } else if (url.pathname === '/api/provider-models') {
        res.end(JSON.stringify({ models: ['gpt-4o', 'gpt-4o-mini'] }));
      } else if (url.pathname === '/api/search') {
        res.end(JSON.stringify({
          requests: { rows: [{ model: 'gemini-3.5-flash', provider: 'openrouter', content: 'hello' }], total: 1 },
          sessions: { rows: [{ id: 'sess-a', started_at: '2026-12-07T10:00:00.000Z' }], total: 1 },
          logs: { rows: [{ level: 'info', msg: 'gateway ready' }], total: 1 },
        }));
      } else {
        res.end(JSON.stringify({ ok: true, status: 'running', requests: [], history: [], sessions: [] }));
      }
      return;
    }
    if (url.pathname === '/tokens.css') {
      res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
      res.end(SHARED_TOKENS_CSS);
      return;
    }
    const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
    const filePath = path.join(DASHBOARD_DIR, rel);
    if (!filePath.startsWith(DASHBOARD_DIR) || !fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function activateDashboardTab(page, tab) {
  await page.click(`.nav-item[data-tab="${tab}"]`);
  await page.waitForFunction(
    (name) => Boolean(document.getElementById(`sec-${name}`)?.classList.contains('active')),
    tab,
    { timeout: 5000 },
  );
  await page.waitForTimeout(120);
}

async function setDashboardTheme(page, theme) {
  const current = await page.evaluate(
    () => document.documentElement.getAttribute('data-theme') || 'dark',
  );
  if (current !== theme) await page.click('#agyKitThemeToggle');
  await page.waitForFunction(
    (expected) => (document.documentElement.getAttribute('data-theme') || 'dark') === expected,
    theme,
    { timeout: 5000 },
  );
  // Wait for the theme transition to finish here rather than trusting the app to suppress it.
  await settleAnimations(page);
}

test('Gateway Dashboard: no WCAG 2.1 A/AA violations and logical focus order in dark and light themes', async (t) => {
  const browser = await launchBrowserOrSkip(t);
  if (!browser) return;

  const fixture = await startDashboardFixtureServer();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'dark', reducedMotion: 'reduce' });
    const page = await context.newPage();
    await page.goto(`${fixture.baseUrl}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#sec-dashboard.active');
    await page.waitForSelector('.nav-item[data-tab="dashboard"]');
    await injectAxe(page);

    const darkResults = await runAxeAudit(page, { contextName: 'gateway dashboard (dark)' });
    assertNoViolations(darkResults, 'gateway dashboard (dark)');

    await page.click('#agyKitThemeToggle');
    const themeAttr = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    assert.equal(themeAttr, 'light', 'Clicking #agyKitThemeToggle must apply the light theme before the light audit runs');
    const lightResults = await runAxeAudit(page, { contextName: 'gateway dashboard (light)' });
    assertNoViolations(lightResults, 'gateway dashboard (light)');

    for (const theme of ['dark', 'light']) {
      await setDashboardTheme(page, theme);
      for (const tab of DASHBOARD_TABS) {
        await activateDashboardTab(page, tab);
        const contextName = `gateway dashboard ${tab} tab (${theme})`;
        const violations = await runAxeAudit(page, { contextName });
        assertNoViolations(violations, contextName);
      }
    }

    await activateDashboardTab(page, 'dashboard');
    const focus = await auditFocusOrder(page, { maxTabs: 90 });
    const reachedNavTabs = focus.details.filter((entry) => entry.dataTab).map((entry) => entry.dataTab);
    for (const tab of DASHBOARD_TABS) {
      assert.ok(
        reachedNavTabs.includes(tab),
        `Sidebar nav item "${tab}" is not reachable with Tab; focus order was: ${focus.sequence.join(' -> ')}`,
      );
    }
    assert.deepEqual(
      focus.duplicates,
      [],
      `Focus order returns to an element before the tab cycle wraps: ${focus.duplicates.join(', ')}`,
    );
    assert.equal(
      focus.trapped,
      false,
      `Keyboard focus is trapped on ${focus.trappedOn}; Tab never leaves that element`,
    );
    assert.deepEqual(
      focus.missingFocusRing,
      [],
      `Focused elements give no visible focus ring: ${focus.missingFocusRing.join(', ')}`,
    );

    await page.locator('.nav-item[data-tab="requests"]').focus();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(150);
    const requestsActive = await page.evaluate(
      () => Boolean(document.getElementById('sec-requests')?.classList.contains('active')),
    );
    assert.equal(
      requestsActive,
      true,
      'Pressing Enter on the focused Requests nav item must activate #sec-requests',
    );
  } finally {
    await browser.close();
    await fixture.close();
    writeA11yReport();
  }
});

test('Gateway Login: no WCAG 2.1 A/AA violations and logical focus order in dark and light themes', async (t) => {
  const browser = await launchBrowserOrSkip(t);
  if (!browser) return;

  const fixture = await startDashboardFixtureServer();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'dark', reducedMotion: 'reduce' });
    const page = await context.newPage();
    await page.goto(`${fixture.baseUrl}/login.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#submitBtn');
    await injectAxe(page);

    const darkResults = await runAxeAudit(page, { contextName: 'gateway login (dark)' });
    assertNoViolations(darkResults, 'gateway login (dark)');

    await page.click('#themeBtn');
    const themeAttr = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    assert.equal(themeAttr, 'light', 'Clicking #themeBtn must apply the light theme before the light audit runs');
    const lightResults = await runAxeAudit(page, { contextName: 'gateway login (light)' });
    assertNoViolations(lightResults, 'gateway login (light)');

    const focus = await auditFocusOrder(page, { maxTabs: 25 });
    const indexOf = (id) => focus.details.findIndex((entry) => entry.id === id);
    const langIndex = indexOf('langBtn');
    const themeIndex = indexOf('themeBtn');
    const userIndex = indexOf('username');
    const passIndex = indexOf('password');
    const submitIndex = indexOf('submitBtn');

    for (const [id, index] of [
      ['langBtn', langIndex],
      ['themeBtn', themeIndex],
      ['username', userIndex],
      ['password', passIndex],
      ['submitBtn', submitIndex],
    ]) {
      assert.notEqual(
        index,
        -1,
        `Login control #${id} is not reachable with Tab; focus order was: ${focus.sequence.join(' -> ')}`,
      );
    }
    assert.ok(langIndex < themeIndex, 'Tab order must reach #langBtn before #themeBtn on the login card');
    assert.ok(themeIndex < userIndex, 'Tab order must reach #themeBtn before the #username field');
    assert.ok(userIndex < passIndex, 'Tab order must reach #username before #password');
    assert.ok(passIndex < submitIndex, 'Tab order must reach #password before #submitBtn');
    assert.equal(focus.trapped, false, `Keyboard focus is trapped on ${focus.trappedOn} on the login page`);
    assert.deepEqual(
      focus.missingFocusRing,
      [],
      `Login controls give no visible focus ring: ${focus.missingFocusRing.join(', ')}`,
    );
  } finally {
    await browser.close();
    await fixture.close();
    writeA11yReport();
  }
});

test('Sidecar Control Center: no WCAG 2.1 A/AA violations and logical focus order in light and dark host color schemes', async (t) => {
  const browser = await launchBrowserOrSkip(t);
  if (!browser) return;

  const port = await getFreePort();
  const token = 'pw-a11y-sidecar-token-321';
  const kitDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-sidecar-a11y-'));
  fs.writeFileSync(
    path.join(kitDataDir, 'kit-accounts.json'),
    JSON.stringify({
      accounts: [
        { id: 'acc-1', label: 'dev@example.com', provider: 'google', status: 'active', quotaUsed: 75, quotaLimit: 100 },
        { id: 'acc-2', label: 'team@example.com', provider: 'google', status: 'active', quotaUsed: 92, quotaLimit: 100 },
      ],
    }),
  );

  const closeServer = await startSidecarWebUi({
    port,
    token,
    version: '1.11.2',
    kitDataDir,
    getStatus: async () => ({ healthy: true, enabled: true, language: 'en', version: '1.11.2' }),
    getKitStatus: async () => ({
      gateway: { online: true, port: 51000, url: 'http://127.0.0.1:51000' },
      proxy: { online: true, port: 50999, url: 'http://127.0.0.1:50999' },
      patchLockActive: false,
    }),
    onControlKitService: async ({ service, action }) => ({ ok: true, output: `${service} ${action} completed` }),
    getKitLogs: async ({ service }) => ({
      ok: true,
      service,
      exists: true,
      lines: [service === 'proxy' ? '[proxy] listening on 127.0.0.1:50999' : '[gateway] server ready on :51000'],
    }),
    testKitModel: async (body) => ({
      ok: true,
      status: 200,
      latencyMs: 38,
      message: `Connected (${body.id || body.modelId || 'ok'})`,
    }),
  });

  try {
    for (const colorScheme of ['light', 'dark']) {
      const context = await browser.newContext({
        colorScheme,
        viewport: { width: 1024, height: 768 },
        reducedMotion: 'reduce',
      });
      try {
        const page = await context.newPage();
        await page.goto(`http://127.0.0.1:${port}/?token=${encodeURIComponent(token)}`, { waitUntil: 'networkidle' });
        await page.waitForSelector('#agy-kit-panel');
        await page.waitForFunction(() => {
          const gw = document.getElementById('kit-gateway-status')?.textContent || '';
          return gw.includes('Online :51000');
        });
        await injectAxe(page);

        const statusContext = `sidecar status tab (${colorScheme} host scheme)`;
        assertNoViolations(await runAxeAudit(page, { contextName: statusContext }), statusContext);

        await page.click('#kit-tab-models');
        await page.waitForSelector('#kit-view-models:not([hidden])');
        await page.waitForTimeout(120);
        const modelsContext = `sidecar models tab (${colorScheme} host scheme)`;
        assertNoViolations(await runAxeAudit(page, { contextName: modelsContext }), modelsContext);

        await page.click('#kit-tab-accounts');
        await page.waitForSelector('#kit-view-accounts:not([hidden])');
        await page.waitForFunction(() =>
          (document.getElementById('kit-accounts-list')?.textContent || '').includes('dev@example.com'),
        );
        const accountsContext = `sidecar accounts tab (${colorScheme} host scheme)`;
        assertNoViolations(await runAxeAudit(page, { contextName: accountsContext }), accountsContext);

        const focus = await auditFocusOrder(page, { containerSelector: '#agy-kit-panel', maxTabs: 60 });
        const reachedIds = focus.details.map((entry) => entry.id);
        for (const tabId of ['kit-tab-status', 'kit-tab-models', 'kit-tab-accounts']) {
          assert.ok(
            reachedIds.includes(tabId),
            `Sidecar tab button #${tabId} is not reachable with Tab in the ${colorScheme} host scheme; focus order was: ${focus.sequence.join(' -> ')}`,
          );
        }
        assert.equal(
          focus.trapped,
          false,
          `Keyboard focus is trapped on ${focus.trappedOn} inside the sidecar panel (${colorScheme} host scheme)`,
        );
        assert.deepEqual(
          focus.missingFocusRing,
          [],
          `Sidecar panel controls give no visible focus ring in the ${colorScheme} host scheme: ${focus.missingFocusRing.join(', ')}`,
        );
      } finally {
        await context.close();
      }
    }
  } finally {
    await closeServer();
    await browser.close();
    fs.rmSync(kitDataDir, { recursive: true, force: true });
    writeA11yReport();
  }
});

// The four role="dialog" surfaces the dashboard exposes. Each one is audited with an
// include selector so a finding is attributed to the dialog itself and not to the page
// behind it, and each close path is exercised with Escape plus focus-return. Problems are
// collected so one run reports every dialog instead of stopping at the first.
test('Gateway Dashboard dialogs: provider picker, model picker, session compare and global search audit clean and close on Escape', async (t) => {
  const browser = await launchBrowserOrSkip(t);
  if (!browser) return;

  const fixture = await startDashboardFixtureServer();
  const findings = [];
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    await page.goto(`${fixture.baseUrl}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#sec-dashboard.active');
    await injectAxe(page);

    const record = (name, theme, problems) => {
      if (problems.length > 0) findings.push(`${name} (${theme} theme): ${problems.join(' | ')}`);
    };

    const auditDialog = async (name, theme, selector) => {
      try {
        const results = await runAxeAudit(page, { contextName: `${name} (${theme} theme)`, include: selector });
        assertNoViolations(results, `${name} (${theme} theme)`);
        return [];
      } catch (err) {
        return [err.message];
      }
    };

    const pressEscapeAndCheck = async (name, theme, selector, openerSelector) => {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);
      const state = await page.evaluate(
        ({ sel, opener }) => (
          {
            stillOpen: Boolean(document.querySelector(sel)),
            focusOnOpener: Boolean(opener) && document.activeElement === document.querySelector(opener),
            activeDescription: `${document.activeElement?.tagName || 'none'}#${document.activeElement?.id || ''}`,
          }
        ),
        { sel: selector, opener: openerSelector },
      );
      const problems = [];
      if (state.stillOpen) {
        problems.push(`Escape does not close it (dialog still mounted, focus on ${state.activeDescription})`);
      }
      if (!state.focusOnOpener) {
        problems.push(`focus is not returned to the opener (${openerSelector}); it stayed on ${state.activeDescription}`);
      }
      record(name, theme, problems);
      await page.evaluate((sel) => document.querySelector(sel)?.remove(), selector);
    };

    for (const theme of ['dark', 'light']) {
      await setDashboardTheme(page, theme);

      // 1. Provider picker, opened from the real Add Provider button on the Config tab.
      await activateDashboardTab(page, 'config');
      await page.waitForSelector('#providerPriorityList > button');
      await page.click('#providerPriorityList > button');
      await page.waitForSelector('.provider-picker[role="dialog"]', { timeout: DIALOG_TIMEOUT });
      record('provider picker dialog', theme, await auditDialog('provider picker dialog', theme, '.provider-picker[role="dialog"]'));
      await pressEscapeAndCheck('provider picker dialog', theme, '.provider-picker[role="dialog"]', '#providerPriorityList > button');

      // 2. Model picker overlay. Its UI opener (.model-name-display inside .model-name-field)
      // is not rendered by the current build, so it is mounted through the app's own
      // createModelNameFieldHtml()/showModelDropdown() with a real opener button focused.
      await activateDashboardTab(page, 'models');
      await page.waitForSelector('.model-card');
      await page.evaluate(() => {
        document.getElementById('diag-model-field-host')?.remove();
        document.getElementById('diag-model-opener')?.remove();
        const host = document.createElement('div');
        host.id = 'diag-model-field-host';
        host.innerHTML = createModelNameFieldHtml('gemini-3.5-flash', 'openrouter', 'gpt-4o', 'diagnostic');
        document.body.appendChild(host);
        const opener = document.createElement('button');
        opener.type = 'button';
        opener.id = 'diag-model-opener';
        opener.textContent = 'Model picker opener';
        document.body.appendChild(opener);
        opener.focus();
        showModelDropdown(
          host.querySelector('.model-name-field'),
          'gemini-3.5-flash',
          'openrouter',
          ['gpt-4o', 'gpt-4o-mini'],
        );
      });
      await page.waitForSelector('._dropdown-overlay[role="dialog"]', { timeout: DIALOG_TIMEOUT });
      record('model picker dialog', theme, await auditDialog('model picker dialog', theme, '._dropdown-overlay[role="dialog"]'));
      await pressEscapeAndCheck('model picker dialog', theme, '._dropdown-overlay[role="dialog"]', '#diag-model-opener');
      await page.evaluate(() => {
        document.getElementById('diag-model-field-host')?.remove();
        document.getElementById('diag-model-opener')?.remove();
      });

      // 3. Session compare panel, opened from two checked session rows.
      await activateDashboardTab(page, 'sessions');
      await page.waitForSelector('#sessionsContent input[type="checkbox"]');
      await page.locator('#sessionsContent input[type="checkbox"]').nth(0).check();
      await page.locator('#sessionsContent input[type="checkbox"]').nth(1).check();
      await page.click('#sessCompareBtn');
      await page.waitForSelector('#comparePanel[role="dialog"]', { timeout: DIALOG_TIMEOUT });
      record('session compare dialog', theme, await auditDialog('session compare dialog', theme, '#comparePanel[role="dialog"]'));
      await pressEscapeAndCheck('session compare dialog', theme, '#comparePanel[role="dialog"]', '#sessCompareBtn');

      // 4. Global search results dialog, opened by submitting the topbar search field.
      await page.fill('#globalSearch', 'hello');
      await page.press('#globalSearch', 'Enter');
      await page.waitForSelector('#globalSearchResults[role="dialog"]', { timeout: DIALOG_TIMEOUT });
      record('global search dialog', theme, await auditDialog('global search dialog', theme, '#globalSearchResults[role="dialog"]'));
      await pressEscapeAndCheck('global search dialog', theme, '#globalSearchResults[role="dialog"]', '#globalSearch');
    }

    assert.equal(
      findings.length,
      0,
      `Dashboard dialog failures:\n${findings.join('\n')}`,
    );
  } finally {
    await browser.close();
    await fixture.close();
    writeA11yReport();
  }
});
