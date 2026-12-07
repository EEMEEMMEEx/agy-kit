import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { atomicWriteFile } from './atomic-fs.mjs';

const ALLOWED_FORMATS = new Set(['openai', 'anthropic', 'google']);

export function resolveKitDataDir({ dataDir = '', env = process.env } = {}) {
  if (dataDir) return dataDir;
  const appData = env.ANTIGRAVITY_APP_DATA_DIR || join(homedir(), '.gemini', 'antigravity');
  return join(appData, 'plugin_data', 'agy-kit');
}

export function maskApiKey(key) {
  const s = String(key || '').trim();
  if (!s) return '';
  if (s.length <= 8) return '****';
  return `${s.slice(0, 4)}...${s.slice(-4)}`;
}

function modelsFilePath(options = {}) {
  return join(resolveKitDataDir(options), 'kit-custom-models.json');
}

function readRawModels(options = {}) {
  const file = modelsFilePath(options);
  if (!existsSync(file)) return [];
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return Array.isArray(parsed?.models) ? parsed.models : [];
  } catch {
    return [];
  }
}

function saveRawModels(models, options = {}) {
  const dir = resolveKitDataDir(options);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'kit-custom-models.json');
  atomicWriteFile(file, `${JSON.stringify({ schema: 1, models }, null, 2)}\n`);
  return file;
}

function sanitizeModelPublic(model) {
  return {
    id: model.id,
    name: model.name,
    provider: model.provider,
    apiFormat: model.apiFormat,
    apiUrl: model.apiUrl,
    modelId: model.modelId,
    hasApiKey: Boolean(model.apiKey),
    apiKeyPreview: maskApiKey(model.apiKey),
    enabled: model.enabled !== false,
    updatedAt: model.updatedAt || null,
  };
}

function validateHttpUrl(rawUrl) {
  const value = String(rawUrl || '').trim();
  if (!value) throw new Error('API URL is required');
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('Invalid API URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('API URL must use http:// or https://');
  }
  return parsed.toString();
}

export function listCustomModels(options = {}) {
  return readRawModels(options).map(sanitizeModelPublic);
}

export function upsertCustomModel(input = {}, options = {}) {
  const name = String(input.name || '').trim();
  const provider = String(input.provider || 'custom').trim().toLowerCase();
  const apiFormat = String(input.apiFormat || 'openai').trim().toLowerCase();
  const modelId = String(input.modelId || '').trim();
  if (!name) throw new Error('Model name is required');
  if (!modelId) throw new Error('Model ID is required');
  if (!ALLOWED_FORMATS.has(apiFormat)) {
    throw new Error(`Unsupported apiFormat: ${apiFormat}`);
  }
  const apiUrl = validateHttpUrl(input.apiUrl);

  const existing = readRawModels(options);
  const id = String(input.id || '').trim() || `cm_${randomUUID().slice(0, 8)}`;
  const idx = existing.findIndex((m) => m.id === id);
  const prev = idx >= 0 ? existing[idx] : null;
  const incomingKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';

  const record = {
    id,
    name,
    provider,
    apiFormat,
    apiUrl,
    modelId,
    apiKey: incomingKey || prev?.apiKey || '',
    enabled: input.enabled !== false,
    updatedAt: new Date().toISOString(),
  };

  if (idx >= 0) existing[idx] = record;
  else existing.push(record);

  saveRawModels(existing, options);
  return sanitizeModelPublic(record);
}

export function deleteCustomModel(id, options = {}) {
  const targetId = String(id || '').trim();
  if (!targetId) return { ok: false, deleted: false };
  const existing = readRawModels(options);
  const next = existing.filter((m) => m.id !== targetId);
  const deleted = next.length !== existing.length;
  if (deleted) {
    saveRawModels(next, options);
  }
  return { ok: true, deleted, id: targetId };
}

export async function testCustomModel(input = {}, { dataDir = '', env = process.env, fetcher = globalThis.fetch } = {}) {
  const existing = readRawModels({ dataDir, env });
  const stored = input.id ? existing.find((m) => m.id === input.id) : null;
  const apiFormat = String(input.apiFormat || stored?.apiFormat || 'openai').trim().toLowerCase();
  const apiUrl = validateHttpUrl(input.apiUrl || stored?.apiUrl || '');
  const modelId = String(input.modelId || stored?.modelId || '').trim();
  const apiKey = String(input.apiKey || '').trim() || stored?.apiKey || '';

  const headers = { 'Content-Type': 'application/json' };
  let body = null;
  let method = 'POST';

  if (apiFormat === 'anthropic') {
    if (apiKey) headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
    body = JSON.stringify({
      model: modelId || 'claude-sonnet-5-5',
      max_tokens: 1,
      messages: [{ role: 'user', content: 'ping' }],
    });
  } else if (apiFormat === 'google') {
    if (apiKey) headers['x-goog-api-key'] = apiKey;
    method = 'GET';
  } else {
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    body = JSON.stringify({
      model: modelId || 'gpt-4o-mini',
      max_tokens: 1,
      messages: [{ role: 'user', content: 'ping' }],
    });
  }

  const startedAt = Date.now();
  try {
    const res = await fetcher(apiUrl, {
      method,
      headers,
      ...(body ? { body } : {}),
      signal: AbortSignal.timeout(6000),
    });
    const latencyMs = Date.now() - startedAt;
    return {
      ok: res.ok,
      status: res.status,
      latencyMs,
      message: res.ok ? `Connected (HTTP ${res.status})` : `Endpoint returned HTTP ${res.status}`,
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      latencyMs: Date.now() - startedAt,
      message: error?.message || 'Connection failed',
    };
  }
}

export async function getKitAccountsQuota({
  dataDir = '',
  env = process.env,
  gatewayUrl = '',
  fetcher = globalThis.fetch,
} = {}) {
  const gwPort = Number(env.API_PORT || env.AG_GATEWAY_PORT || 51000);
  const gwBase = gatewayUrl || `http://127.0.0.1:${gwPort}`;

  // 1. Try local accounts snapshot file if present
  const localFile = join(resolveKitDataDir({ dataDir, env }), 'kit-accounts.json');
  if (existsSync(localFile)) {
    try {
      const parsed = JSON.parse(readFileSync(localFile, 'utf8'));
      const accounts = Array.isArray(parsed?.accounts) ? parsed.accounts : [];
      return {
        ok: true,
        source: 'local',
        updatedAt: parsed?.updatedAt || new Date().toISOString(),
        accounts: accounts.map(normalizeAccountRow),
      };
    } catch {}
  }

  // 2. Fallback: probe local Gateway /api/accounts if reachable
  try {
    const res = await fetcher(`${gwBase}/api/accounts`, {
      signal: AbortSignal.timeout(800),
    });
    if (res.ok) {
      const data = await res.json();
      const rows = Array.isArray(data?.accounts) ? data.accounts : Array.isArray(data) ? data : [];
      return {
        ok: true,
        source: 'gateway',
        updatedAt: new Date().toISOString(),
        accounts: rows.map(normalizeAccountRow),
      };
    }
  } catch {}

  return {
    ok: true,
    source: 'empty',
    updatedAt: new Date().toISOString(),
    accounts: [],
  };
}

function normalizeAccountRow(row = {}) {
  const used = Number(row.quotaUsed ?? row.used ?? 0) || 0;
  const limit = Number(row.quotaLimit ?? row.limit ?? 0) || 0;
  const pct =
    typeof row.quotaPct === 'number'
      ? Math.max(0, Math.min(100, Math.round(row.quotaPct)))
      : limit > 0
        ? Math.max(0, Math.min(100, Math.round((used / limit) * 100)))
        : 0;
  return {
    id: String(row.id || row.email || 'account'),
    label: String(row.label || row.email || row.id || 'Account'),
    provider: String(row.provider || 'google'),
    status: String(row.status || 'active'),
    quotaUsed: used,
    quotaLimit: limit,
    quotaPct: pct,
    resetAt: row.resetAt || null,
  };
}
