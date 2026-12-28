import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { launchBrowserOrSkip } from './browser-helper.mjs';
import { renderDesignTokensCss } from '../../src/shared/src/design-tokens.mjs';

const SHARED_TOKENS_CSS = `${renderDesignTokensCss()}\n`;

const DASHBOARD_DIR = path.resolve('src/features/gateway/dashboard');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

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
          env: { OPENROUTER_API_KEY: 'sk-•••' },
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
        res.end(JSON.stringify([]));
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

test('Playwright: Gateway Dashboard renders Obsidian-Gold-Cyan Dark/Light themes, TH i18n, logo, and responsive layout', async (t) => {
  const browser = await launchBrowserOrSkip(t);
  if (!browser) return;

  const fixture = await startDashboardFixtureServer();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(`${fixture.baseUrl}/`, { waitUntil: 'domcontentloaded' });

    // 1. Logo SVG loaded cleanly
    const logoOk = await page.evaluate(() => {
      const img = document.querySelector('img[src="/agy-kit-logo.svg"]');
      return Boolean(img && img.complete && img.naturalWidth > 0);
    });
    assert.equal(logoOk, true, 'agy-kit SVG logo should load with non-zero dimensions');

    // 2. Dark theme default (Apple grouped #000000) -> toggle to Light (#f2f2f7)
    const darkBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    assert.equal(darkBg, 'rgb(0, 0, 0)');
    const darkAccent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
    assert.equal(darkAccent, '#0a84ff');

    await page.click('#agyKitThemeToggle');
    const lightTheme = await page.evaluate(() => ({
      attr: document.documentElement.getAttribute('data-theme'),
      bg: getComputedStyle(document.body).backgroundColor,
      accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
    }));
    assert.equal(lightTheme.attr, 'light');
    assert.equal(lightTheme.bg, 'rgb(242, 242, 247)');
    assert.equal(lightTheme.accent, '#007aff');

    // 3. Multi-locale i18n (TH, DE, ZH-CN) via #agyKitLangSelect across tabs & restoration
    await page.selectOption('#agyKitLangSelect', 'th');
    const thState = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      title: document.getElementById('pageTitle')?.textContent?.trim(),
      search: document.getElementById('globalSearch')?.getAttribute('placeholder'),
      modelsNav: document.querySelector('.nav-item[data-tab="models"] span')?.textContent?.trim(),
      dashCard: document.querySelector('#sec-dashboard .s-label')?.textContent?.trim(),
      refreshBtn: document.querySelector('.topbar-actions .btn span')?.textContent?.trim(),
    }));
    assert.equal(thState.lang, 'th');
    assert.equal(thState.title, 'แดชบอร์ด');
    assert.equal(thState.search, 'ค้นหา (/)...');
    assert.equal(thState.modelsNav, 'โมเดล');
    assert.equal(thState.dashCard, 'คำขอ');
    assert.equal(thState.refreshBtn, 'รีเฟรช');

    // Verify Requests table headers in Thai
    await page.click('.nav-item[data-tab="requests"]');
    await page.waitForSelector('#requestsContent thead th');
    const reqTh = await page.evaluate(() => ({
      title: document.getElementById('pageTitle')?.textContent?.trim(),
      subtitle: document.getElementById('pageSubtitle')?.textContent?.trim(),
      headers: Array.from(document.querySelectorAll('#requestsContent thead th')).map((th) => th.textContent?.trim()),
      clearBtn: document.querySelector('#sec-requests .btn-danger span')?.textContent?.trim(),
    }));
    assert.equal(reqTh.title, 'คำขอ');
    assert.equal(reqTh.subtitle, 'รายการคำขอล่าสุด');
    assert.deepEqual(reqTh.headers.slice(0, 5), ['เวลา', 'ประเภท', 'โมเดล', 'โทเค็น', 'เนื้อหา']);
    assert.equal(reqTh.clearBtn, 'ล้าง');

    // Verify Config provider forms & buttons in Thai
    await page.click('.nav-item[data-tab="config"]');
    await page.waitForSelector('#provider-key-openrouter');
    const cfgTh = await page.evaluate(() => ({
      title: document.getElementById('pageTitle')?.textContent?.trim(),
      credsHeading: document.querySelector('#sec-config [data-i18n="cfg.providerCredsTitle"]')?.textContent?.trim(),
      keyPlaceholder: document.getElementById('provider-key-openrouter')?.getAttribute('placeholder'),
      saveBtn: document.querySelector('#sec-config [data-i18n="common.saveChanges"]')?.textContent?.trim(),
    }));
    assert.equal(cfgTh.title, 'ตั้งค่า');
    assert.equal(cfgTh.credsHeading, 'ข้อมูลรับรองและ Endpoint ของผู้ให้บริการ');
    assert.equal(cfgTh.keyPlaceholder, 'ตั้งค่าแล้ว — เว้นว่างเพื่อใช้ค่าเดิม');
    assert.equal(cfgTh.saveBtn, 'บันทึกการเปลี่ยนแปลง');

    // Verify German (DE) and Simplified Chinese (ZH-CN) packs load without overflow, then restore EN
    await page.click('.nav-item[data-tab="dashboard"]');
    await page.selectOption('#agyKitLangSelect', 'de');
    assert.equal(await page.evaluate(() => document.getElementById('pageTitle')?.textContent?.trim()), 'Übersicht');
    await page.selectOption('#agyKitLangSelect', 'zh-CN');
    assert.equal(await page.evaluate(() => document.getElementById('pageTitle')?.textContent?.trim()), '概览');
    await page.selectOption('#agyKitLangSelect', 'en');
    assert.equal(await page.evaluate(() => document.getElementById('pageTitle')?.textContent?.trim()), 'Dashboard');

    // 4. Responsive layout check: desktop sidebar 200px -> tablet/mobile 60px without horizontal overflow
    const desktopWidth = await page.evaluate(() => document.querySelector('.sidebar')?.getBoundingClientRect().width);
    assert.equal(desktopWidth, 200);

    await page.setViewportSize({ width: 768, height: 800 });
    await page.waitForFunction(() => Math.round(document.querySelector('.sidebar')?.getBoundingClientRect().width || 0) === 60);
    const mobileMetrics = await page.evaluate(() => ({
      sidebarWidth: Math.round(document.querySelector('.sidebar')?.getBoundingClientRect().width || 0),
      overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }));
    assert.equal(mobileMetrics.sidebarWidth, 60);
    assert.equal(mobileMetrics.overflowX, false);

    // 4b. Narrow viewport (480px) + light select scheme + high-contrast / reduced-transparency checks
    await page.setViewportSize({ width: 480, height: 800 });
    await page.emulateMedia({ contrast: 'more', reducedTransparency: 'reduce' });
    const isLight = await page.evaluate(() => document.documentElement.getAttribute('data-theme') === 'light');
    if (!isLight) await page.click('#agyKitThemeToggle');
    const narrowLight = await page.evaluate(() => {
      const sel = document.querySelector('select');
      const selStyle = sel ? getComputedStyle(sel) : null;
      const topbarStyle = getComputedStyle(document.querySelector('.topbar'));
      return {
        theme: document.documentElement.getAttribute('data-theme'),
        overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        selectScheme: selStyle?.colorScheme || '',
        topbarBackdrop: topbarStyle.backdropFilter || '',
      };
    });
    assert.equal(narrowLight.theme, 'light');
    assert.equal(narrowLight.overflowX, false, 'Gateway dashboard should not overflow horizontally at 480px');
    if (narrowLight.selectScheme) assert.equal(narrowLight.selectScheme, 'light');
    assert.equal(narrowLight.topbarBackdrop, 'none', 'Topbar blur should be disabled under reduced transparency');
    await page.emulateMedia({ contrast: 'no-preference', reducedTransparency: 'no-preference' });

    // 5. Login page renders new logo and supports TH i18n
    await page.goto(`${fixture.baseUrl}/login.html`, { waitUntil: 'domcontentloaded' });
    await page.click('#langBtn');
    const loginTh = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      submit: document.querySelector('#submitBtn span')?.textContent?.trim(),
      logoSrc: document.querySelector('.mark img')?.getAttribute('src'),
    }));
    assert.equal(loginTh.lang, 'th');
    assert.equal(loginTh.submit, 'เข้าสู่ระบบ');
    assert.equal(loginTh.logoSrc, '/agy-kit-logo.svg');

    assert.deepEqual(pageErrors, [], `Expected zero page errors, got: ${pageErrors.join('; ')}`);
  } finally {
    await browser.close();
    await fixture.close();
  }
});
