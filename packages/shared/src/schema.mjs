// >>> rust-anything: schema-rs is on. `rust-anything disable ../../../rust/schema-rs` removes this block.
// @ts-ignore
const __rustAnything_schema_rs = ((p) => p && p.env.RUST_ANYTHING_MODE !== 'old' && p.env.RUST_ANYTHING_UNIT_SCHEMA !== 'original' && (() => { try { const m = p.getBuiltinModule('node:module'); const at = p.getBuiltinModule('node:path').join(import.meta.dirname, "../../../rust/schema-rs/index.cjs"); return m.createRequire(at)(at) } catch (e) { if (p.env.RUST_ANYTHING_MODE === 'new') throw e } })())(globalThis.process)
// @ts-ignore
if (__rustAnything_schema_rs) { isSafeKey = __rustAnything_schema_rs.isSafeKey; hasUnsafeKey = __rustAnything_schema_rs.hasUnsafeKey; validateHttpUrl = __rustAnything_schema_rs.validateHttpUrl; validateProviderConfig = __rustAnything_schema_rs.validateProviderConfig; validateCustomModelRecord = __rustAnything_schema_rs.validateCustomModelRecord; validateKitConfig = __rustAnything_schema_rs.validateKitConfig; validateGatewayModelsMap = __rustAnything_schema_rs.validateGatewayModelsMap }
// <<< rust-anything: schema-rs
export const UNSAFE_OBJECT_KEYS = Object.freeze(['__proto__', 'constructor', 'prototype']);
const UNSAFE_KEY_SET = new Set(UNSAFE_OBJECT_KEYS);

export function isSafeKey(key) {
  return typeof key === 'string' && key.length > 0 && !UNSAFE_KEY_SET.has(key);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function hasUnsafeKey(value, { recursive = false } = {}) {
  if (Array.isArray(value)) {
    return recursive && value.some((item) => hasUnsafeKey(item, { recursive: true }));
  }
  if (!isPlainObject(value)) return false;
  for (const key of Object.keys(value)) {
    if (UNSAFE_KEY_SET.has(key)) return true;
    if (recursive && (isPlainObject(value[key]) || Array.isArray(value[key])) && hasUnsafeKey(value[key], { recursive: true })) {
      return true;
    }
  }
  return false;
}

export function validateHttpUrl(value, { allowLocal = true, allowEmbeddedCredentials = false } = {}) {
  if (typeof value !== 'string' || !value.trim()) {
    return { ok: false, code: 'required', errors: ['URL is required'], value: null };
  }
  let url;
  try {
    url = new URL(value.trim());
  } catch (err) {
    return { ok: false, code: 'invalid', errors: [`Invalid URL: ${err?.message || 'parse failed'}`], value: null };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, code: 'protocol', errors: ['URL must use http or https'], value: null };
  }
  if (!allowEmbeddedCredentials && (url.username || url.password)) {
    return { ok: false, code: 'embedded-credentials', errors: ['URL must not embed credentials'], value: null };
  }
  const normalizedHost = url.hostname.replace(/^\[|\]$/g, '');
  if (!allowLocal && /^(localhost|127\.0\.0\.1|::1|0\.0\.0\.0)$/i.test(normalizedHost)) {
    return { ok: false, code: 'local-disallowed', errors: ['Local URLs are not allowed'], value: null };
  }
  return { ok: true, code: null, errors: [], value: url.toString() };
}

export function validateProviderConfig(input) {
  const errors = [];
  if (!isPlainObject(input)) return { ok: false, errors: ['Provider config must be an object'], value: null };
  if (hasUnsafeKey(input)) errors.push('Provider config contains unsafe keys');
  const id = String(input.id || '').trim();
  if (!id || !isSafeKey(id)) errors.push('id is required');
  const apiFormat = String(input.apiFormat || input.protocol || 'openai').trim();
  const endpoint = input.chatEndpoint || input.baseUrl || input.defaultUrl;
  const urlResult = validateHttpUrl(endpoint);
  if (!urlResult.ok) errors.push(...urlResult.errors.map((e) => `endpoint: ${e}`));
  if (input.apiKey !== undefined && typeof input.apiKey !== 'string') errors.push('apiKey must be a string');
  return {
    ok: errors.length === 0,
    errors,
    value: { id, name: String(input.name || id), apiFormat, baseUrl: urlResult.value || '', chatEndpoint: urlResult.value || '' },
  };
}

export function validateCustomModelRecord(input) {
  if (!isPlainObject(input)) return { ok: false, errors: ['Model record must be an object'], value: null };
  const errors = [];
  if (hasUnsafeKey(input)) errors.push('Model record contains unsafe keys');
  const id = String(input.id || '').trim();
  const provider = String(input.provider || '').trim();
  const modelId = String(input.modelId || input.externalModelName || '').trim();
  if (!id || !isSafeKey(id)) errors.push('id is required');
  if (!provider || !isSafeKey(provider)) errors.push('provider is required');
  if (!modelId) errors.push('modelId is required');
  const urlResult = validateHttpUrl(input.apiUrl || input.baseUrl);
  if (!urlResult.ok) errors.push(...urlResult.errors.map((e) => `apiUrl: ${e}`));
  if (input.customHeaders !== undefined && !isPlainObject(input.customHeaders)) errors.push('customHeaders must be an object');
  if (input.customHeaders && hasUnsafeKey(input.customHeaders)) errors.push('customHeaders contains unsafe keys');
  return {
    ok: errors.length === 0,
    errors,
    value: {
      id,
      name: String(input.name || modelId),
      provider,
      apiFormat: String(input.apiFormat || 'openai'),
      apiUrl: urlResult.value || '',
      modelId,
      enabled: input.enabled !== false,
      customHeaders: input.customHeaders || {},
    },
  };
}

export function validateKitConfig(input) {
  if (!isPlainObject(input)) return { ok: false, errors: ['Kit config must be an object'], value: null };
  const errors = [];
  if (hasUnsafeKey(input, { recursive: true })) errors.push('Kit config contains unsafe keys');
  if (input.schema !== undefined && input.schema !== 1) errors.push('Unsupported kit config schema');
  if (input.providers !== undefined && !Array.isArray(input.providers)) errors.push('providers must be an array');
  if (input.pricingOverrides !== undefined && !isPlainObject(input.pricingOverrides)) errors.push('pricingOverrides must be an object');
  return {
    ok: errors.length === 0,
    errors,
    value: { schema: 1, providers: input.providers || [], pricingOverrides: input.pricingOverrides || {} },
  };
}

export function validateGatewayModelsMap(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: ['Model configuration must be an object'], value: null };
  }
  if (hasUnsafeKey(input, { recursive: true })) {
    return { ok: false, errors: ['Model configuration contains unsafe keys'], value: null };
  }
  if (input._routing_mode !== undefined && !['priority-chain', 'per-model-per-provider'].includes(input._routing_mode)) {
    return { ok: false, errors: ['Invalid routing mode'], value: null };
  }
  if (input._provider_models !== undefined) {
    if (!input._provider_models || typeof input._provider_models !== 'object' || Array.isArray(input._provider_models)) {
      return { ok: false, errors: ['Provider model map must be an object'], value: null };
    }
    for (const routes of Object.values(input._provider_models)) {
      if (!routes || typeof routes !== 'object' || Array.isArray(routes)) {
        return { ok: false, errors: ['Every model needs a provider map'], value: null };
      }
      for (const model of Object.values(routes)) {
        if (typeof model === 'string' && model.trim()) continue;
        if (Array.isArray(model) && model.length && model.every((v) => typeof v === 'string' && v.trim())) continue;
        return { ok: false, errors: ['Provider routes must contain a model name or a nonempty fallback list'], value: null };
      }
    }
  }
  if (input._compaction_threshold !== undefined && (!Number.isFinite(input._compaction_threshold) || input._compaction_threshold <= 0 || input._compaction_threshold >= 1)) {
    return { ok: false, errors: ['Compaction threshold must be between 0 and 1'], value: null };
  }
  if (input._compaction_tail_turns !== undefined && (!Number.isInteger(input._compaction_tail_turns) || input._compaction_tail_turns < 1)) {
    return { ok: false, errors: ['Compaction must retain at least one turn'], value: null };
  }
  if (input._context_windows !== undefined && (!input._context_windows || typeof input._context_windows !== 'object' || Array.isArray(input._context_windows) || Object.values(input._context_windows).some((v) => !Number.isInteger(v) || v < 256))) {
    return { ok: false, errors: ['Context windows must contain positive token limits (at least 256)'], value: null };
  }
  if (input._model_capabilities !== undefined) {
    if (!input._model_capabilities || typeof input._model_capabilities !== 'object' || Array.isArray(input._model_capabilities)) {
      return { ok: false, errors: ['Model capabilities must be an alias map'], value: null };
    }
    for (const capabilities of Object.values(input._model_capabilities)) {
      if (!capabilities || typeof capabilities !== 'object' || Array.isArray(capabilities)) {
        return { ok: false, errors: ['Model capabilities must contain objects'], value: null };
      }
      for (const key of ['supportsVision', 'supportsThinking']) {
        if (capabilities[key] !== undefined && typeof capabilities[key] !== 'boolean') {
          return { ok: false, errors: [`${key} must be a boolean`], value: null };
        }
      }
    }
  }
  return { ok: true, errors: [], value: input };
}
