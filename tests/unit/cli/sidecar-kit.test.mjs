import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { renderAuxPaneHtml, startSidecarWebUi } from '../../../src/features/plugin/lib/sidecar-ui.mjs';
import { testCustomModel, upsertCustomModel } from '../../../src/features/plugin/lib/kit-models-store.mjs';
import { readServiceLogTail, validateServiceAction, validateServiceName } from '../../../src/features/plugin/lib/kit-service-control.mjs';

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

test('renderAuxPaneHtml includes agy-kit Control Center with Models & Accounts tabs and zero emojis', () => {
  const html = renderAuxPaneHtml({ version: '1.8.0', language: 'en' });
  assert.ok(html.includes('id="agy-kit-panel"'));
  assert.ok(html.includes('id="kit-gateway-status"'));
  assert.ok(html.includes('id="kit-proxy-status"'));
  assert.ok(html.includes('id="kit-gateway-link"'));
  assert.ok(html.includes('id="kit-tab-models"'));
  assert.ok(html.includes('id="kit-tab-accounts"'));
  assert.ok(html.includes('id="kit-model-form"'));
  assert.ok(html.includes('id="kit-accounts-list"'));
  assert.ok(html.includes('/api/kit-status'));
  assert.ok(html.includes('/api/kit/models'));
  assert.ok(html.includes("setAttribute('role', 'switch')"));
  assert.ok(html.includes('/api/kit/accounts'));
  const panelSlice = html.slice(html.indexOf('id="agy-kit-panel"'), html.indexOf('</section>'));
  assert.doesNotMatch(panelSlice, /\p{Extended_Pictographic}/u);
});

test('sidecar native selects follow OS light and dark popup palettes on Windows/Electron', () => {
  const html = renderAuxPaneHtml({ version: '2.8.2', language: 'en' });
  assert.match(html, /select, select option, select optgroup \{\s*color-scheme: light;\s*background-color: var\(--kit-shared-select-bg\);\s*color: var\(--kit-shared-select-text\);/);
  assert.match(html, /@media \(prefers-color-scheme: dark\) \{\s*select, select option, select optgroup \{\s*color-scheme: dark;\s*background-color: var\(--kit-shared-select-bg\);\s*color: var\(--kit-shared-select-text\);/);
  assert.match(html, /select option:checked, select option:hover \{ background-color: var\(--kit-shared-select-active-bg\); color: var\(--kit-shared-select-text\); \}/);
  assert.match(html, /prefers-reduced-transparency: reduce/);
  assert.match(html, /prefers-contrast: more/);
  assert.match(html, /<select id="kit-model-provider"/);
});

test('startSidecarWebUi enforces auth on /api/kit-status and serves gateway/proxy status', async () => {
  const port = await getFreePort();
  const token = 'test-kit-token-123';
  const close = await startSidecarWebUi({
    port,
    token,
    version: '1.8.0',
    getStatus: async () => ({ healthy: true, enabled: true, language: 'en' }),
    getKitStatus: async () => ({
      gateway: { online: true, port: 51000, url: 'http://127.0.0.1:51000' },
      proxy: { online: true, port: 50999, url: 'http://127.0.0.1:50999' },
      patchLockActive: false,
    }),
  });
  try {
    const base = `http://127.0.0.1:${port}`;

    const unauth = await fetch(`${base}/api/kit-status`);
    assert.equal(unauth.status, 401);

    const auth = await fetch(`${base}/api/kit-status`, {
      headers: { 'x-sidecar-token': token },
    });
    assert.equal(auth.status, 200);
    const body = await auth.json();
    assert.equal(body.gateway.online, true);
    assert.equal(body.proxy.online, true);
    assert.equal(body.patchLockActive, false);
  } finally {
    await close();
  }
});

test('Sidecar Models & Accounts API supports authenticated CRUD, key masking, test probe, and quota snapshot', async () => {
  const port = await getFreePort();
  const token = 'sidecar-models-token-456';
  const kitDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-sidecar-'));
  const appDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-appdata-'));
  fs.writeFileSync(
    path.join(appDataDir, 'usage_ledger.json'),
    JSON.stringify({
      models: {
        'gpt-4o': {
          requests: 14,
          inputTokens: 250000,
          outputTokens: 12000,
          cachedTokens: 40000,
          estimatedCostUsd: 82.5,
          budgetUsd: 100,
          budgetExceededCount: 0,
        },
      },
    }),
  );
  fs.writeFileSync(
    path.join(kitDataDir, 'kit-accounts.json'),
    JSON.stringify({
      accounts: [
        { id: 'acc-1', label: 'dev@example.com', provider: 'google', status: 'active', quotaUsed: 75, quotaLimit: 100 },
      ],
    }),
  );

  const close = await startSidecarWebUi({
    port,
    token,
    version: '1.8.0',
    kitDataDir,
    appDataDir,
    getStatus: async () => ({ healthy: true, enabled: true, language: 'en' }),
    testKitModel: async (body) => ({
      ok: true,
      status: 200,
      latencyMs: 42,
      message: `Connected (${body.id || body.modelId})`,
    }),
  });

  try {
    const base = `http://127.0.0.1:${port}`;
    const headers = { 'x-sidecar-token': token, 'Content-Type': 'application/json' };

    // Unauthenticated requests are rejected
    assert.equal((await fetch(`${base}/api/kit/models`)).status, 401);
    assert.equal((await fetch(`${base}/api/kit/accounts`)).status, 401);
    assert.equal((await fetch(`${base}/api/kit/models`, { method: 'POST', body: '{}' })).status, 401);

    // Reject non-HTTP URL
    const badRes = await fetch(`${base}/api/kit/models`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Bad',
        provider: 'custom',
        apiFormat: 'openai',
        modelId: 'm1',
        apiUrl: 'javascript:alert(1)',
      }),
    });
    assert.equal(badRes.status, 400);

    // Create custom model
    const createRes = await fetch(`${base}/api/kit/models`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'GPT-4o Custom',
        provider: 'openai',
        apiFormat: 'openai',
        modelId: 'gpt-4o',
        apiUrl: 'https://api.openai.com/v1/chat/completions',
        apiKey: 'sk-live-secret-9999',
      }),
    });
    assert.equal(createRes.status, 200);
    const createdText = await createRes.text();
    assert.doesNotMatch(createdText, /sk-live-secret-9999/);
    const created = JSON.parse(createdText);
    assert.equal(created.ok, true);
    assert.equal(created.model.hasApiKey, true);
    assert.equal(created.model.apiKeyPreview, 'sk-l...9999');

    // Edit without overwriting API key
    const editRes = await fetch(`${base}/api/kit/models`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        id: created.model.id,
        name: 'GPT-4o Renamed',
        provider: 'openai',
        apiFormat: 'openai',
        modelId: 'gpt-4o',
        apiUrl: 'https://api.openai.com/v1/chat/completions',
        apiKey: '',
      }),
    });
    assert.equal(editRes.status, 200);
    const edited = await editRes.json();
    assert.equal(edited.model.name, 'GPT-4o Renamed');
    assert.equal(edited.model.hasApiKey, true);

    // Ledger join + alertLevel + toggle preserving stored API key
    const ledgerListRes = await fetch(`${base}/api/kit/models`, { headers: { 'x-sidecar-token': token } });
    const ledgerList = await ledgerListRes.json();
    assert.equal(ledgerList.ledgerPresent, true);
    assert.equal(ledgerList.models[0].usage.requests, 14);
    assert.equal(ledgerList.models[0].usage.alertLevel, 'warning');
    assert.equal(ledgerList.models[0].usage.budgetUsd, 100);
    assert.doesNotMatch(JSON.stringify(ledgerList), /sk-live-secret-9999/);

    const toggleRes = await fetch(`${base}/api/kit/models`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        id: created.model.id,
        name: 'GPT-4o Renamed',
        provider: 'openai',
        apiFormat: 'openai',
        modelId: 'gpt-4o',
        apiUrl: 'https://api.openai.com/v1/chat/completions',
        apiKey: '',
        enabled: false,
      }),
    });
    assert.equal(toggleRes.status, 200);
    const toggled = await toggleRes.json();
    assert.equal(toggled.model.enabled, false);
    assert.equal(toggled.model.hasApiKey, true);

    // Test probe
    const testRes = await fetch(`${base}/api/kit/models/test`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ id: created.model.id }),
    });
    assert.equal(testRes.status, 200);
    const probe = await testRes.json();
    assert.equal(probe.ok, true);
    assert.equal(probe.latencyMs, 42);

    // Accounts quota
    const accRes = await fetch(`${base}/api/kit/accounts`, { headers: { 'x-sidecar-token': token } });
    assert.equal(accRes.status, 200);
    const accData = await accRes.json();
    assert.equal(accData.source, 'local');
    assert.equal(accData.accounts.length, 1);
    assert.equal(accData.accounts[0].quotaPct, 75);

    // Delete model
    const delRes = await fetch(`${base}/api/kit/models/${encodeURIComponent(created.model.id)}`, {
      method: 'DELETE',
      headers: { 'x-sidecar-token': token },
    });
    assert.equal(delRes.status, 200);
    const deleted = await delRes.json();
    assert.equal(deleted.deleted, true);

    const listRes = await fetch(`${base}/api/kit/models`, { headers: { 'x-sidecar-token': token } });
    const listData = await listRes.json();
    assert.equal(listData.models.length, 0);
  } finally {
    await close();
    fs.rmSync(kitDataDir, { recursive: true, force: true });
    fs.rmSync(appDataDir, { recursive: true, force: true });
  }
});

test('testCustomModel uses stored API key and returns latency without echoing secrets', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-probe-'));
  try {
    const saved = upsertCustomModel(
      {
        name: 'DeepSeek',
        provider: 'deepseek',
        apiFormat: 'openai',
        modelId: 'deepseek-chat',
        apiUrl: 'https://api.deepseek.com/v1/chat/completions',
        apiKey: 'sk-ds-secret-1234',
      },
      { dataDir },
    );

    let seenAuth = '';
    const result = await testCustomModel(
      { id: saved.id },
      {
        dataDir,
        fetcher: async (_url, opts) => {
          seenAuth = opts.headers.Authorization;
          return { ok: true, status: 200 };
        },
      },
    );
    assert.equal(result.ok, true);
    assert.equal(result.status, 200);
    assert.equal(seenAuth, 'Bearer sk-ds-secret-1234');
    assert.doesNotMatch(JSON.stringify(result), /sk-ds-secret-1234/);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Sidecar service control & log tail endpoints enforce auth, allowlists, and bounded tails', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-svc-logs-'));
  const gwLog = path.join(tmpDir, 'gateway-service.log');
  const pxLog = path.join(tmpDir, 'service.log');
  fs.writeFileSync(gwLog, 'line-1\nline-2\nline-3\ngateway ready\n');
  fs.writeFileSync(pxLog, 'proxy boot\nproxy listening :50999\n');

  assert.throws(() => validateServiceName('evil;rm -rf'), /Unsupported service/);
  assert.throws(() => validateServiceAction('killall'), /Unsupported action/);

  const tail = readServiceLogTail('gateway', { lines: 2, logPaths: { gateway: gwLog } });
  assert.equal(tail.ok, true);
  assert.equal(tail.exists, true);
  assert.deepEqual(tail.lines, ['line-3', 'gateway ready']);

  const missingTail = readServiceLogTail('proxy', {
    lines: 10,
    logPaths: { proxy: path.join(tmpDir, 'missing.log') },
  });
  assert.equal(missingTail.ok, true);
  assert.equal(missingTail.exists, false);
  assert.deepEqual(missingTail.lines, []);

  const port = await getFreePort();
  const token = 'svc-control-token-456';
  const calls = [];
  const close = await startSidecarWebUi({
    port,
    token,
    version: '1.11.0',
    getStatus: async () => ({ healthy: true, enabled: true, language: 'en' }),
    onControlKitService: async ({ service, action }) => {
      calls.push({ service, action });
      return { ok: true, output: `${service} ${action} ok` };
    },
    getKitLogs: async ({ service, lines }) =>
      readServiceLogTail(service, { lines, logPaths: { gateway: gwLog, proxy: pxLog } }),
  });

  try {
    const base = `http://127.0.0.1:${port}`;
    // Unauthorized requests rejected
    const unauthSvc = await fetch(`${base}/api/kit/service`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ service: 'gateway', action: 'start' }),
    });
    assert.equal(unauthSvc.status, 401);

    const unauthLogs = await fetch(`${base}/api/kit/logs?service=gateway`);
    assert.equal(unauthLogs.status, 401);

    // Invalid service/action rejected with 400
    const badSvc = await fetch(`${base}/api/kit/service`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-sidecar-token': token },
      body: JSON.stringify({ service: 'unknown', action: 'start' }),
    });
    assert.equal(badSvc.status, 400);

    // Valid service control
    const okSvc = await fetch(`${base}/api/kit/service`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-sidecar-token': token },
      body: JSON.stringify({ service: 'gateway', action: 'restart' }),
    });
    assert.equal(okSvc.status, 200);
    const svcJson = await okSvc.json();
    assert.equal(svcJson.ok, true);
    assert.equal(svcJson.output, 'gateway restart ok');
    assert.deepEqual(calls, [{ service: 'gateway', action: 'restart' }]);

    // Valid logs tail
    const okLogs = await fetch(`${base}/api/kit/logs?service=proxy&lines=1`, {
      headers: { 'x-sidecar-token': token },
    });
    assert.equal(okLogs.status, 200);
    const logsJson = await okLogs.json();
    assert.equal(logsJson.exists, true);
    assert.deepEqual(logsJson.lines, ['proxy listening :50999']);
  } finally {
    await close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
