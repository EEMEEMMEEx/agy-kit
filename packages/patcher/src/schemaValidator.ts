// >>> rust-anything: schemavalidator-rs is on. `rust-anything disable ../../../rust/schemavalidator-rs` removes this block.
const __rustAnything_schemavalidator_rs = ((p) => p && p.env.RUST_ANYTHING_MODE !== 'old' && p.env.RUST_ANYTHING_UNIT_SCHEMAVALIDATOR !== 'original' && (() => { try { const m = p.getBuiltinModule('node:module') as { createRequire: (p: string) => NodeRequire }; const at = (p.getBuiltinModule('node:path') as { join: (...a: string[]) => string }).join(__dirname, '../../../rust/schemavalidator-rs/index.cjs'); return m.createRequire(at)(at); } catch (e) { if (p.env.RUST_ANYTHING_MODE === 'new') throw e; } })())(globalThis.process);
// @ts-expect-error rust-anything CJS/Vitest live binding reassignment
if (__rustAnything_schemavalidator_rs) { validateCustomModel = __rustAnything_schemavalidator_rs.validateCustomModel; }
// <<< rust-anything: schemavalidator-rs
/**
 * Schema Validator Module for Antigravity Proxy
 *
 * Validates API response schemas and data integrity for:
 * - Gemini GenerateContentResponse format
 * - Custom model configuration objects
 * - Streaming chunk structure
 *
 * This module provides runtime validation to catch malformed
 * responses before they reach the frontend, improving stability
 * and preventing cryptic UI errors.
 */

import { PROVIDERS, workersAiAccountPath } from './providers';

interface SharedSchemaRuntime {
  validateHttpUrl: (
    value: unknown,
    options?: { allowLocal?: boolean; allowEmbeddedCredentials?: boolean },
  ) => { ok: boolean; code?: string | null; errors: string[]; value: string | null };
  hasUnsafeKey: (value: unknown, options?: { recursive?: boolean }) => boolean;
}

function loadSharedSchema(): SharedSchemaRuntime {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires, @typescript-eslint/no-require-imports
    const shared = require('./shared') as Partial<SharedSchemaRuntime>;
    if (typeof shared?.validateHttpUrl === 'function' && typeof shared?.hasUnsafeKey === 'function') {
      return shared as SharedSchemaRuntime;
    }
  } catch {
    // Fallback when running tests directly from src/ without dist/shared.js adjacent.
  }
  // eslint-disable-next-line @typescript-eslint/no-var-requires, @typescript-eslint/no-require-imports
  return require('@agy-kit/shared/schema') as SharedSchemaRuntime;
}

const sharedSchema = loadSharedSchema();
import { COMPACTION_TOKEN_RESERVE, NATIVE_DEFAULT_CHECKPOINT_THRESHOLD, detectModelCapabilities } from './proxy/modelUtils';

interface ValidationResult {
  valid: boolean;
  error?: string;
}

/**
 * Validates a Gemini candidate object structure.
 */
export function validateCandidate(candidate: unknown): ValidationResult {
  if (!candidate || typeof candidate !== 'object') {
    return { valid: false, error: 'Candidate is null or not an object' };
  }
  const c = candidate as Record<string, unknown>;
  if (!c.content || typeof c.content !== 'object') {
    return { valid: false, error: 'Candidate missing content object' };
  }
  const content = c.content as Record<string, unknown>;
  if (!Array.isArray(content.parts)) {
    return { valid: false, error: 'Candidate content.parts is not an array' };
  }
  if (content.role && content.role !== 'model') {
    return { valid: false, error: `Unexpected candidate role: ${content.role}` };
  }
  if (c.finishReason && typeof c.finishReason !== 'string') {
    return { valid: false, error: 'finishReason must be a string' };
  }
  return { valid: true };
}

/**
 * Validates a Gemini GenerateContentResponse structure (top-level).
 */
export function validateGenerateContentResponse(response: unknown): ValidationResult {
  if (!response || typeof response !== 'object') {
    return { valid: false, error: 'Response is null or not an object' };
  }
  const r = response as Record<string, unknown>;
  if (!Array.isArray(r.candidates)) {
    return { valid: false, error: 'Response candidates is not an array' };
  }
  if (r.candidates.length === 0) {
    return { valid: false, error: 'Response has no candidates' };
  }
  for (let i = 0; i < r.candidates.length; i++) {
    const candidateResult = validateCandidate(r.candidates[i]);
    if (!candidateResult.valid) {
      return { valid: false, error: `Candidate[${i}]: ${candidateResult.error}` };
    }
  }
  return { valid: true };
}

/**
 * Validates a Cloud Code envelope (wrapper with response, traceId, metadata).
 */
export function validateCloudCodeEnvelope(envelope: unknown): ValidationResult {
  if (!envelope || typeof envelope !== 'object') {
    return { valid: false, error: 'Envelope is null or not an object' };
  }
  const e = envelope as Record<string, unknown>;
  if (!e.response || typeof e.response !== 'object') {
    return { valid: false, error: 'Envelope missing response object' };
  }
  return validateGenerateContentResponse(e.response);
}

const REQUIRED_CUSTOM_MODEL_FIELDS = ['name', 'provider', 'apiUrl'] as const;
const VALID_PROVIDER_IDS = PROVIDERS.map((provider) => provider.id);
const VALID_PROVIDER_ID_SET = new Set(VALID_PROVIDER_IDS);
const VALID_API_FORMATS = new Set(['openai', 'anthropic', 'google']);
const BOOLEAN_MODEL_FIELDS = ['enabled', 'rawUrl', 'gateway', 'supportsVision', 'supportsThinking', 'encryptedHeaders', 'encryptedGoogleAccounts'] as const;
const REASONING_EFFORT_FIELDS = ['reasoningEffort', 'compactionReasoningEffort'] as const;
const VALID_REASONING_EFFORTS = new Set(['none', 'minimal', 'low', 'medium', 'high', 'xhigh']);
const INTEGER_MODEL_FIELDS = ['contextWindow', 'maxOutputTokens', 'thinkingBudget', 'timeout', 'idleTimeout', 'retryBudgetMs', 'maxRetries'] as const;
const DURATION_LIMIT_FIELDS = new Set(['timeout', 'idleTimeout', 'retryBudgetMs']);
const HEADER_NAME_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const RESERVED_HEADER_RE = /^(host|content-length|connection|transfer-encoding)$/i;
const HEADER_NEWLINE_RE = /[\r\n]/;
const RESERVED_EXTRA_BODY_KEYS = new Set(['model', 'messages', 'contents', 'system', 'systemInstruction', 'tools', 'stream']);
const GOOGLE_ACCOUNT_STRING_FIELDS = ['label', 'email', 'refreshToken', 'accessToken', 'clientId', 'clientSecret', 'project'] as const;

function validateCustomModelCore(model: unknown): ValidationResult {
  if (!model || typeof model !== 'object') {
    return { valid: false, error: 'Model is null or not an object' };
  }

  const m = model as Record<string, unknown>;
  for (const field of REQUIRED_CUSTOM_MODEL_FIELDS) {
    if (!m[field] || typeof m[field] !== 'string') {
      return { valid: false, error: `Missing or invalid required field: ${field}` };
    }
  }

  const name = m.name as string;
  // Validate model name format: should start with "models/" or be a valid path
  if (!name.startsWith('models/') && !name.includes('/')) {
    return { valid: false, error: 'Model name must start with "models/"' };
  }

  const provider = m.provider as string;
  // Validate provider is one of the supported types
  if (!VALID_PROVIDER_ID_SET.has(provider)) {
    return { valid: false, error: `Unsupported provider: ${provider}. Must be one of: ${VALID_PROVIDER_IDS.join(', ')}` };
  }

  const apiUrl = m.apiUrl as string;
  // Validate API URL format via @agy-kit/shared/schema
  const urlCheck = sharedSchema.validateHttpUrl(apiUrl, { allowEmbeddedCredentials: false });
  if (!urlCheck.ok) {
    if (urlCheck.code === 'protocol') {
      return { valid: false, error: 'API URL must use http or https protocol' };
    }
    if (urlCheck.code === 'embedded-credentials') {
      return {
        valid: false,
        error: 'Use the API key or custom headers field instead of embedding credentials in the API URL',
      };
    }
    return { valid: false, error: `Invalid API URL: ${urlCheck.errors[0] || 'invalid format'}` };
  }
  try {
    if (workersAiAccountPath(apiUrl, provider) && m.apiFormat !== undefined && m.apiFormat !== 'openai') {
      return { valid: false, error: 'Cloudflare Workers AI requires the OpenAI compatible API format' };
    }
  } catch (e) {
    return { valid: false, error: `Invalid API URL: ${(e as Error).message}` };
  }
  if (sharedSchema.hasUnsafeKey(m, { recursive: true })) {
    return { valid: false, error: 'Model contains unsafe keys' };
  }

  // Validate optional fields
  if (m.externalModelName && typeof m.externalModelName !== 'string') {
    return { valid: false, error: 'externalModelName must be a string' };
  }
  if (m.displayName && typeof m.displayName !== 'string') {
    return { valid: false, error: 'displayName must be a string' };
  }
  if (m.apiKey && typeof m.apiKey !== 'string') {
    return { valid: false, error: 'apiKey must be a string' };
  }
  if (m.allowUnauthorized !== undefined && typeof m.allowUnauthorized !== 'boolean') {
    return { valid: false, error: 'allowUnauthorized must be a boolean' };
  }

  if (m.apiFormat !== undefined && !VALID_API_FORMATS.has(m.apiFormat as string)) {
    return { valid: false, error: 'apiFormat must be openai, anthropic or google' };
  }
  if (m.provider === 'google-cloudcode' && m.apiFormat !== undefined && m.apiFormat !== 'google') return { valid: false, error: 'Google Cloud Code requires the google API format' };
  for (const field of BOOLEAN_MODEL_FIELDS) {
    if (m[field] !== undefined && typeof m[field] !== 'boolean') return { valid: false, error: `${field} must be a boolean` };
  }
  for (const field of REASONING_EFFORT_FIELDS) {
    if (m[field] !== undefined && !VALID_REASONING_EFFORTS.has(m[field] as string)) {
      return { valid: false, error: `Invalid ${field}` };
    }
  }
  for (const field of INTEGER_MODEL_FIELDS) {
    const value = m[field];
    const minimum = field === 'thinkingBudget' || field === 'maxRetries' ? 0 : 1;
    const maximum = field === 'maxRetries' ? 5 : DURATION_LIMIT_FIELDS.has(field) ? 3_600_000 : 1_000_000_000;
    if (value !== undefined && (!Number.isSafeInteger(value) || Number(value) < minimum || Number(value) > maximum)) {
      return { valid: false, error: `${field} must be an integer from ${minimum} to ${maximum}` };
    }
  }
  if (m.contextWindow !== undefined && m.maxOutputTokens !== undefined && Number(m.maxOutputTokens) >= Number(m.contextWindow)) {
    return { valid: false, error: 'maxOutputTokens must be smaller than contextWindow' };
  }
  if (m.compactionThresholdPercent !== undefined) {
    if (!Number.isSafeInteger(m.compactionThresholdPercent) || Number(m.compactionThresholdPercent) < 10 || Number(m.compactionThresholdPercent) > 90) {
      return { valid: false, error: 'compactionThresholdPercent must be an integer from 10 to 90' };
    }
    if (m.contextWindow === undefined) {
      return { valid: false, error: 'Set the actual contextWindow before configuring compactionThresholdPercent' };
    }
    const cap = detectModelCapabilities(m as unknown as Parameters<typeof detectModelCapabilities>[0]);
    if (cap.maxTokens - cap.maxOutputTokens - COMPACTION_TOKEN_RESERVE < NATIVE_DEFAULT_CHECKPOINT_THRESHOLD) {
      return { valid: false, error: 'IDE 2.5.5 requires at least 50000 input tokens after reserving the real model output limit and 1024 extra tokens before it can apply a custom compaction threshold; use the actual provider limits or leave the threshold unset' };
    }
    const threshold = Math.min(
      Math.floor(cap.maxTokens * Number(m.compactionThresholdPercent) / 100),
      cap.maxTokens - cap.maxOutputTokens - COMPACTION_TOKEN_RESERVE,
    );
    if (threshold < 1024) {
      return { valid: false, error: 'Compaction needs at least 1024 input tokens after reserving the model output limit and 1024 extra tokens; increase contextWindow or lower maxOutputTokens to the actual provider limit' };
    }
  }
  if (m.fallbackModels !== undefined && (!Array.isArray(m.fallbackModels) || m.fallbackModels.length > 20 || m.fallbackModels.some((value) => typeof value !== 'string' || !value.trim()))) {
    return { valid: false, error: 'fallbackModels must contain up to 20 saved model names' };
  }
  if (m.nativeRoles !== undefined) {
    if (
      !Array.isArray(m.nativeRoles) ||
      m.nativeRoles.length > 2 ||
      m.nativeRoles.some((value) => value !== 'orchestrator' && value !== 'executor') ||
      new Set(m.nativeRoles).size !== m.nativeRoles.length
    ) {
      return { valid: false, error: 'nativeRoles must contain unique values from orchestrator and executor' };
    }
  }
  if (m.circuitBreaker !== undefined) {
    if (!m.circuitBreaker || typeof m.circuitBreaker !== 'object' || Array.isArray(m.circuitBreaker)) return { valid: false, error: 'circuitBreaker must be an object' };
    const options = m.circuitBreaker as Record<string, unknown>;
    if (options.enabled !== undefined && typeof options.enabled !== 'boolean') return { valid: false, error: 'circuitBreaker.enabled must be boolean' };
    for (const field of ['failureThreshold', 'cooldownMs']) {
      if (options[field] !== undefined && (!Number.isSafeInteger(options[field]) || Number(options[field]) < 1 || Number(options[field]) > 3_600_000)) {
        return { valid: false, error: `circuitBreaker.${field} must be a positive integer up to 3600000` };
      }
    }
  }
  if (m.customHeaders !== undefined) {
    if (!m.customHeaders || typeof m.customHeaders !== 'object' || Array.isArray(m.customHeaders)) return { valid: false, error: 'customHeaders must be an object' };
    for (const [key, value] of Object.entries(m.customHeaders)) {
      if (!HEADER_NAME_RE.test(key) || RESERVED_HEADER_RE.test(key) || typeof value !== 'string' || HEADER_NEWLINE_RE.test(value)) {
        return { valid: false, error: 'customHeaders contains a reserved or invalid header' };
      }
    }
  }
  if (m.extraBody !== undefined) {
    if (!m.extraBody || typeof m.extraBody !== 'object' || Array.isArray(m.extraBody)) return { valid: false, error: 'extraBody must be an object' };
    for (const key of Object.keys(m.extraBody)) {
      if (RESERVED_EXTRA_BODY_KEYS.has(key)) return { valid: false, error: `extraBody cannot override ${key}` };
    }
  }
  if (m.systemPrompt !== undefined && (typeof m.systemPrompt !== 'string' || m.systemPrompt.length > 20_000)) {
    return { valid: false, error: 'systemPrompt must be text of at most 20000 characters' };
  }
  if (m.googleProject !== undefined && typeof m.googleProject !== 'string') return { valid: false, error: 'googleProject must be a string' };
  if (m.googleAccounts !== undefined) {
    if (!Array.isArray(m.googleAccounts) || m.googleAccounts.length > 50) return { valid: false, error: 'googleAccounts must be an array with at most 50 accounts' };
    const ids = new Set();
    for (const entry of m.googleAccounts) {
      if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string' || !entry.id.trim() || ids.has(entry.id)) return { valid: false, error: 'Each Google account needs a unique id' };
      ids.add(entry.id);
      for (const field of GOOGLE_ACCOUNT_STRING_FIELDS) {
        if (entry[field] !== undefined && typeof entry[field] !== 'string') return { valid: false, error: `Google account ${field} must be a string` };
      }
      if (entry.authMode !== undefined && !['custom', 'antigravity'].includes(entry.authMode)) return { valid: false, error: 'Google account authMode must be custom or antigravity' };
      if (entry.cloudCodeEndpoint !== undefined && !['https://cloudcode-pa.googleapis.com', 'https://daily-cloudcode-pa.googleapis.com'].includes(entry.cloudCodeEndpoint)) return { valid: false, error: 'Google account cloudCodeEndpoint must be an official Cloud Code origin' };
      if (entry.expiresAt !== undefined && (!Number.isSafeInteger(entry.expiresAt) || entry.expiresAt < 0)) return { valid: false, error: 'Google account expiresAt must be a timestamp in milliseconds' };
      if (entry.enabled !== undefined && typeof entry.enabled !== 'boolean') return { valid: false, error: 'Google account enabled must be a boolean' };
    }
  }
  if (m.googlePool !== undefined) {
    if (!m.googlePool || typeof m.googlePool !== 'object' || Array.isArray(m.googlePool)) return { valid: false, error: 'googlePool must be an object' };
    const options = m.googlePool as Record<string, unknown>;
    if (options.nativeFailoverEnabled !== undefined && typeof options.nativeFailoverEnabled !== 'boolean') return { valid: false, error: 'googlePool.nativeFailoverEnabled must be a boolean' };
    if (options.preferredAccountId !== undefined && (typeof options.preferredAccountId !== 'string' || !options.preferredAccountId.trim() || !Array.isArray(m.googleAccounts) || !m.googleAccounts.some((account) => account.id === options.preferredAccountId))) return { valid: false, error: 'googlePool.preferredAccountId must identify an account in this model' };
    if (options.strategy !== undefined && !['round-robin', 'least-loaded', 'quota', 'adaptive'].includes(options.strategy as string)) return { valid: false, error: 'Invalid Google pool strategy' };
    for (const field of ['maxConcurrency', 'cooldownMs']) {
      const maximum = field === 'maxConcurrency' ? 100 : 3_600_000;
      if (options[field] !== undefined && (!Number.isSafeInteger(options[field]) || Number(options[field]) < 1 || Number(options[field]) > maximum)) return { valid: false, error: `googlePool.${field} must be a positive integer up to ${maximum}` };
    }
  }

  return { valid: true };
}

/**
 * Validates a custom model configuration object.
 */
export function validateCustomModel(model: unknown): ValidationResult {
  return validateCustomModelCore(model);
}

/**
 * Validates an array of custom model configurations.
 */
export function validateCustomModels(models: unknown): ValidationResult {
  if (!Array.isArray(models)) {
    return { valid: false, error: 'Models must be an array' };
  }
  for (let i = 0; i < models.length; i++) {
    const result = validateCustomModelCore(models[i]);
    if (!result.valid) {
      return { valid: false, error: `Model[${i}]: ${result.error}` };
    }
  }
  return { valid: true };
}

/**
 * Validates a Gemini request body (contents, generationConfig, tools, etc.)
 */
export function validateGenerateContentRequest(body: unknown): ValidationResult {
  if (!body || typeof body !== 'object') {
    return { valid: false, error: 'Body is null or not an object' };
  }
  const b = body as Record<string, unknown>;
  if (!Array.isArray(b.contents) || b.contents.length === 0) {
    return { valid: false, error: 'Request must have non-empty contents array' };
  }
  if (b.systemInstruction && typeof b.systemInstruction !== 'object') {
    return { valid: false, error: 'systemInstruction must be an object' };
  }
  if (b.generationConfig && typeof b.generationConfig !== 'object') {
    return { valid: false, error: 'generationConfig must be an object' };
  }
  if (b.tools && !Array.isArray(b.tools)) {
    return { valid: false, error: 'tools must be an array' };
  }
  return { valid: true };
}

/**
 * Validates an OpenAI-style streaming chunk.
 */
export function validateOpenAiChunk(chunk: unknown): ValidationResult {
  if (!chunk || typeof chunk !== 'object') {
    return { valid: false, error: 'Chunk is null or not an object' };
  }
  const c = chunk as Record<string, unknown>;
  if (!Array.isArray(c.choices)) {
    return { valid: false, error: 'Chunk choices is not an array' };
  }
  return { valid: true };
}

/**
 * Validates an Anthropic streaming event.
 */
export function validateAnthropicEvent(event: unknown): ValidationResult {
  if (!event || typeof event !== 'object') {
    return { valid: false, error: 'Event is null or not an object' };
  }
  const e = event as Record<string, unknown>;
  if (!e.type || typeof e.type !== 'string') {
    return { valid: false, error: 'Event missing type field' };
  }
  const validTypes = [
    'message_start',
    'content_block_start',
    'content_block_delta',
    'content_block_stop',
    'message_delta',
    'message_stop',
    'ping',
    'error',
  ];
  if (!validTypes.includes(e.type as string)) {
    return { valid: false, error: `Unknown event type: ${e.type}` };
  }
  return { valid: true };
}
