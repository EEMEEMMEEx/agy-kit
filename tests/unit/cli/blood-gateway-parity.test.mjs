import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const REPO_ROOT = path.resolve(
  path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')),
  '../../..',
);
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

    // Decision 1 boundary: upstream HTTPS forwarding returns 501
    const genRes = await fetch(`${baseUrl}/v1beta/models/demo:generateContent`, { method: 'POST' });
    assert.equal(genRes.status, 501);
    const genBody = await genRes.json();
    assert.match(genBody.error, /Decision 1/);

    // Static assets served with expected MIME types
    const cssRes = await fetch(`${baseUrl}/dashboard.css`);
    assert.equal(cssRes.status, 200);
    assert.match(cssRes.headers.get('content-type') ?? '', /text\/css/);
    const idxRes = await fetch(`${baseUrl}/`);
    assert.equal(idxRes.status, 200);
    assert.match(idxRes.headers.get('content-type') ?? '', /text\/html/);

    // Auth flow (bad login -> 401, good login -> HttpOnly cookie -> /api/auth/me)
    assert.equal((await fetch(`${baseUrl}/api/stats`)).status, 401);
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

    const cfg = await (await fetch(`${baseUrl}/api/config`, { headers: { Cookie: cookieHeader } })).json();
    assert.equal(cfg.AG_GATEWAY_TOKEN, '********');
    assert.equal(cfg.DASHBOARD_PASSWORD, '********');

    // Read/mutate Node-seeded SQLite rows via Blood HTTP API
    const stats = await (await fetch(`${baseUrl}/api/stats`, { headers: { Cookie: cookieHeader } })).json();
    assert.equal(stats.totalRequests, 1);
    assert.equal(stats.totalTokens, 150);

    // Real UTC wall clock check (bsqlite clock must NOT stay frozen at 2026-12-15)
    const todayStats = await (await fetch(`${baseUrl}/api/stats?period=today`, { headers: { Cookie: cookieHeader } })).json();
    assert.equal(todayStats.totalRequests, 1);
    assert.equal(todayStats.totalTokens, 150);

    // Additional control-plane routes (/api/auth/disable, /api/failover/clear, /api/search, /api/events)
    assert.equal((await fetch(`${baseUrl}/api/auth/disable`, { method: 'POST', headers: { Cookie: cookieHeader } })).status, 400);
    assert.equal((await fetch(`${baseUrl}/api/failover/clear`, { method: 'POST', headers: { Cookie: cookieHeader } })).status, 200);
    const unified = await (await fetch(`${baseUrl}/api/search?q=reply`, { headers: { Cookie: cookieHeader } })).json();
    assert.equal(unified.requests.total, 1);
    const eventsSnap = await (await fetch(`${baseUrl}/api/events`, { headers: { Cookie: cookieHeader } })).json();
    assert.equal(eventsSnap.ok, true);
    assert.equal(eventsSnap.engine, 'blood');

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
        headers: { 'content-type': 'application/json' },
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
    assert.equal(search.items[0].resolved_model, 'gpt-4o');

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
