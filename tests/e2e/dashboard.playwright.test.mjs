import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright-core';

const DASHBOARD_DIR = path.resolve('packages/gateway/dashboard');

function findBrowserExecutable() {
  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
          ]
        : ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/microsoft-edge'];
  return candidates.find((p) => fs.existsSync(p)) || undefined;
}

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
        res.end(JSON.stringify({ providers: [], priority: [] }));
      } else if (url.pathname === '/api/models') {
        res.end(JSON.stringify({ models: {}, defaults: {} }));
      } else {
        res.end(JSON.stringify({ ok: true, status: 'running', requests: [], history: [], sessions: [] }));
      }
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
  const executablePath = findBrowserExecutable();
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  } catch (err) {
    t.skip(`No Chromium/Edge binary available for Playwright: ${err.message}`);
    return;
  }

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

    // 2. Dark theme default (Obsidian #07090e) -> toggle to Light (#f6f8fb)
    const darkBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    assert.equal(darkBg, 'rgb(7, 9, 14)');
    const darkAccent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
    assert.equal(darkAccent, '#22d3ee');

    await page.click('#agyKitThemeToggle');
    const lightTheme = await page.evaluate(() => ({
      attr: document.documentElement.getAttribute('data-theme'),
      bg: getComputedStyle(document.body).backgroundColor,
      accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
    }));
    assert.equal(lightTheme.attr, 'light');
    assert.equal(lightTheme.bg, 'rgb(246, 248, 251)');
    assert.equal(lightTheme.accent, '#0891b2');

    // 3. Thai (TH i18n) toggle & restoration
    await page.click('#agyKitLangToggle');
    const thState = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      title: document.getElementById('pageTitle')?.textContent?.trim(),
      search: document.getElementById('globalSearch')?.getAttribute('placeholder'),
      modelsNav: document.querySelector('.nav-item[data-tab="models"] span')?.textContent?.trim(),
    }));
    assert.equal(thState.lang, 'th');
    assert.equal(thState.title, 'แดชบอร์ด');
    assert.equal(thState.search, 'ค้นหา (/)...');
    assert.equal(thState.modelsNav, 'โมเดล');

    await page.click('#agyKitLangToggle');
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
