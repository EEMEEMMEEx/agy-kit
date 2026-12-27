import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { startSidecarWebUi } from '../../src/features/plugin/lib/sidecar-ui.mjs';
import { launchBrowserOrSkip } from './browser-helper.mjs';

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

test('Playwright: Sidecar Panel renders Status, interactive Models CRUD/Test, Accounts quota, and responsive layout', async (t) => {
  const browser = await launchBrowserOrSkip(t);
  if (!browser) return;

  const port = await getFreePort();
  const token = 'pw-sidecar-token-789';
  const kitDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-sidecar-pw-'));
  fs.writeFileSync(
    path.join(kitDataDir, 'kit-accounts.json'),
    JSON.stringify({
      accounts: [
        { id: 'acc-1', label: 'dev@example.com', provider: 'google', status: 'active', quotaUsed: 75, quotaLimit: 100 },
        { id: 'acc-2', label: 'team@example.com', provider: 'google', status: 'active', quotaUsed: 92, quotaLimit: 100 },
      ],
    }),
  );

  const serviceActions = [];
  const closeServer = await startSidecarWebUi({
    port,
    token,
    version: '1.11.0',
    kitDataDir,
    getStatus: async () => ({ healthy: true, enabled: true, language: 'en', version: '1.11.0' }),
    getKitStatus: async () => ({
      gateway: { online: true, port: 51000, url: 'http://127.0.0.1:51000' },
      proxy: { online: true, port: 50999, url: 'http://127.0.0.1:50999' },
      patchLockActive: false,
    }),
    onControlKitService: async ({ service, action }) => {
      serviceActions.push(`${service}:${action}`);
      return { ok: true, output: `${service} ${action} completed` };
    },
    getKitLogs: async ({ service }) => ({
      ok: true,
      service,
      exists: true,
      lines:
        service === 'proxy'
          ? ['[proxy] listening on 127.0.0.1:50999']
          : ['[gateway] server ready on :51000'],
    }),
    testKitModel: async (body) => ({
      ok: true,
      status: 200,
      latencyMs: 38,
      message: `Connected (${body.id || body.modelId || 'ok'})`,
    }),
  });

  try {
    const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(`http://127.0.0.1:${port}/?token=${encodeURIComponent(token)}`, { waitUntil: 'networkidle' });

    // 1. Status tab (default active)
    await page.waitForFunction(() => {
      const gw = document.getElementById('kit-gateway-status')?.textContent || '';
      const px = document.getElementById('kit-proxy-status')?.textContent || '';
      return gw.includes('Online :51000') && px.includes('Online :50999');
    });
    const statusInfo = await page.evaluate(() => ({
      panelPresent: Boolean(document.getElementById('agy-kit-panel')),
      panelText: document.getElementById('agy-kit-panel')?.textContent || '',
      gwText: document.getElementById('kit-gateway-status')?.textContent || '',
      pxText: document.getElementById('kit-proxy-status')?.textContent || '',
      gwHref: document.getElementById('kit-gateway-link')?.getAttribute('href') || '',
      statusSelected: document.getElementById('kit-tab-status')?.getAttribute('aria-selected'),
    }));
    assert.equal(statusInfo.panelPresent, true);
    assert.match(statusInfo.gwText, /Online :51000/);
    assert.match(statusInfo.pxText, /Online :50999/);
    assert.equal(statusInfo.gwHref, 'http://127.0.0.1:51000');
    assert.equal(statusInfo.statusSelected, 'true');
    assert.doesNotMatch(statusInfo.panelText, /\p{Extended_Pictographic}/u);

    // 1b. Service controls (Start/Stop/Restart) & Compact Tail Logs
    await page.waitForFunction(() =>
      (document.getElementById('kit-logs-output')?.textContent || '').includes('[gateway] server ready on :51000'),
    );
    await page.click('#kit-gateway-restart');
    await page.waitForFunction(() =>
      (document.getElementById('kit-service-feedback')?.textContent || '').includes('gateway restart succeeded'),
    );
    await page.click('#kit-proxy-stop');
    await page.waitForFunction(() =>
      (document.getElementById('kit-service-feedback')?.textContent || '').includes('proxy stop succeeded'),
    );
    await page.waitForFunction(() =>
      (document.getElementById('kit-logs-output')?.textContent || '').includes('[proxy] listening on 127.0.0.1:50999'),
    );
    await page.click('#kit-log-src-gateway');
    await page.waitForFunction(() =>
      (document.getElementById('kit-logs-output')?.textContent || '').includes('[gateway] server ready on :51000'),
    );
    assert.deepEqual(serviceActions, ['gateway:restart', 'proxy:stop']);

    // 2. Models tab: empty state -> create -> masked key -> test -> edit -> delete
    await page.click('#kit-tab-models');
    await page.waitForSelector('#kit-view-models:not([hidden])');
    await page.waitForFunction(() =>
      (document.getElementById('kit-models-list')?.textContent || '').includes('No custom models configured yet.'),
    );

    await page.fill('#kit-model-name', 'GPT-4o Sidecar');
    await page.selectOption('#kit-model-provider', 'openai');
    await page.selectOption('#kit-model-format', 'openai');
    await page.fill('#kit-model-modelid', 'gpt-4o');
    await page.fill('#kit-model-url', 'https://api.openai.com/v1/chat/completions');
    await page.fill('#kit-model-key', 'sk-secret-sidecar-9999');
    await page.click('#kit-model-save-btn');

    await page.waitForFunction(() =>
      (document.getElementById('kit-models-list')?.textContent || '').includes('GPT-4o Sidecar'),
    );
    const afterCreate = await page.evaluate(() => ({
      listText: document.getElementById('kit-models-list')?.textContent || '',
      feedback: document.getElementById('kit-model-feedback')?.textContent || '',
    }));
    assert.match(afterCreate.listText, /GPT-4o Sidecar/);
    assert.match(afterCreate.listText, /sk-s\.\.\.9999/);
    assert.doesNotMatch(afterCreate.listText, /sk-secret-sidecar-9999/);
    assert.match(afterCreate.feedback, /Saved GPT-4o Sidecar/);

    // Test button on model row
    await page.locator('#kit-models-list button', { hasText: 'Test' }).click();
    await page.waitForFunction(() =>
      (document.getElementById('kit-model-feedback')?.textContent || '').includes('Connected'),
    );
    const testFeedback = await page.textContent('#kit-model-feedback');
    assert.match(testFeedback || '', /38ms/);

    // Edit model without overwriting API key
    await page.locator('#kit-models-list button', { hasText: 'Edit' }).click();
    assert.equal(await page.textContent('#kit-model-form-title'), 'Edit Custom Model');
    assert.equal(await page.isVisible('#kit-model-cancel-btn'), true);
    await page.fill('#kit-model-name', 'GPT-4o Updated');
    await page.click('#kit-model-save-btn');
    await page.waitForFunction(() =>
      (document.getElementById('kit-models-list')?.textContent || '').includes('GPT-4o Updated'),
    );
    const afterEditText = await page.textContent('#kit-models-list');
    assert.match(afterEditText || '', /sk-s\.\.\.9999/);

    // Delete model
    await page.locator('#kit-models-list button', { hasText: 'Del' }).click();
    await page.waitForFunction(() =>
      (document.getElementById('kit-models-list')?.textContent || '').includes('No custom models configured yet.'),
    );
    assert.match((await page.textContent('#kit-model-feedback')) || '', /Deleted GPT-4o Updated/);

    // 3. Accounts tab: verify account cards and quota percentages
    await page.click('#kit-tab-accounts');
    await page.waitForSelector('#kit-view-accounts:not([hidden])');
    await page.waitForFunction(() =>
      (document.getElementById('kit-accounts-list')?.textContent || '').includes('dev@example.com'),
    );
    const accountsText = await page.textContent('#kit-accounts-list');
    assert.match(accountsText || '', /dev@example\.com/);
    assert.match(accountsText || '', /75% used/);
    assert.match(accountsText || '', /team@example\.com/);
    assert.match(accountsText || '', /92% used/);

    // 4. Compact sidecar viewport responsiveness (380x780)
    await page.setViewportSize({ width: 380, height: 780 });
    await page.click('#kit-tab-status');
    await page.waitForSelector('#kit-view-status:not([hidden])');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    assert.ok(overflow <= 2, `Compact sidecar viewport should not overflow horizontally (delta=${overflow})`);

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);
    await context.close();
  } finally {
    await closeServer();
    await browser.close();
    fs.rmSync(kitDataDir, { recursive: true, force: true });
  }
});
