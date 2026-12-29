import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const BIN_NAME = process.platform === 'win32' ? 'agy-gateway.exe' : 'agy-gateway';
const BLOOD_GATEWAY = path.join(REPO_ROOT, 'target', 'blood', BIN_NAME);

function hasBin() {
  return fs.existsSync(BLOOD_GATEWAY);
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function runGw(dataDir, args, extraEnv = {}) {
  return execFileSync(BLOOD_GATEWAY, args, {
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      AGY_KIT_GATEWAY_DATA_DIR: dataDir,
      AG_GATEWAY_ASSETS_DIR: REPO_ROOT,
      AG_GATEWAY_BIN: BLOOD_GATEWAY,
      ...extraEnv,
    },
  });
}

function runGwAllowFail(dataDir, args, extraEnv = {}) {
  try {
    const stdout = runGw(dataDir, args, extraEnv);
    return { status: 0, stdout, stderr: '' };
  } catch (err) {
    return {
      status: err.status ?? 1,
      stdout: err.stdout?.toString?.() ?? '',
      stderr: err.stderr?.toString?.() ?? '',
    };
  }
}

async function waitForHealth(baseUrl, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.ok) return res.json();
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Gateway did not respond on ${baseUrl}/health within ${timeoutMs}ms`);
}

function waitForExit(child, timeoutMs = 5000) {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve({ code: child.exitCode, signal: child.signalCode });
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Process did not exit within ${timeoutMs}ms`));
    }, timeoutMs);
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal });
    });
  });
}

test('agy-gateway CLI supports help, version, self-test, setup, config masking, and logs', { skip: !hasBin() }, () => {
  const dir = makeTempDir('agy-gw-cli-parity-');
  try {
    const ver = runGw(dir, ['--version']).trim();
    assert.match(ver, /^agy-gateway \d+\.\d+\.\d+ \(blood\)$/);

    const help = runGw(dir, ['--help']);
    assert.match(help, /Decision 1/);
    assert.match(help, /self-test/);

    const selftest = JSON.parse(runGw(dir, ['self-test']));
    assert.equal(selftest.ok, true);
    assert.equal(selftest.engine, 'blood');
    assert.equal(selftest.service, 'agy-kit-gateway');

    const setup = runGw(dir, ['setup', '--non-interactive']);
    assert.match(setup, /Dashboard: http:\/\/127\.0\.0\.1:51001/);
    assert.match(setup, /Password: \[set\]/);
    assert.match(setup, /Gateway token: \[set\]/);

    assert.equal(runGw(dir, ['config', 'set', 'LOG_LEVEL', 'debug']).includes('Saved.'), true);
    assert.equal(runGw(dir, ['config', 'get', 'LOG_LEVEL']).trim(), 'debug');
    assert.equal(runGw(dir, ['config', 'set', 'OPENAI_API_KEY', 'sk-secret-parity']).includes('Saved.'), true);
    const masked = JSON.parse(runGw(dir, ['config']));
    assert.equal(masked.OPENAI_API_KEY, '********');
    assert.equal(masked.DASHBOARD_PASSWORD, '********');
    assert.equal(masked.AG_GATEWAY_TOKEN, '********');
    assert.equal(masked.LOG_LEVEL, 'debug');

    const stopped = runGwAllowFail(dir, ['status']);
    assert.equal(stopped.status, 1);
    assert.match(stopped.stdout, /Gateway is stopped/);

    assert.match(runGw(dir, ['logs']), /No gateway logs yet/);
    fs.mkdirSync(path.join(dir, 'logs'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'logs', 'gateway-service.log'), 'line1\nline2\n', 'utf8');
    assert.match(runGw(dir, ['logs', 'list']), /gateway-service\.log/);
    assert.match(runGw(dir, ['logs']), /line2/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('agy-gateway serves HTTP loopback APIs, enforces auth/origin, and shares SQLite with node:sqlite', { skip: !hasBin() }, async () => {
  const dir = makeTempDir('agy-gw-http-parity-');
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const token = 'tok-parity-0123456789abcdef0123456789';
  const pass = 'pass-parity-0123456789abcdef0123456789';
  let child = null;
  try {
    runGw(dir, ['setup', '--non-interactive']);
    runGw(dir, ['config', 'set', 'PROXY_PORT', String(port)]);
    runGw(dir, ['config', 'set', 'API_PORT', String(port)]);
    runGw(dir, ['config', 'set', 'AG_GATEWAY_TOKEN', token]);
    runGw(dir, ['config', 'set', 'DASHBOARD_PASSWORD', pass]);
    fs.writeFileSync(
      path.join(dir, 'models.json'),
      JSON.stringify({
        _routing_mode: 'priority-chain',
        _provider_models: { demo: { openai: ['gpt-4o'] } },
        _context_windows: { demo: 128000 },
        _model_capabilities: { demo: { supportsVision: true, supportsThinking: false } },
      }),
      'utf8',
    );

    // Cross-runtime SQLite parity (direction 1): seed via Node node:sqlite before Blood opens the file
    const dbPath = path.join(dir, 'data', 'gateway.db');
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const ndb = new DatabaseSync(dbPath);
    ndb.exec(`
      CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, started_at TEXT NOT NULL, ended_at TEXT, request_count INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS requests (id TEXT PRIMARY KEY, session_id TEXT, timestamp TEXT NOT NULL, model TEXT, resolved_model TEXT, provider TEXT, direction TEXT, type TEXT, content TEXT, prompt_tokens INTEGER DEFAULT 0, output_tokens INTEGER DEFAULT 0, tool_calls TEXT, error TEXT, duration_ms INTEGER, attempts INTEGER DEFAULT 1, cost REAL DEFAULT 0, failover_events TEXT);
      CREATE TABLE IF NOT EXISTS request_snapshots (request_id TEXT PRIMARY KEY, input_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS logs (id INTEGER PRIMARY KEY AUTOINCREMENT, timestamp TEXT NOT NULL, level TEXT NOT NULL, msg TEXT NOT NULL, meta TEXT);
    `);
    ndb.prepare('INSERT OR REPLACE INTO sessions (id, started_at, ended_at, request_count) VALUES (?, ?, ?, ?)').run(
      'sess-node',
      '2026-12-29T01:00:00Z',
      null,
      1,
    );
    ndb.prepare(
      'INSERT OR REPLACE INTO requests (id, session_id, timestamp, model, resolved_model, provider, direction, type, content, prompt_tokens, output_tokens, attempts, cost, failover_events) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('req1:in', 'sess-node', '2026-12-29T01:00:00Z', 'demo', '', '', 'incoming', 'text', 'prompt from node', 0, 0, 1, 0, null);
    ndb.prepare('INSERT OR REPLACE INTO request_snapshots (request_id, input_json) VALUES (?, ?)').run(
      'req1:in',
      JSON.stringify({ contents: [{ parts: [{ text: 'prompt from node' }] }] }),
    );
    const todayIso = new Date().toISOString();
    ndb.prepare(
      'INSERT OR REPLACE INTO requests (id, session_id, timestamp, model, resolved_model, provider, direction, type, content, prompt_tokens, output_tokens, attempts, cost, failover_events) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('req1:out', 'sess-node', todayIso, 'demo', 'gpt-4o', 'openai', 'outgoing', 'text', 'reply from node', 100, 50, 1, 0.05, '[]');
    ndb.prepare('INSERT INTO logs (timestamp, level, msg, meta) VALUES (?, ?, ?, ?)').run(
      '2026-12-29T01:00:00Z',
      'info',
      'node-log-entry',
      null,
    );
    ndb.close();

    child = spawn(BLOOD_GATEWAY, ['serve'], {
      stdio: 'pipe',
      windowsHide: true,
      env: {
        ...process.env,
        AGY_KIT_GATEWAY_DATA_DIR: dir,
        AG_GATEWAY_ASSETS_DIR: REPO_ROOT,
      },
    });

    const health = await waitForHealth(baseUrl);
    assert.equal(health.status, 'ok');
    assert.equal(health.service, 'agy-kit-gateway');
    assert.equal(health.engine, 'blood');
    assert.equal(fs.existsSync(path.join(dir, 'runtime.json')), true);

    // Origin check rejection (custom Origin header via raw TCP since fetch restricts Host/Origin)
    const badOriginStatus = await new Promise((resolve, reject) => {
      const sock = net.connect(port, '127.0.0.1', () => {
        sock.write(`GET /health HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: http://evil.example\r\nConnection: close\r\n\r\n`);
      });
      let raw = '';
      sock.on('data', (d) => { raw += d.toString('utf8'); });
      sock.on('end', () => resolve(raw.split('\r\n')[0]));
      sock.on('error', reject);
    });
    assert.match(badOriginStatus, /403/);

    // Models endpoint requires bearer token
    assert.equal((await fetch(`${baseUrl}/models`)).status, 401);
    const modelsRes = await fetch(`${baseUrl}/models`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(modelsRes.status, 200);
    const modelsJson = await modelsRes.json();
    assert.equal(modelsJson.models.length, 1);
    assert.equal(modelsJson.models[0].externalModelName, 'demo');

    // Decision 1 boundary: generation requires bearer token; upstream HTTPS forwarding returns 501
    const genUnauth = await fetch(`${baseUrl}/v1beta/models/demo:generateContent`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(genUnauth.status, 401);
    const genRes = await fetch(`${baseUrl}/v1beta/models/demo:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }),
    });
    assert.equal(genRes.status, 501);
    const genBody = await genRes.json();
    assert.match(genBody.error, /Decision 1/);

    // Static assets served with expected MIME types; dashboard HTML redirects unauthenticated users to login
    const cssRes = await fetch(`${baseUrl}/dashboard.css`);
    assert.equal(cssRes.status, 200);
    assert.match(cssRes.headers.get('content-type') ?? '', /text\/css/);
    const idxUnauth = await fetch(`${baseUrl}/`, { redirect: 'manual' });
    assert.equal(idxUnauth.status, 302);
    assert.equal(idxUnauth.headers.get('location'), '/login.html?next=%2F');

    // Auth flow (bad login -> 401, good login -> HttpOnly cookie -> /api/auth/me)
    assert.equal((await fetch(`${baseUrl}/api/stats`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/auth/me`)).status, 401);
    assert.equal(
      (await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'wrong' }),
      })).status,
      401,
    );
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: pass }),
    });
    assert.equal(loginRes.status, 200);
    const setCookie = loginRes.headers.get('set-cookie') ?? '';
    assert.match(setCookie, /HttpOnly/);
    const cookieHeader = setCookie.split(';')[0];

    const me = await (await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookieHeader } })).json();
    assert.equal(me.authenticated, true);
    assert.equal(me.username, 'admin');

    const idxAuth = await fetch(`${baseUrl}/`, { headers: { Cookie: cookieHeader } });
    assert.equal(idxAuth.status, 200);
    assert.match(idxAuth.headers.get('content-type') ?? '', /text\/html/);

    const cfg = await (await fetch(`${baseUrl}/api/config`, { headers: { Cookie: cookieHeader } })).json();
    assert.equal(cfg.AG_GATEWAY_TOKEN, '********');
    assert.equal(cfg.DASHBOARD_PASSWORD, '********');

    // Read/mutate Node-seeded SQLite rows via Blood HTTP API
    const stats = await (await fetch(`${baseUrl}/api/stats`, { headers: { Cookie: cookieHeader } })).json();
    assert.equal(stats.totalRequests, 2);
    assert.equal(stats.totalTokens, 150);

    // Real UTC wall clock check (bsqlite clock must NOT stay frozen at 2026-12-15)
    const todayStats = await (await fetch(`${baseUrl}/api/stats?period=today`, { headers: { Cookie: cookieHeader } })).json();
    assert.equal(todayStats.totalRequests, 2);
    assert.equal(todayStats.totalTokens, 150);

    // Additional control-plane routes (/api/auth/disable, /api/failover/clear, /api/search, /api/events)
    assert.equal((await fetch(`${baseUrl}/api/auth/disable`, { method: 'POST', headers: { Cookie: cookieHeader } })).status, 400);
    assert.equal((await fetch(`${baseUrl}/api/failover/clear`, { method: 'POST', headers: { Cookie: cookieHeader } })).status, 200);
    const unified = await (await fetch(`${baseUrl}/api/search?q=reply`, { headers: { Cookie: cookieHeader } })).json();
    assert.equal(unified.requests.total, 1);
    const eventsRes = await fetch(`${baseUrl}/api/events`, { headers: { Cookie: cookieHeader } });
    assert.equal(eventsRes.status, 200);
    assert.match(eventsRes.headers.get('content-type') ?? '', /text\/event-stream/);
    const eventsText = await eventsRes.text();
    assert.match(eventsText, /event: connected\ndata: \{\}/);
    assert.match(eventsText, /retry: 3000/);
    assert.match(eventsText, /event: cleared\ndata: \{\}/);

    // Plain loopback HTTP local provider forwarding (Ollama mock, zero TLS)
    let capturedBody = null;
    const mockOllama = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c.toString('utf8'); });
      req.on('end', () => {
        capturedBody = JSON.parse(raw);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          choices: [{ message: { content: 'hello from local ollama' } }],
          usage: { prompt_tokens: 11, completion_tokens: 4 },
        }));
      });
    });
    await new Promise((resolve) => mockOllama.listen(0, '127.0.0.1', resolve));
    const ollamaPort = mockOllama.address().port;
    try {
      const cfgRes = await fetch(`${baseUrl}/api/config`, {
        method: 'POST',
        headers: { Cookie: cookieHeader, 'content-type': 'application/json' },
        body: JSON.stringify({ PROVIDER_PRIORITY: 'ollama', OLLAMA_BASE_URL: `http://127.0.0.1:${ollamaPort}/v1` }),
      });
      assert.equal(cfgRes.status, 200);
      const localGen = await fetch(`${baseUrl}/v1beta/models/demo:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'ping local' }] }] }),
      });
      const localText = await localGen.text();
      assert.equal(localGen.status, 200, `Expected 200 from local HTTP forward, got ${localGen.status}: ${localText}`);
      const localBody = JSON.parse(localText);
      assert.equal(localBody.candidates[0].content.parts[0].text, 'hello from local ollama');
      assert.equal(localBody.usageMetadata.totalTokenCount, 15);
      assert.equal(capturedBody.messages[0].content, 'ping local');
      // Restore openai so nothing leaks
      await fetch(`${baseUrl}/api/config`, {
        method: 'POST',
        headers: { Cookie: cookieHeader, 'content-type': 'application/json' },
        body: JSON.stringify({ PROVIDER_PRIORITY: 'openai' }),
      });
    } finally {
      mockOllama.close();
    }

    const search = await (await fetch(`${baseUrl}/api/requests/search?q=reply`, { headers: { Cookie: cookieHeader } })).json();
    assert.equal(search.total, 1);
    assert.equal(search.rows[0].resolved_model, 'gpt-4o');

    const replay = await (await fetch(`${baseUrl}/api/requests/replay?id=req1:out`, { headers: { Cookie: cookieHeader } })).json();
    assert.equal(replay.model, 'demo');
    assert.match(replay.input_json, /prompt from node/);

    const logs = await (await fetch(`${baseUrl}/api/logs`, { headers: { Cookie: cookieHeader } })).json();
    assert.equal(logs.some((l) => l.msg === 'node-log-entry'), true);

    const delLogsRes = await fetch(`${baseUrl}/api/logs`, { method: 'DELETE', headers: { Cookie: cookieHeader } });
    assert.equal(delLogsRes.status, 200);

    // Shutdown requires token; valid shutdown exits cleanly, checkpoints WAL, and deletes runtime.json
    assert.equal((await fetch(`${baseUrl}/admin/shutdown`, { method: 'POST' })).status, 401);
    const stopRes = await fetch(`${baseUrl}/admin/shutdown`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(stopRes.status, 200);
    const exitInfo = await waitForExit(child);
    assert.equal(exitInfo.code, 0);
    assert.equal(fs.existsSync(path.join(dir, 'runtime.json')), false);
    child = null;

    // Cross-runtime SQLite parity (direction 2): verify Blood-mutated DB via Node node:sqlite after shutdown
    const ndbVerify = new DatabaseSync(dbPath);
    const remaining = ndbVerify.prepare('SELECT COUNT(*) as c FROM logs').get();
    ndbVerify.close();
    assert.equal(Number(remaining.c), 0);
  } finally {
    if (child) {
      child.kill('SIGKILL');
      await waitForExit(child).catch(() => {});
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {
      // keep original test error visible
    }
  }
});

test('agy-gateway start (detached) and stop work cleanly on Windows', { skip: !hasBin() }, async () => {
  const dir = makeTempDir('agy-gw-detached-');
  try {
    runGw(dir, ['setup', '--non-interactive']);
    const startPort = await getFreePort();
    runGw(dir, ['config', 'set', 'PROXY_PORT', String(startPort)]);
    runGw(dir, ['config', 'set', 'API_PORT', String(startPort)]);
    const started = runGw(dir, ['start']);
    assert.match(started, /Gateway started\./);
    const status = JSON.parse(runGw(dir, ['status']));
    assert.equal(status.status, 'ok');
    assert.equal(status.engine, 'blood');
    const stopped = runGw(dir, ['stop']);
    assert.match(stopped, /shutdown requested/i);
  } finally {
    try { runGwAllowFail(dir, ['stop']); } catch { /* ignore cleanup errors */ }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});


function rawHttpServer(onRequest) {
  return net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    sock.on('error', () => {});
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      const sep = buf.indexOf('\r\n\r\n');
      if (sep < 0) return;
      const head = buf.subarray(0, sep).toString('latin1');
      const match = /content-length:\s*(\d+)/i.exec(head);
      const expected = sep + 4 + (match ? Number(match[1]) : 0);
      if (buf.length < expected) return;
      sock.removeAllListeners('data');
      onRequest(sock);
    });
  });
}

async function listenServer(srv, host = '127.0.0.1') {
  await new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(0, host, resolve);
  });
  return srv.address().port;
}

test('agy-gateway local forwarding honors routing, fallback, auth, IPv6, chunked UTF-8, and completeness', { skip: !hasBin() }, async () => {
  const dir = makeTempDir('agy-gw-fwd-');
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const token = 'tok-fwd-0123456789abcdef0123456789';
  const pass = 'pass-fwd-0123456789abcdef0123456789';
  const deadPort = await getFreePort();
  let child = null;
  const mockServers = [];
  try {
    runGw(dir, ['setup', '--non-interactive']);
    runGw(dir, ['config', 'set', 'PROXY_PORT', String(port)]);
    runGw(dir, ['config', 'set', 'API_PORT', String(port)]);
    runGw(dir, ['config', 'set', 'AG_GATEWAY_TOKEN', token]);
    runGw(dir, ['config', 'set', 'DASHBOARD_PASSWORD', pass]);
    runGw(dir, ['config', 'set', 'PROVIDER_PRIORITY', 'ollama,lmstudio']);
    fs.writeFileSync(
      path.join(dir, 'models.json'),
      JSON.stringify({
        _routing_mode: 'per-model-per-provider',
        _provider_models: {
          demo: { lmstudio: ['model-from-per-model'] },
          'fallback-demo': { openai: ['fallback-first', 'fallback-second'] },
        },
      }),
      'utf8',
    );

    child = spawn(BLOOD_GATEWAY, ['serve'], {
      stdio: 'pipe',
      windowsHide: true,
      env: {
        ...process.env,
        AGY_KIT_GATEWAY_DATA_DIR: dir,
        AG_GATEWAY_ASSETS_DIR: REPO_ROOT,
      },
    });
    await waitForHealth(baseUrl);

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: pass }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = (loginRes.headers.get('set-cookie') ?? '').split(';')[0];
    const setConfig = async (updates) => {
      const res = await fetch(`${baseUrl}/api/config`, {
        method: 'POST',
        headers: { Cookie: cookie, 'content-type': 'application/json' },
        body: JSON.stringify(updates),
      });
      const txt = await res.text();
      assert.equal(res.status, 200, `config update failed: ${txt}`);
    };
    const generate = async (model, payload = { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }) => {
      const res = await fetch(`${baseUrl}/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      });
      const txt = await res.text();
      return { status: res.status, json: JSON.parse(txt) };
    };

    let mockCount = 0;
    const seenModels = [];
    const mock = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        mockCount += 1;
        const body = JSON.parse(raw);
        seenModels.push(body.model);
        if (body.model === 'fallback-first') {
          res.writeHead(404, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'model not found' } }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          choices: [{ message: { content: `ok:${body.model}:${req.headers.authorization || ''}` } }],
        }));
      });
    });
    const mockPort = await listenServer(mock);
    mockServers.push(mock);

    await setConfig({
      PROVIDER_PRIORITY: 'ollama,lmstudio',
      OLLAMA_BASE_URL: `http://127.0.0.1:${deadPort}/v1`,
      LMSTUDIO_BASE_URL: `http://127.0.0.1:${mockPort}/v1`,
    });

    // Per-model routing sends demo directly to lmstudio with its mapped model.
    const perModel = await generate('demo');
    assert.equal(perModel.status, 200, JSON.stringify(perModel.json));
    assert.equal(perModel.json.candidates[0].content.parts[0].text, 'ok:model-from-per-model:');
    assert.equal(mockCount, 1);

    // Unknown model fails over from dead ollama to healthy lmstudio.
    const failover = await generate('missing-alias');
    assert.equal(failover.status, 200, JSON.stringify(failover.json));
    assert.equal(failover.json.candidates[0].content.parts[0].text, 'ok:missing-alias:');
    assert.equal(mockCount, 2);

    // 404 on the first configured fallback model advances to the second, with Authorization header.
    await setConfig({
      PROVIDER_PRIORITY: 'openai',
      OPENAI_BASE_URL: `http://127.0.0.1:${mockPort}/v1`,
      OPENAI_API_KEY: 'sk-loopback-secret',
    });
    const fallback = await generate('fallback-demo');
    assert.equal(fallback.status, 200, JSON.stringify(fallback.json));
    assert.equal(fallback.json.candidates[0].content.parts[0].text, 'ok:fallback-second:Bearer sk-loopback-secret');
    assert.ok(seenModels.includes('fallback-first'));
    assert.ok(seenModels.includes('fallback-second'));

    // IPv6 loopback destination and bracketed Host header.
    let v6Host = null;
    const v6Server = http.createServer((req, res) => {
      v6Host = req.headers.host;
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: 'from ipv6' } }] }));
      });
    });
    let v6Port = null;
    try {
      v6Port = await listenServer(v6Server, '::1');
      mockServers.push(v6Server);
    } catch {
      v6Server.close();
    }
    if (v6Port) {
      await setConfig({
        PROVIDER_PRIORITY: 'openai',
        OPENAI_BASE_URL: `http://[::1]:${v6Port}/v1`,
      });
      const v6Res = await generate('ipv6-demo');
      assert.equal(v6Res.status, 200, JSON.stringify(v6Res.json));
      assert.equal(v6Res.json.candidates[0].content.parts[0].text, 'from ipv6');
      assert.equal(v6Host, `[::1]:${v6Port}`);
    }

    // Chunked response splitting a multibyte UTF-8 character across chunks decodes intact.
    const chunkPayload = Buffer.from(
      JSON.stringify({ choices: [{ message: { content: 'hi 🚀 ok' } }] }),
      'utf8',
    );
    const rocket = Buffer.from('🚀', 'utf8');
    const splitAt = chunkPayload.indexOf(rocket) + 2;
    const chunkServer = rawHttpServer((sock) => {
      const c1 = chunkPayload.subarray(0, splitAt);
      const c2 = chunkPayload.subarray(splitAt);
      let body = Buffer.from('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n', 'utf8');
      body = Buffer.concat([
        body,
        Buffer.from(`${c1.length.toString(16)}\r\n`, 'ascii'), c1, Buffer.from('\r\n', 'ascii'),
        Buffer.from(`${c2.length.toString(16)}\r\n`, 'ascii'), c2, Buffer.from('\r\n0\r\n\r\n', 'ascii'),
      ]);
      sock.end(body);
    });
    const chunkPort = await listenServer(chunkServer);
    mockServers.push(chunkServer);
    await setConfig({ PROVIDER_PRIORITY: 'openai', OPENAI_BASE_URL: `http://127.0.0.1:${chunkPort}/v1` });
    const chunkRes = await generate('chunk-demo');
    assert.equal(chunkRes.status, 200, JSON.stringify(chunkRes.json));
    assert.equal(chunkRes.json.candidates[0].content.parts[0].text, 'hi 🚀 ok');

    // Truncated Content-Length body is rejected.
    const shortBody = Buffer.from(JSON.stringify({ choices: [{ message: { content: 'partial' } }] }), 'utf8');
    const truncServer = rawHttpServer((sock) => {
      sock.end(Buffer.concat([
        Buffer.from(`HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${shortBody.length + 500}\r\nConnection: close\r\n\r\n`, 'ascii'),
        shortBody,
      ]));
    });
    const truncPort = await listenServer(truncServer);
    mockServers.push(truncServer);
    await setConfig({ PROVIDER_PRIORITY: 'openai', OPENAI_BASE_URL: `http://127.0.0.1:${truncPort}/v1` });
    const truncRes = await generate('trunc-demo');
    assert.equal(truncRes.status, 502, JSON.stringify(truncRes.json));
    assert.match(truncRes.json.error, /Truncated HTTP response/i);

    // Incomplete chunked framing (missing terminating chunk) is rejected.
    const incompleteChunkServer = rawHttpServer((sock) => {
      sock.end(Buffer.from(
        'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n10\r\n{"choices":',
        'ascii',
      ));
    });
    const incompleteChunkPort = await listenServer(incompleteChunkServer);
    mockServers.push(incompleteChunkServer);
    await setConfig({ PROVIDER_PRIORITY: 'openai', OPENAI_BASE_URL: `http://127.0.0.1:${incompleteChunkPort}/v1` });
    const incompleteRes = await generate('bad-chunk-demo');
    assert.equal(incompleteRes.status, 502, JSON.stringify(incompleteRes.json));
    assert.match(incompleteRes.json.error, /chunked response/i);

    // Invalid/empty completion envelopes are rejected instead of returning HTTP 200.
    const emptyMock = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{}');
      });
    });
    const emptyPort = await listenServer(emptyMock);
    mockServers.push(emptyMock);
    await setConfig({ PROVIDER_PRIORITY: 'openai', OPENAI_BASE_URL: `http://127.0.0.1:${emptyPort}/v1` });
    const emptyRes = await generate('empty-demo');
    assert.equal(emptyRes.status, 502, JSON.stringify(emptyRes.json));
    assert.match(emptyRes.json.error, /empty completion|Invalid JSON reply/i);
  } finally {
    if (child) {
      child.kill('SIGKILL');
      await waitForExit(child).catch(() => {});
    }
    for (const srv of mockServers) {
      try {
        if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections();
        await new Promise((resolve) => srv.close(() => resolve()));
      } catch { /* ignore */ }
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch { /* ignore */ }
  }
});

test('agy-gateway start resolves running executable and assets without env overrides from another cwd', { skip: !hasBin() }, async () => {
  const dir = makeTempDir('agy-gw-bare-start-');
  const cwd = makeTempDir('agy-gw-other-cwd-');
  const startPort = await getFreePort();
  try {
    runGw(dir, ['setup', '--non-interactive']);
    runGw(dir, ['config', 'set', 'PROXY_PORT', String(startPort)]);
    runGw(dir, ['config', 'set', 'API_PORT', String(startPort)]);
    const env = { ...process.env, AGY_KIT_GATEWAY_DATA_DIR: dir };
    delete env.AG_GATEWAY_ASSETS_DIR;
    delete env.AG_GATEWAY_BIN;
    const started = execFileSync(BLOOD_GATEWAY, ['start'], {
      cwd,
      encoding: 'utf8',
      windowsHide: true,
      env,
    });
    assert.match(started, /Gateway started\./);
    await waitForHealth(`http://127.0.0.1:${startPort}`);
    const css = await fetch(`http://127.0.0.1:${startPort}/dashboard.css`);
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type') ?? '', /text\/css/);
    const status = JSON.parse(runGw(dir, ['status']));
    assert.equal(status.engine, 'blood');
  } finally {
    try { runGwAllowFail(dir, ['stop']); } catch { /* ignore */ }
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* ignore */ }
    try { fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* ignore */ }
  }
});

test('agy-gateway exposes dashboard contracts, separate ports, persistence, replay, streaming, blocklist, and rate limit', { skip: !hasBin() }, async () => {
  const dir = makeTempDir('agy-gw-contract-');
  const proxyPort = await getFreePort();
  let apiPort = await getFreePort();
  while (apiPort === proxyPort) apiPort = await getFreePort();
  const generationBase = `http://127.0.0.1:${proxyPort}`;
  const apiBase = `http://127.0.0.1:${apiPort}`;
  const token = 'tok-contract-0123456789abcdef0123456789';
  const pass = 'pass-contract-0123456789abcdef0123456789';
  const today = new Date().toISOString().slice(0, 10);
  const seenBodies = [];
  let child = null;
  let mock = null;
  try {
    mock = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c.toString('utf8'); });
      req.on('end', () => {
        const body = raw ? JSON.parse(raw) : {};
        seenBodies.push(body);
        if (body.stream) {
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.write('data: {"choices":[{"delta":{"content":"stream "}}]}\n\n');
          res.write('data: {"choices":[{"delta":{"content":"reply"},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":2}}\n\n');
          res.end('data: [DONE]\n\n');
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          choices: [{ message: { content: 'reply from mock', reasoning_content: 'thought from mock' } }],
          usage: { prompt_tokens: 12, completion_tokens: 7 },
        }));
      });
    });
    const mockPort = await listenServer(mock);
    runGw(dir, ['setup', '--non-interactive']);
    runGw(dir, ['config', 'set', 'PROXY_PORT', String(proxyPort)]);
    runGw(dir, ['config', 'set', 'API_PORT', String(apiPort)]);
    runGw(dir, ['config', 'set', 'AG_GATEWAY_TOKEN', token]);
    runGw(dir, ['config', 'set', 'DASHBOARD_PASSWORD', pass]);
    runGw(dir, ['config', 'set', 'PROVIDER_PRIORITY', 'ollama']);
    runGw(dir, ['config', 'set', 'OLLAMA_BASE_URL', `http://127.0.0.1:${mockPort}/v1`]);
    fs.writeFileSync(
      path.join(dir, 'models.json'),
      JSON.stringify({
        _routing_mode: 'priority-chain',
        _provider_models: { demo: { openai: ['gpt-4o'] } },
        _context_windows: { demo: 128000 },
      }),
      'utf8',
    );
    const setEnvLine = (raw, key, line) => {
      const re = new RegExp(`^${key}=.*$`, 'm');
      if (re.test(raw)) return raw.replace(re, () => line);
      return `${raw.trimEnd()}\n${line}\n`;
    };
    const envPath = path.join(dir, '.env');
    let envRaw = fs.readFileSync(envPath, 'utf8');
    envRaw = setEnvLine(envRaw, 'AG_GATEWAY_TOKEN', `AG_GATEWAY_TOKEN=${token} # local token`);
    envRaw = setEnvLine(envRaw, 'DASHBOARD_PASSWORD', `DASHBOARD_PASSWORD="${pass}" # password note`);
    envRaw = setEnvLine(envRaw, 'OAUTH_CLIENT_SECRET', 'OAUTH_CLIENT_SECRET=super-secret-value # inline secret');
    fs.writeFileSync(envPath, envRaw, 'utf8');

    child = spawn(BLOOD_GATEWAY, ['serve'], {
      stdio: 'pipe',
      windowsHide: true,
      env: {
        ...process.env,
        AGY_KIT_GATEWAY_DATA_DIR: dir,
        AG_GATEWAY_ASSETS_DIR: REPO_ROOT,
      },
    });
    await waitForHealth(generationBase);
    await waitForHealth(apiBase);
    const runtime = JSON.parse(fs.readFileSync(path.join(dir, 'runtime.json'), 'utf8'));
    assert.equal(runtime.generationPort, proxyPort);
    assert.equal(runtime.dashboardPort, apiPort);

    const meUnauth = await fetch(`${apiBase}/api/auth/me`);
    assert.equal(meUnauth.status, 401);
    assert.deepEqual(await meUnauth.json(), { authenticated: false, authEnabled: true });
    const loginRes = await fetch(`${apiBase}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: pass }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = (loginRes.headers.get('set-cookie') ?? '').split(';')[0];
    const api = async (endpoint, opts = {}) => {
      const res = await fetch(`${apiBase}${endpoint}`, {
        ...opts,
        headers: { Cookie: cookie, ...(opts.headers || {}) },
      });
      const text = await res.text();
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch { json = text; }
      return { status: res.status, json, text };
    };
    const generate = async (endpoint, payload, extraHeaders = {}) => {
      const res = await fetch(`${generationBase}${endpoint}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}`, ...extraHeaders },
        body: JSON.stringify(payload),
      });
      const text = await res.text();
      return { status: res.status, headers: res.headers, text };
    };

    const providers = await api('/api/providers');
    assert.equal(providers.status, 200);
    assert.ok(Array.isArray(providers.json.providers));
    const ollamaMeta = providers.json.providers.find((p) => p.id === 'ollama');
    assert.ok(ollamaMeta);
    assert.equal(ollamaMeta.baseUrlEnv, 'OLLAMA_BASE_URL');
    assert.equal(typeof ollamaMeta.name, 'string');

    const maskedCfg = await api('/api/config');
    assert.equal(maskedCfg.json.AG_GATEWAY_TOKEN, '********');
    assert.equal(maskedCfg.json.DASHBOARD_PASSWORD, '********');
    assert.equal(maskedCfg.json.OAUTH_CLIENT_SECRET, '********');

    const status = await api('/api/status');
    assert.equal(status.status, 200);
    assert.equal(status.json.apiPort, apiPort);
    assert.equal(status.json.proxyPort, proxyPort);
    assert.equal(status.json.dashboardAuth, true);
    assert.equal(typeof status.json.configured, 'boolean');
    assert.deepEqual(status.json.providerPriority, ['ollama']);
    assert.equal(status.json.env.PROVIDER_PRIORITY, 'ollama');
    assert.ok(Array.isArray(status.json.providers));
    assert.ok(status.json.providers.some((p) => p.id === 'ollama'));
    assert.equal(typeof status.json.kitVersion, 'string');
    assert.equal(typeof status.json.stats, 'object');
    assert.equal(typeof status.json.failover, 'object');
    assert.equal(typeof status.json.compactionEnabled, 'boolean');

    const gen = await generate(
      '/v1beta/models/demo:generateContent',
      { contents: [{ role: 'user', parts: [{ text: 'hello contract' }] }] },
      { 'x-antigravity-conversation-id': 'sess-contract' },
    );
    assert.equal(gen.status, 200, gen.text);
    const genJson = JSON.parse(gen.text);
    assert.equal(genJson.candidates[0].content.parts[0].text, 'reply from mock');
    assert.ok(genJson.candidates[0].content.parts.some((p) => p.thought && p.text === 'thought from mock'));
    assert.equal(seenBodies.length, 1);
    assert.equal(seenBodies[0].messages[0].content, 'hello contract');

    const stats = await api('/api/stats?period=today');
    assert.ok(stats.json.totalRequests >= 1);
    assert.ok(stats.json.totalTokens >= 19);
    const reqs = await api('/api/requests');
    const incoming = reqs.json.find((r) => r.session_id === 'sess-contract' && r.direction === 'incoming');
    const outgoing = reqs.json.find((r) => r.session_id === 'sess-contract' && r.direction === 'outgoing');
    assert.ok(incoming && outgoing);
    assert.equal(outgoing.content, 'reply from mock');

    const costAll = await api('/api/cost?all=1');
    assert.equal(costAll.json.scope, 'all');
    assert.equal(costAll.json.date, null);
    assert.ok(Array.isArray(costAll.json.byDay));
    assert.ok(Array.isArray(costAll.json.byModel));
    assert.ok(Array.isArray(costAll.json.byProvider));
    assert.equal(typeof costAll.json.total.totalRequests, 'number');
    const costDay = await api(`/api/cost?date=${today}`);
    assert.equal(costDay.json.scope, 'day');
    assert.equal(costDay.json.date, today);
    assert.equal(costDay.json.byDay.length, 1);
    assert.equal(costDay.json.byDay[0].key, today);

    const emptyReqSearch = await api('/api/requests/search?q=%20');
    assert.deepEqual(emptyReqSearch.json, { rows: [], total: 0 });
    const emptySearch = await api('/api/search?q=');
    assert.equal(emptySearch.json.requests.total, 0);
    assert.deepEqual(emptySearch.json.requests.rows, []);
    const unified = await api('/api/search?q=demo');
    assert.ok(unified.json.requests.total >= 2);
    assert.ok(Array.isArray(unified.json.requests.rows));
    const p1 = await api('/api/requests/search?q=demo&page=1&per_page=1');
    const p2 = await api('/api/requests/search?q=demo&page=2&per_page=1');
    assert.equal(p1.json.rows.length, 1);
    assert.equal(p2.json.rows.length, 1);
    assert.notEqual(p1.json.rows[0].id, p2.json.rows[0].id);
    assert.ok(p1.json.total >= 2);

    const sessDates = await api('/api/sessions');
    assert.ok(Array.isArray(sessDates.json));
    assert.ok(sessDates.json.some((d) => d.date === today && d.count >= 1));
    const sessList = await api(`/api/sessions?date=${today}`);
    const sess = sessList.json.find((s) => s.file === 'sess-contract');
    assert.ok(sess);
    assert.equal(sess.date, today);
    assert.equal(sess.requestCount, 1);
    assert.ok(Array.isArray(sess.models) && sess.models.includes('demo'));
    assert.ok(sess.duration === null || /^\d+s$/.test(sess.duration));
    assert.equal(sess.sizeBytes, 0);
    assert.equal((await api('/api/sessions/content')).status, 400);
    assert.equal((await api('/api/sessions/requests')).status, 400);
    assert.equal((await api('/api/sessions', { method: 'DELETE' })).status, 400);
    const sessContent = await api('/api/sessions/content?file=sess-contract');
    assert.equal(sessContent.json.file, 'sess-contract');
    assert.equal(sessContent.json.truncated, false);
    assert.ok(sessContent.json.sizeBytes > 0);
    assert.equal(JSON.parse(sessContent.json.content).length, 2);
    const sessReqs = await api('/api/sessions/requests?file=sess-contract');
    assert.equal(sessReqs.json.length, 2);

    const replayMissingId = await api('/api/replay', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(replayMissingId.status, 400);
    assert.equal(replayMissingId.json.error, 'A saved requestId is required');
    const replayMissing = await api('/api/replay', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ requestId: 'no-such-id' }) });
    assert.equal(replayMissing.status, 404);
    assert.match(replayMissing.json.error, /snapshot is unavailable/i);
    const replayBadAlias = await api('/api/replay', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ requestId: incoming.id, model: 'no-alias' }) });
    assert.equal(replayBadAlias.status, 400);
    assert.equal(replayBadAlias.json.error, 'Select a configured model alias');
    const replayNullModel = await api('/api/replay', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ requestId: incoming.id, model: null }) });
    assert.equal(replayNullModel.status, 400);
    const replayOk = await api('/api/replay', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ requestId: incoming.id }) });
    assert.equal(replayOk.status, 200, replayOk.text);
    assert.equal(replayOk.json.ok, true);
    assert.equal(replayOk.json.text, 'reply from mock');
    assert.ok(replayOk.json.response.candidates);
    assert.equal(seenBodies.length, 2);

    const streamGen = await generate(
      '/v1beta/models/demo:streamGenerateContent',
      { contents: [{ role: 'user', parts: [{ text: 'stream contract' }] }] },
      { 'x-antigravity-conversation-id': 'sess-stream' },
    );
    assert.equal(streamGen.status, 200, streamGen.text);
    assert.match(streamGen.headers.get('content-type') ?? '', /text\/event-stream/);
    assert.match(streamGen.text, /^data: /m);
    assert.match(streamGen.text, /stream /);
    assert.match(streamGen.text, /reply/);
    assert.equal(seenBodies[seenBodies.length - 1].stream, true);
    const streamSearch = await api('/api/requests/search?q=stream');
    assert.ok(streamSearch.json.rows.some((r) => r.direction === 'outgoing' && r.content.includes('stream reply')));

    fs.writeFileSync(path.join(dir, 'blocklist.json'), JSON.stringify({ blockedProviders: ['ollama'] }), 'utf8');
    assert.equal((await api('/api/reload', { method: 'POST' })).status, 200);
    const beforeBlocked = seenBodies.length;
    const blockedGen = await generate('/v1beta/models/demo:generateContent', { contents: [{ role: 'user', parts: [{ text: 'blocked' }] }] });
    assert.equal(blockedGen.status, 403);
    assert.equal(seenBodies.length, beforeBlocked);
    fs.writeFileSync(path.join(dir, 'blocklist.json'), '{}', 'utf8');
    assert.equal((await api('/api/reload', { method: 'POST' })).status, 200);

    const rateCfg = await api('/api/config', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ RATE_LIMIT_GLOBAL: '1', RATE_LIMIT_PROVIDER: '1', RATE_LIMIT_WINDOW_MS: '60000' }),
    });
    assert.equal(rateCfg.status, 200);
    const firstAllowed = await generate('/v1beta/models/demo:generateContent', { contents: [{ role: 'user', parts: [{ text: 'limit one' }] }] });
    assert.equal(firstAllowed.status, 200, firstAllowed.text);
    const secondLimited = await generate('/v1beta/models/demo:generateContent', { contents: [{ role: 'user', parts: [{ text: 'limit two' }] }] });
    assert.equal(secondLimited.status, 429);
    assert.match(JSON.parse(secondLimited.text).error, /rate limit/i);
    const rateState = await api('/api/rate-limit');
    assert.equal(rateState.json.globalMax, 1);
    assert.equal(rateState.json.providerMax, 1);
    assert.equal(rateState.json.windowMs, 60000);
    assert.ok(rateState.json.globalCount >= 1);
    assert.equal((await api('/api/rate-limit/reset', { method: 'POST' })).status, 200);

    assert.equal((await api('/api/sessions?file=sess-contract', { method: 'DELETE' })).status, 200);
    assert.equal((await api('/api/sessions/requests?file=sess-contract')).json.length, 0);

    const stopRes = await fetch(`${apiBase}/admin/shutdown`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(stopRes.status, 200);
    const exitInfo = await waitForExit(child);
    assert.equal(exitInfo.code, 0);
    child = null;
  } finally {
    if (child) {
      child.kill('SIGKILL');
      await waitForExit(child).catch(() => {});
    }
    if (mock) {
      if (typeof mock.closeAllConnections === 'function') mock.closeAllConnections();
      await new Promise((resolve) => mock.close(() => resolve()));
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch { /* ignore */ }
  }
});

test('agy-gateway validates ports, guards non-loopback binding, honors AG_GATEWAY_REMOTE, and binds IPv6', { skip: !hasBin() }, async () => {
  const dir = makeTempDir('agy-gw-bind-');
  const token = 'tok-bind-0123456789abcdef0123456789';
  const children = [];
  const startChild = (port, extraEnv) => {
    const child = spawn(BLOOD_GATEWAY, ['serve'], {
      stdio: 'pipe',
      windowsHide: true,
      env: {
        ...process.env,
        AGY_KIT_GATEWAY_DATA_DIR: dir,
        AG_GATEWAY_ASSETS_DIR: REPO_ROOT,
        PROXY_PORT: String(port),
        API_PORT: String(port),
        ...extraEnv,
      },
    });
    children.push(child);
    return child;
  };
  try {
    runGw(dir, ['setup', '--non-interactive']);
    runGw(dir, ['config', 'set', 'AG_GATEWAY_TOKEN', token]);
    const badPort = runGwAllowFail(dir, ['serve'], { PROXY_PORT: 'not-a-port' });
    assert.equal(badPort.status, 1);
    assert.match(`${badPort.stdout}${badPort.stderr}`, /Invalid listening port/);

    const port = await getFreePort();
    const denied = runGwAllowFail(dir, ['serve'], {
      PROXY_PORT: String(port),
      API_PORT: String(port),
      AG_GATEWAY_HOST: '0.0.0.0',
    });
    assert.equal(denied.status, 1);
    assert.match(`${denied.stdout}${denied.stderr}`, /Non-loopback binding requires AG_GATEWAY_REMOTE=true/);
    assert.equal(fs.existsSync(path.join(dir, 'runtime.json')), false);

    const remote = startChild(port, { AG_GATEWAY_HOST: '0.0.0.0', AG_GATEWAY_REMOTE: 'true' });
    await waitForHealth(`http://127.0.0.1:${port}`);
    const remoteMarker = JSON.parse(fs.readFileSync(path.join(dir, 'runtime.json'), 'utf8'));
    assert.equal(remoteMarker.host, '0.0.0.0');
    assert.equal(remoteMarker.generationPort, port);
    const stopRemote = await fetch(`http://127.0.0.1:${port}/admin/shutdown`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(stopRemote.status, 200);
    const remoteExit = await waitForExit(remote);
    assert.equal(remoteExit.code, 0);

    const v6Port = await getFreePort();
    const v6 = startChild(v6Port, { AG_GATEWAY_HOST: '::1' });
    const v6Health = await waitForHealth(`http://[::1]:${v6Port}`);
    assert.equal(v6Health.status, 'ok');
    const v6Marker = JSON.parse(fs.readFileSync(path.join(dir, 'runtime.json'), 'utf8'));
    assert.equal(v6Marker.host, '::1');
    assert.equal(v6Marker.dashboardPort, v6Port);
    const stopV6 = await fetch(`http://[::1]:${v6Port}/admin/shutdown`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(stopV6.status, 200);
    const v6Exit = await waitForExit(v6);
    assert.equal(v6Exit.code, 0);
  } finally {
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
        await waitForExit(child).catch(() => {});
      }
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch { /* ignore */ }
  }
});
