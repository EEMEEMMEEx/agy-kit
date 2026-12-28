import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { launchBrowserOrSkip } from './browser-helper.mjs';
import { injectAxe, runAxeAudit, resetA11yReport } from './a11y-helper.mjs';
import thLocale from '../../src/features/plugin/lib/locales/th.mjs';
import deLocale from '../../src/features/plugin/lib/locales/de.mjs';

const PANELS_JS = fs.readFileSync(path.resolve('src/features/plugin/lib/native-panels.js'), 'utf8');
const DASHBOARD_JS = fs.readFileSync(path.resolve('src/features/plugin/lib/dashboard.mjs'), 'utf8').replaceAll('export function', 'function');
const HELPERS_JS = fs.readFileSync(path.resolve('src/features/plugin/lib/account-helpers.mjs'), 'utf8').replaceAll('export function', 'function');
const SETTINGS_SRC = fs.readFileSync(path.resolve('tests/e2e/settings.playwright.test.mjs'), 'utf8');
const PKG_VERSION = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8')).version;

function buildHostHtml() {
  const start = SETTINGS_SRC.indexOf('const HOST_HTML = `');
  const end = SETTINGS_SRC.indexOf('\n</html>`;', start);
  if (start === -1 || end === -1) throw new Error('Could not locate HOST_HTML template in settings.playwright.test.mjs');
  let html = SETTINGS_SRC.slice(start + 'const HOST_HTML = `'.length, end + '\n</html>'.length);
  html = html
    .replace('${DASHBOARD_JS}', () => DASHBOARD_JS)
    .replace('${HELPERS_JS}', () => HELPERS_JS)
    .replace('${PANELS_JS}', () => PANELS_JS)
    .replace("version: '2.7.0',", `version: ${JSON.stringify(PKG_VERSION)},`)
    .replace("t: (v) => v,", "t: (v) => (window.__localeDict && window.__localeDict[v]) || v,")
    .replace("dashboard: () => ({}),", "dashboard: () => (scenario.dashboard || {}),")
    .replace("consumeRequestedTab: () => 'settings',", "consumeRequestedTab: () => (scenario.initialTab || 'overview'),")
    .replace(
      "state: () => ({ contextWindow: { maxTokens: 512000 } }),",
      "state: () => ({ contextWindow: { maxTokens: 512000 }, ...(scenario.state || {}) }), account: () => (scenario.account || null), capabilities: () => (scenario.capabilities || { models: [] }),",
    );
  return html;
}

function makeFixtureScenario() {
  const now = Date.now();
  const hour = 3600 * 1000;
  const iso = (offsetMs) => new Date(now - offsetMs).toISOString();
  const requests = [
    {
      id: 'r1',
      timestamp: iso(hour * 2),
      timestampMs: now - hour * 2,
      model: 'deepseek-v4.1-flash-1217-reasoning',
      provider: 'opencode-go',
      status: 'success',
      inputTokens: 120000,
      cacheReadTokens: 80000,
      outputTokens: 15000,
      thinkingTokens: 3000,
      costUsd: 0.142,
      durationMs: 2400,
      streamingMs: 1800,
      ttftMs: 420,
      conversationId: 'c-1',
      projectName: 'agy-kit',
      projectPath: 'D:\\APP\\agy-kit',
    },
    {
      id: 'r2',
      timestamp: iso(hour * 1.5),
      timestampMs: now - hour * 1.5,
      model: 'gemini-3.5-flash',
      provider: 'google',
      status: 'success',
      inputTokens: 50000,
      cacheReadTokens: 20000,
      outputTokens: 8000,
      thinkingTokens: 0,
      costUsd: null,
      durationMs: 900,
      streamingMs: 650,
      ttftMs: 220,
      conversationId: 'c-2',
      projectName: 'sandbox',
      projectPath: 'D:\\APP\\sandbox',
    },
    {
      id: 'r3',
      timestamp: iso(hour * 0.8),
      timestampMs: now - hour * 0.8,
      model: 'deepseek-v4.1-flash-1217-reasoning',
      provider: 'opencode-go',
      status: 'error',
      errorMessage: 'HTTP 429 RESOURCE_EXHAUSTED: quota temporarily exceeded for endpoint https://example.invalid/v1/chat/completions',
      inputTokens: 1000,
      cacheReadTokens: 0,
      outputTokens: 0,
      thinkingTokens: 0,
      costUsd: null,
      durationMs: 310,
      conversationId: 'c-1',
      projectName: 'agy-kit',
      projectPath: 'D:\\APP\\agy-kit',
    },
    {
      id: 'r4',
      timestamp: iso(hour * 0.78),
      timestampMs: now - hour * 0.78,
      model: 'deepseek-v4.1-flash-1217-reasoning',
      provider: 'opencode-go',
      status: 'error',
      errorMessage: 'HTTP 429 RESOURCE_EXHAUSTED: quota temporarily exceeded for endpoint https://example.invalid/v1/chat/completions',
      inputTokens: 1000,
      cacheReadTokens: 0,
      outputTokens: 0,
      thinkingTokens: 0,
      costUsd: null,
      durationMs: 290,
      conversationId: 'c-1',
      projectName: 'agy-kit',
      projectPath: 'D:\\APP\\agy-kit',
    },
  ];
  const resetSoon = new Date(now + 4 * hour).toISOString();
  const resetWeek = new Date(now + 96 * hour).toISOString();
  return {
    initialTab: 'overview',
    dashboard: {
      requests,
      updatedAt: now,
      catalog: [],
    },
    account: {
      email: 'dev@example.com',
      tier: 'Google AI Pro',
      planName: 'Google AI Pro',
      models: [
        { label: 'Gemini 3.5 Flash', remainingFraction: 0.72, resetTime: resetSoon, quotaGroup: 'gemini' },
        { label: 'Claude / GPT', remainingFraction: 0.51, resetTime: resetWeek, quotaGroup: 'third-party' },
      ],
    },
    capabilities: {
      models: [
        { modelId: 'deepseek-v4.1-flash-1217-reasoning', label: 'DeepSeek V4.1 Flash' },
        { modelId: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash' },
      ],
    },
  };
}

function startFixtureServer(html) {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
    res.end(html);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}/`,
        close: () => {
          server.closeAllConnections?.();
          server.close();
        },
      });
    });
  });
}

test('Playwright: Agy Kit dashboard panels cover Overview, Requests, Errors, Quota, and Pricing across dark, light, narrow 480px, and a11y', async (t) => {
  const browser = await launchBrowserOrSkip(t);
  if (!browser) return;

  resetA11yReport();
  const fixture = await startFixtureServer(buildHostHtml());
  const scenario = makeFixtureScenario();
  const expectedTotalTokens = scenario.dashboard.requests.reduce(
    (sum, r) => sum + (r.inputTokens || 0) + (r.cacheReadTokens || 0) + (r.outputTokens || 0),
    0,
  );

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const page = await context.newPage();
    const pageErrors = [];
    const consoleErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto(fixture.url, { waitUntil: 'domcontentloaded' });
    await page.evaluate((sc) => window.__mountHarness({}, sc), scenario);
    await page.waitForSelector('.pt-tabs');

    // 1. Overview (dark): verify distribution width fix, token/project parity, zero emoji
    const overviewChecks = await page.evaluate((expectedTok) => {
      const distTotal = document.querySelector('[data-testid="agy-distribution-tokens-total"]')?.getAttribute('data-pt-tip');
      const projectMatches = document.body.textContent || '';
      const headerHasEmoji = /\p{Extended_Pictographic}/u.test(document.querySelector('.pt-head')?.textContent || '');
      return {
        distTotal,
        expectedTok: String(expectedTok),
        hasLongModel: projectMatches.includes('deepseek-v4.1-flash-1217-reasoning'),
        hasProject: projectMatches.includes('agy-kit'),
        headerHasEmoji,
        overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      };
    }, expectedTotalTokens);
    assert.equal(overviewChecks.headerHasEmoji, false, 'Dashboard header must not contain emoji');
    assert.equal(overviewChecks.overflowX, false, 'Overview should not overflow at 1280px');
    assert.equal(overviewChecks.hasProject, true, 'Project usage should render fixture project name');
    if (overviewChecks.distTotal !== null) {
      assert.equal(overviewChecks.distTotal, overviewChecks.expectedTok, 'Distribution token total must match raw request sum');
    }

    // 2. Cycle through Requests, Errors, Quota, Pricing tabs
    const tabs = [
      ['requests', 1],
      ['errors', 2],
      ['quota', 3],
      ['pricing', 4],
    ];
    for (const [tabKey, idx] of tabs) {
      await page.evaluate((i) => {
        const btns = Array.from(document.querySelectorAll('.pt-tabs .pt-tab'));
        const target = btns[i];
        if (!target) throw new Error(`Tab button not found at index ${i}`);
        target.click();
      }, idx);
      await page.waitForTimeout(80);
      const tabState = await page.evaluate(() => ({
        textLen: (document.body.textContent || '').trim().length,
        overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        hasEmoji: /\p{Extended_Pictographic}/u.test(document.querySelector('.pt-page')?.textContent || ''),
      }));
      assert.ok(tabState.textLen > 20, `${tabKey} tab should render meaningful content`);
      assert.equal(tabState.overflowX, false, `${tabKey} tab should not overflow at 1280px`);
      assert.equal(tabState.hasEmoji, false, `${tabKey} tab should not contain emoji`);
    }

    // 3. Light mode + narrow 480px viewport overflow check across Overview & Quota
    await page.setViewportSize({ width: 480, height: 800 });
    await page.evaluate(() => {
      document.documentElement.classList.remove('dark');
      const btns = Array.from(document.querySelectorAll('.pt-tabs .pt-tab'));
      btns[0]?.click();
    });
    await page.waitForTimeout(80);
    const narrowOverview = await page.evaluate(() => ({
      isDark: document.documentElement.classList.contains('dark'),
      overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }));
    assert.equal(narrowOverview.isDark, false);
    assert.equal(narrowOverview.overflowX, false, 'Overview should not overflow at 480px in light mode');

    // 4. Real Thai (th) and German (de) locale packs at narrow 480px viewport (catches long-label overflow)
    for (const [localeCode, dict] of [
      ['th', thLocale],
      ['de', deLocale],
    ]) {
      await page.evaluate(
        ([code, pack, sc]) => {
          window.__localeDict = pack;
          document.documentElement.lang = code;
          window.__mountHarness({ language: code }, sc);
        },
        [localeCode, dict, scenario],
      );
      await page.waitForSelector('.pt-tabs');
      for (let i = 0; i < 5; i++) {
        await page.evaluate((idx) => {
          document.querySelectorAll('.pt-tabs .pt-tab')[idx]?.click();
        }, i);
        await page.waitForTimeout(60);
        const res = await page.evaluate(() => ({
          overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
          tabCount: document.querySelectorAll('.pt-tabs .pt-tab').length,
        }));
        assert.ok(res.tabCount >= 5, `${localeCode} tab strip should render all tabs`);
        assert.equal(res.overflowX, false, `${localeCode} tab index ${i} should not overflow at 480px`);
      }
    }

    // 5. Axe accessibility check on light Overview
    await page.evaluate((sc) => {
      window.__localeDict = null;
      document.documentElement.lang = 'en';
      document.documentElement.classList.remove('dark');
      window.__mountHarness({ language: 'en' }, sc);
    }, scenario);
    await page.waitForSelector('.pt-tabs');
    await injectAxe(page);
    await runAxeAudit(page, 'dashboard-overview-light-480');

    assert.deepEqual(pageErrors, [], `Expected zero page errors, got: ${pageErrors.join('; ')}`);
    assert.deepEqual(consoleErrors, [], `Expected zero console errors, got: ${consoleErrors.join('; ')}`);
  } finally {
    await browser.close();
    await fixture.close();
  }
});
