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
import { classifyBudgetAlert } from './opencode-go-quota.mjs';
import { comparableKey } from './pricing.mjs';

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

function normalizeLedgerLookupKey(raw) {
  const s = String(raw || '').trim();
  return comparableKey(s.replace(/^models\//i, ''));
}

function toFiniteNonNegative(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

export function readModelUsageMap({ appDataDir = '', env = process.env } = {}) {
  const resolvedAppDataDir = appDataDir || env.ANTIGRAVITY_APP_DATA_DIR || join(homedir(), '.gemini', 'antigravity');
  const ledgerPath = join(resolvedAppDataDir, 'usage_ledger.json');
  if (!existsSync(ledgerPath)) return { present: false, byKey: new Map() };
  try {
    const parsed = JSON.parse(readFileSync(ledgerPath, 'utf8'));
    const rawModels = parsed && typeof parsed.models === 'object' && !Array.isArray(parsed.models) ? parsed.models : {};
    const byKey = new Map();
    for (const [rawKey, entry] of Object.entries(rawModels)) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const key = normalizeLedgerLookupKey(rawKey);
      if (!key) continue;
      const cur = byKey.get(key) || {
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        estimatedCostUsd: 0,
        budgetUsd: null,
        budgetExceededCount: 0,
      };
      cur.requests += toFiniteNonNegative(entry.requests);
      cur.inputTokens += toFiniteNonNegative(entry.inputTokens);
      cur.outputTokens += toFiniteNonNegative(entry.outputTokens);
      cur.cachedTokens += toFiniteNonNegative(entry.cachedTokens);
      cur.estimatedCostUsd += toFiniteNonNegative(entry.estimatedCostUsd);
      cur.budgetExceededCount += toFiniteNonNegative(entry.budgetExceededCount);
      if (typeof entry.budgetUsd === 'number' && Number.isFinite(entry.budgetUsd) && entry.budgetUsd > 0) {
        cur.budgetUsd = entry.budgetUsd;
      }
      byKey.set(key, cur);
    }
    return { present: true, byKey };
  } catch {
    return { present: false, byKey: new Map() };
  }
}

export function listCustomModelsWithUsage({ dataDir = '', appDataDir = '', env = process.env } = {}) {
  const models = listCustomModels({ dataDir, env });
  const ledger = readModelUsageMap({ appDataDir, env });
  const enriched = models.map((model) => {
    const candidates = [model.modelId, model.name].map(normalizeLedgerLookupKey).filter(Boolean);
    let matched = null;
    for (const key of candidates) {
      if (ledger.byKey.has(key)) {
        matched = ledger.byKey.get(key);
        break;
      }
    }
    if (!matched) {
      return { ...model, usage: null };
    }
    return {
      ...model,
      usage: {
        requests: matched.requests,
        inputTokens: matched.inputTokens,
        outputTokens: matched.outputTokens,
        cachedTokens: matched.cachedTokens,
        estimatedCostUsd: matched.estimatedCostUsd,
        budgetUsd: matched.budgetUsd,
        budgetExceededCount: matched.budgetExceededCount,
        alertLevel: classifyBudgetAlert(matched.estimatedCostUsd, matched.budgetUsd, matched.budgetExceededCount),
      },
    };
  });
  return { models: enriched, ledgerPresent: ledger.present };
}

export function toggleCustomModel(id, enabled, options = {}) {
  const targetId = String(id || '').trim();
  if (!targetId) throw new Error('Model ID is required');
  const store = getModelStore(options);
  const existing = store.findById(targetId);
  if (!existing) throw new Error(`Model not found: ${targetId}`);
  const saved = store.upsert({
    ...existing,
    apiKey: '',
    enabled: typeof enabled === 'boolean' ? enabled : existing.enabled === false,
    updatedAt: new Date().toISOString(),
  });
  return toPluginPublicModel(saved);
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
