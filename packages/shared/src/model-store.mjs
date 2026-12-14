// >>> rust-anything: model-store-rs is on. `rust-anything disable ../../../rust/model-store-rs` removes this block.
// @ts-ignore
const __rustAnything_model_store_rs = ((p) => p && p.env.RUST_ANYTHING_MODE !== 'old' && p.env.RUST_ANYTHING_UNIT_MODEL_STORE !== 'original' && (() => { try { const m = p.getBuiltinModule('node:module'); const at = p.getBuiltinModule('node:path').join(import.meta.dirname, "../../../rust/model-store-rs/index.cjs"); return m.createRequire(at)(at) } catch (e) { if (p.env.RUST_ANYTHING_MODE === 'new') throw e } })())(globalThis.process)
// @ts-ignore
if (__rustAnything_model_store_rs) { isMaskedSecret = __rustAnything_model_store_rs.isMaskedSecret; maskApiKey = __rustAnything_model_store_rs.maskApiKey; createCustomModelRecord = __rustAnything_model_store_rs.createCustomModelRecord; redactModelRecord = __rustAnything_model_store_rs.redactModelRecord; toPatcherModelEntry = __rustAnything_model_store_rs.toPatcherModelEntry; fromPatcherModelEntry = __rustAnything_model_store_rs.fromPatcherModelEntry; toPluginModelRecord = __rustAnything_model_store_rs.toPluginModelRecord; toPluginPublicModel = __rustAnything_model_store_rs.toPluginPublicModel; toGatewayProviderRoute = __rustAnything_model_store_rs.toGatewayProviderRoute }
// <<< rust-anything: model-store-rs
import { validateCustomModelRecord } from './schema.mjs';

export const CUSTOM_MODEL_SCHEMA = 2;
export const REDACTED_PLACEHOLDER = '__REDACTED__';
export const MASK_PLACEHOLDER = '********';
const SHORT_MASK = '****';

const PATCHER_KNOWN_KEYS = new Set([
  'id',
  'name',
  'externalModelName',
  'displayName',
  'description',
  'provider',
  'apiFormat',
  'apiUrl',
  'apiKey',
  'enabled',
  'customHeaders',
  'nativeRoles',
  'googleAccounts',
  'updatedAt',
]);

export function isMaskedSecret(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return (
    trimmed === REDACTED_PLACEHOLDER ||
    trimmed === '[redacted]' ||
    trimmed === MASK_PLACEHOLDER ||
    trimmed.startsWith('***') ||
    trimmed.includes('...')
  );
}

export function maskApiKey(apiKey) {
  if (typeof apiKey !== 'string') return '';
  const s = apiKey.trim();
  if (!s) return '';
  if (isMaskedSecret(s)) return s;
  if (s.length <= 8) return SHORT_MASK;
  return `${s.slice(0, 4)}...${s.slice(-4)}`;
}

export function createCustomModelRecord(input) {
  const result = validateCustomModelRecord(input);
  if (!result.ok) throw new Error(`Invalid custom model record: ${result.errors.join('; ')}`);
  const v = result.value;
  return {
    schema: CUSTOM_MODEL_SCHEMA,
    id: v.id,
    name: v.name,
    provider: v.provider,
    apiFormat: v.apiFormat,
    apiUrl: v.apiUrl,
    modelId: v.modelId,
    displayName: input.displayName || v.name,
    ...(typeof input.description === 'string' ? { description: input.description } : {}),
    apiKey: typeof input.apiKey === 'string' ? input.apiKey : '',
    enabled: v.enabled,
    customHeaders: { ...v.customHeaders },
    capabilities: input.capabilities && typeof input.capabilities === 'object' ? { roles: [], ...input.capabilities } : { roles: [] },
    extensions: input.extensions && typeof input.extensions === 'object' ? { ...input.extensions } : {},
    updatedAt: input.updatedAt || new Date().toISOString(),
  };
}

export function redactModelRecord(record, { placeholder = '', redactHeaders = true, redactGoogleAccounts = true } = {}) {
  if (!record || typeof record !== 'object') return record;
  const result = { ...record };
  const hasRealKey = typeof record.apiKey === 'string' && record.apiKey !== '' && record.apiKey !== 'none';
  result.apiKey = hasRealKey ? (placeholder || maskApiKey(record.apiKey)) : '';

  const maskValue = placeholder || MASK_PLACEHOLDER;
  if (redactHeaders && record.customHeaders && typeof record.customHeaders === 'object' && !Array.isArray(record.customHeaders)) {
    result.customHeaders = Object.fromEntries(Object.keys(record.customHeaders).map((key) => [key, maskValue]));
  }
  if (redactGoogleAccounts) {
    if (Array.isArray(record.googleAccounts)) {
      result.googleAccounts = record.googleAccounts.map((account) => {
        if (!account || typeof account !== 'object') return account;
        const masked = { ...account };
        for (const field of ['accessToken', 'refreshToken', 'clientSecret']) {
          if (masked[field]) masked[field] = maskValue;
        }
        return masked;
      });
    }
    if (record.extensions && typeof record.extensions === 'object' && Array.isArray(record.extensions.googleAccounts)) {
      result.extensions = {
        ...record.extensions,
        googleAccounts: record.extensions.googleAccounts.map((account) => {
          if (!account || typeof account !== 'object') return account;
          const masked = { ...account };
          for (const field of ['accessToken', 'refreshToken', 'clientSecret']) {
            if (masked[field]) masked[field] = maskValue;
          }
          return masked;
        }),
      };
    }
  }
  return result;
}

export function toPatcherModelEntry(record) {
  const modelId = String(record.modelId || record.externalModelName || record.name || '').replace(/^models\//, '');
  const patcherName =
    typeof record.extensions?.patcherName === 'string' && record.extensions.patcherName
      ? record.extensions.patcherName
      : String(record.name || '').startsWith('models/')
        ? record.name
        : `models/${modelId}`;
  const extraFields =
    record.extensions?.patcherFields && typeof record.extensions.patcherFields === 'object'
      ? { ...record.extensions.patcherFields }
      : {};
  const entry = {
    ...extraFields,
    name: patcherName,
    externalModelName: modelId,
    provider: record.provider,
    apiFormat: record.apiFormat || 'openai',
    apiUrl: record.apiUrl,
    apiKey: record.apiKey || '',
    enabled: record.enabled !== false,
    customHeaders: record.customHeaders || {},
    nativeRoles: record.capabilities?.roles || [],
    googleAccounts: record.extensions?.googleAccounts || [],
    updatedAt: record.updatedAt || new Date().toISOString(),
  };
  if (record.displayName) entry.displayName = record.displayName;
  if (typeof record.description === 'string') entry.description = record.description;
  return entry;
}

export function fromPatcherModelEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const modelId = String(entry.externalModelName || entry.name || '').replace(/^models\//, '');
  const patcherFields = {};
  for (const [key, value] of Object.entries(entry)) {
    if (!PATCHER_KNOWN_KEYS.has(key)) {
      patcherFields[key] = value;
    }
  }
  const patcherName = typeof entry.name === 'string' && entry.name ? entry.name : `models/${modelId}`;
  return createCustomModelRecord({
    id: entry.id || `${entry.provider || 'custom'}::${modelId}`,
    name: modelId,
    displayName: entry.displayName || modelId,
    ...(typeof entry.description === 'string' ? { description: entry.description } : {}),
    provider: entry.provider || 'custom',
    apiFormat: entry.apiFormat || 'openai',
    apiUrl: entry.apiUrl || '',
    modelId,
    apiKey: entry.apiKey || '',
    enabled: entry.enabled !== false,
    customHeaders: entry.customHeaders || {},
    capabilities: { roles: Array.isArray(entry.nativeRoles) ? [...entry.nativeRoles] : [] },
    extensions: {
      patcherName,
      googleAccounts: Array.isArray(entry.googleAccounts) ? entry.googleAccounts : [],
      ...(Object.keys(patcherFields).length > 0 ? { patcherFields } : {}),
    },
    updatedAt: entry.updatedAt,
  });
}

export function toPluginModelRecord(record) {
  return {
    id: record.id,
    name: record.name,
    provider: record.provider,
    protocol: record.apiFormat || 'openai',
    baseUrl: record.apiUrl,
    apiKey: record.apiKey || '',
    models: [record.modelId],
    modelMeta: { displayName: record.displayName || record.name, capabilities: record.capabilities || {} },
  };
}

export function toPluginPublicModel(record) {
  return {
    id: record.id,
    name: record.name,
    provider: record.provider,
    apiFormat: record.apiFormat || 'openai',
    apiUrl: record.apiUrl,
    modelId: record.modelId,
    hasApiKey: Boolean(record.apiKey),
    apiKeyPreview: maskApiKey(record.apiKey || ''),
    enabled: record.enabled !== false,
    updatedAt: record.updatedAt || null,
  };
}

export function toGatewayProviderRoute(record, { includeApiKey = false } = {}) {
  const route = {
    provider: record.provider,
    model: record.modelId,
    apiFormat: record.apiFormat || 'openai',
    baseUrl: record.apiUrl,
  };
  if (includeApiKey && record.apiKey) {
    route.apiKey = record.apiKey;
  }
  return {
    [`${record.provider}::${record.modelId}`]: route,
  };
}
