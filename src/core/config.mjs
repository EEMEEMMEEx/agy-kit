import fs from 'node:fs';
import { atomicWriteFileSync } from './atomic-fs.mjs';
import { REDACTED, SENSITIVE_KEY_RE } from './logging.mjs';
import { CONFIG_SCHEMA_VERSION } from './version.mjs';

export const CONFIG_SECTIONS = Object.freeze([
  'plugin',
  'models',
  'routing',
  'gateway',
  'proxy',
  'patch',
  'ui',
]);

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MASKED_SECRET_RE = /^(\[REDACTED\]|\*{3,}|\.{3}.*|.+?(?:\*{3,}|\.{3}).+)$/;

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function createDefaultConfig() {
  return {
    schema: CONFIG_SCHEMA_VERSION,
    plugin: {},
    models: {},
    routing: {},
    gateway: {},
    proxy: {},
    patch: {},
    ui: {},
  };
}

function scanConfigValue(value, pathLabel, errors) {
  if (Array.isArray(value)) {
    value.forEach((item, idx) => scanConfigValue(item, `${pathLabel}[${idx}]`, errors));
    return;
  }
  if (!isPlainObject(value)) return;
  for (const [key, entry] of Object.entries(value)) {
    const childPath = pathLabel ? `${pathLabel}.${key}` : key;
    if (UNSAFE_KEYS.has(key)) {
      errors.push(`Unsafe key "${childPath}" is forbidden`);
      continue;
    }
    if (SENSITIVE_KEY_RE.test(key) && typeof entry === 'string') {
      const trimmed = entry.trim();
      if (trimmed && entry !== REDACTED && !MASKED_SECRET_RE.test(trimmed)) {
        errors.push(`Plaintext secret forbidden at "${childPath}" (store secrets in OS credential vault)`);
      }
    }
    scanConfigValue(entry, childPath, errors);
  }
}

export function validateConfig(input) {
  const errors = [];
  if (!isPlainObject(input)) {
    return { ok: false, errors: ['Config must be a plain JSON object'], value: null };
  }
  scanConfigValue(input, '', errors);
  if (input.schema !== CONFIG_SCHEMA_VERSION) {
    errors.push(`Unsupported config schema: expected ${CONFIG_SCHEMA_VERSION}, got ${String(input.schema)}`);
  }
  const normalized = createDefaultConfig();
  for (const key of Object.keys(input)) {
    if (UNSAFE_KEYS.has(key) || key === 'schema') continue;
    if (!CONFIG_SECTIONS.includes(key)) {
      errors.push(`Unknown top-level config section "${key}"`);
      continue;
    }
    if (!isPlainObject(input[key])) {
      errors.push(`Config section "${key}" must be an object`);
      continue;
    }
    normalized[key] = structuredClone(input[key]);
  }
  return { ok: errors.length === 0, errors, value: errors.length === 0 ? normalized : null };
}

export function loadConfig(configFile, { allowMissing = true } = {}) {
  if (!fs.existsSync(configFile)) {
    if (allowMissing) return createDefaultConfig();
    const err = new Error(`CONFIG_MISSING: ${configFile}`);
    err.code = 'CONFIG_MISSING';
    throw err;
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  } catch (cause) {
    const err = new Error(`CONFIG_CORRUPT: Failed to parse ${configFile}: ${cause.message}`);
    err.code = 'CONFIG_CORRUPT';
    throw err;
  }
  const checked = validateConfig(parsed);
  if (!checked.ok) {
    const err = new Error(`CONFIG_INVALID: ${checked.errors.join('; ')}`);
    err.code = 'CONFIG_INVALID';
    err.errors = checked.errors;
    throw err;
  }
  return checked.value;
}

export function saveConfig(configFile, config) {
  const checked = validateConfig(config);
  if (!checked.ok) {
    const err = new Error(`CONFIG_INVALID: ${checked.errors.join('; ')}`);
    err.code = 'CONFIG_INVALID';
    err.errors = checked.errors;
    throw err;
  }
  atomicWriteFileSync(configFile, `${JSON.stringify(checked.value, null, 2)}\n`, { mode: 0o600 });
  return checked.value;
}
