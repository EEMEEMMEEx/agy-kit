import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { atomicWriteFile } from './atomic-fs.mjs';
import { validateHttpUrl as sharedValidateHttpUrl } from './shared-providers.mjs';
import {
  createFileModelStore,
  isMaskedSecret,
  maskApiKey,
  toPluginPublicModel,
} from './shared-model-store.mjs';

export { maskApiKey };

const ALLOWED_FORMATS = new Set(['openai', 'anthropic', 'google']);

export function resolveKitDataDir({ dataDir = '', env = process.env } = {}) {
  if (dataDir) return dataDir;
  const appData = env.ANTIGRAVITY_APP_DATA_DIR || join(homedir(), '.gemini', 'antigravity');
  return join(appData, 'plugin_data', 'agy-kit');
}

function modelsFilePath(options = {}) {
  return join(resolveKitDataDir(options), 'kit-custom-models.json');
}

function getModelStore(options = {}) {
  return createFileModelStore({
    filePath: modelsFilePath(options),
    atomicWrite: atomicWriteFile,
    schemaVersion: 1,
  });
}

function validateHttpUrl(rawUrl) {
  const result = sharedValidateHttpUrl(rawUrl, { allowEmbeddedCredentials: false });
  if (!result.ok) {
    if (result.code === 'required') throw new Error('API URL is required');
    if (result.code === 'protocol') throw new Error('API URL must use http:// or https://');
    if (result.code === 'embedded-credentials') throw new Error('API URL must not embed credentials');
    throw new Error('Invalid API URL');
  }
  return result.value;
}

export function listCustomModels(options = {}) {
  try {
    return getModelStore(options).read().map(toPluginPublicModel);
  } catch {
    return [];
  }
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

  const store = getModelStore(options);
  const id = String(input.id || '').trim() || `cm_${randomUUID().slice(0, 8)}`;
  const incomingKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';

  const saved = store.upsert({
    id,
    name,
    provider,
    apiFormat,
    apiUrl,
    modelId,
    apiKey: incomingKey && !isMaskedSecret(incomingKey) ? incomingKey : '',
    enabled: input.enabled !== false,
    updatedAt: new Date().toISOString(),
  });

  return toPluginPublicModel(saved);
}

export function deleteCustomModel(id, options = {}) {
  const targetId = String(id || '').trim();
  if (!targetId) return { ok: false, deleted: false };
  const store = getModelStore(options);
  const exists = Boolean(store.findById(targetId));
  if (exists) {
    store.remove(targetId);
  }
  return { ok: true, deleted: exists, id: targetId };
}

export async function testCustomModel(input = {}, { dataDir = '', env = process.env, fetcher = globalThis.fetch } = {}) {
  const store = getModelStore({ dataDir, env });
  const stored = input.id ? store.findById(input.id) : null;
  const apiFormat = String(input.apiFormat || stored?.apiFormat || 'openai').trim().toLowerCase();
  const apiUrl = validateHttpUrl(input.apiUrl || stored?.apiUrl || '');
  const modelId = String(input.modelId || stored?.modelId || '').trim();
  const rawIncomingKey = String(input.apiKey || '').trim();
  const apiKey = rawIncomingKey && !isMaskedSecret(rawIncomingKey) ? rawIncomingKey : stored?.apiKey || '';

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
