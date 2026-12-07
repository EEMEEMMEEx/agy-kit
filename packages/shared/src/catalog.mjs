import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { atomicWriteFileSync } from './fs-resilience.mjs';
import { gatewayDataDir, kitPaths } from './paths.mjs';

export const UNIFIED_PROVIDERS = Object.freeze([
  { id: 'openai', label: 'OpenAI', apiFormat: 'openai', defaultUrl: 'https://api.openai.com/v1/chat/completions', keyRequired: true, defaultPricing: { input: 2.5, output: 10 } },
  { id: 'anthropic', label: 'Anthropic', apiFormat: 'anthropic', defaultUrl: 'https://api.anthropic.com/v1/messages', keyRequired: true, defaultPricing: { input: 3, output: 15 } },
  { id: 'google', label: 'Google Gemini', apiFormat: 'google', defaultUrl: 'https://generativelanguage.googleapis.com/v1beta', keyRequired: true, defaultPricing: { input: 1.25, output: 5 } },
  { id: 'openrouter', label: 'OpenRouter', apiFormat: 'openai', defaultUrl: 'https://openrouter.ai/api/v1/chat/completions', keyRequired: true, defaultPricing: { input: 0.5, output: 1.5 } },
  { id: 'nvidia', label: 'NVIDIA NIM', apiFormat: 'openai', defaultUrl: 'https://integrate.api.nvidia.com/v1/chat/completions', keyRequired: true, defaultPricing: { input: 2.5, output: 20 } },
  { id: 'groq', label: 'Groq', apiFormat: 'openai', defaultUrl: 'https://api.groq.com/openai/v1/chat/completions', keyRequired: true, defaultPricing: { input: 0.2, output: 0.2 } },
  { id: 'deepseek', label: 'DeepSeek', apiFormat: 'openai', defaultUrl: 'https://api.deepseek.com/v1/chat/completions', keyRequired: true, defaultPricing: { input: 0.27, output: 1.1 } },
  { id: 'mistral', label: 'Mistral', apiFormat: 'openai', defaultUrl: 'https://api.mistral.ai/v1/chat/completions', keyRequired: true, defaultPricing: { input: 2, output: 6 } },
  { id: 'xai', label: 'xAI', apiFormat: 'openai', defaultUrl: 'https://api.x.ai/v1/chat/completions', keyRequired: true, defaultPricing: { input: 3, output: 15 } },
  { id: 'together', label: 'Together AI', apiFormat: 'openai', defaultUrl: 'https://api.together.ai/v1/chat/completions', keyRequired: true, defaultPricing: { input: 0.6, output: 1.8 } },
  { id: 'fireworks', label: 'Fireworks AI', apiFormat: 'openai', defaultUrl: 'https://api.fireworks.ai/inference/v1/chat/completions', keyRequired: true, defaultPricing: { input: 0.6, output: 1.8 } },
  { id: 'zen', label: 'OpenCode Zen', apiFormat: 'openai', defaultUrl: 'https://opencode.ai/zen/v1/chat/completions', keyRequired: false, defaultPricing: { input: 3, output: 15 } },
  { id: 'opencode-go', label: 'OpenCode Go', apiFormat: 'openai', defaultUrl: 'https://opencode.ai/inference/go/openai/v1/chat/completions', keyRequired: true, defaultPricing: { input: 0, output: 0 } },
  { id: 'ollama', label: 'Ollama (Local)', apiFormat: 'openai', defaultUrl: 'http://127.0.0.1:11434/v1/chat/completions', keyRequired: false, defaultPricing: { input: 0, output: 0 } },
  { id: 'vllm', label: 'vLLM (Local)', apiFormat: 'openai', defaultUrl: 'http://127.0.0.1:8000/v1/chat/completions', keyRequired: false, defaultPricing: { input: 0, output: 0 } },
]);

export const MODEL_PRICING_BASELINE = Object.freeze({
  'gemini-4-carbon': { input: 2, output: 10, cache: 0.1 },
  'gemini-4-argon': { input: 2, output: 10, cache: 0.1 },
  'gemini-4-neon': { input: 3, output: 15, cache: 0.15 },
  'gemini-4-hydrogen': { input: 1.5, output: 7.5, cache: 0.075 },
  'claude-opus-5-5': { input: 4, output: 20, cache: 0.2 },
  'claude-sonnet-5-5': { input: 2, output: 10, cache: 0.1 },
});

function stripParenthesized(text) {
  let out = '';
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') {
      depth++;
    } else if (ch === ')' && depth > 0) {
      depth--;
    } else if (depth === 0) {
      out += ch;
    }
  }
  return out;
}

export function normalizeModelKey(label) {
  return stripParenthesized(String(label || '').toLowerCase())
    .trim()
    .replace(/\s+/g, '-')
    .replace(/(claude-(?:opus|sonnet|haiku)-\d+)\.(\d+)/, '$1-$2');
}

export function getUnifiedProvider(id) {
  const key = String(id || '').trim().toLowerCase();
  return UNIFIED_PROVIDERS.find((p) => p.id === key) || null;
}

export function resolveUnifiedPricing({ model = '', provider = '', overrides = {} } = {}) {
  const modelKey = normalizeModelKey(model);
  const providerKey = String(provider || '').trim().toLowerCase();

  if (modelKey && overrides?.[modelKey]) {
    return { source: 'user-override', model: modelKey, provider: providerKey || null, ...overrides[modelKey] };
  }
  if (modelKey && MODEL_PRICING_BASELINE[modelKey]) {
    return { source: 'model-baseline', model: modelKey, provider: providerKey || 'google', ...MODEL_PRICING_BASELINE[modelKey] };
  }
  const matchedPrefix = Object.keys(MODEL_PRICING_BASELINE)
    .sort((a, b) => b.length - a.length)
    .find((k) => modelKey.startsWith(`${k}-`));
  if (matchedPrefix) {
    return { source: 'model-baseline', model: matchedPrefix, provider: providerKey || 'google', ...MODEL_PRICING_BASELINE[matchedPrefix] };
  }
  const preset = getUnifiedProvider(providerKey);
  if (preset) {
    return { source: 'provider-default', model: modelKey || 'default', provider: preset.id, ...preset.defaultPricing };
  }
  return null;
}

function readJsonSafe(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export function kitConfigPath(options = {}) {
  return path.join(kitPaths(options).pluginDataDir, 'kit-config.json');
}

export function readKitConfig(options = {}) {
  const filePath = kitConfigPath(options);
  const raw = readJsonSafe(filePath, null);
  return {
    schema: 1,
    providers: Array.isArray(raw?.providers) ? raw.providers : [],
    pricingOverrides: raw?.pricingOverrides && typeof raw.pricingOverrides === 'object' ? raw.pricingOverrides : {},
  };
}

export function writeKitConfig(config, options = {}) {
  const filePath = kitConfigPath(options);
  const normalized = {
    schema: 1,
    providers: Array.isArray(config?.providers) ? config.providers : [],
    pricingOverrides: config?.pricingOverrides && typeof config.pricingOverrides === 'object' ? config.pricingOverrides : {},
  };
  atomicWriteFileSync(filePath, `${JSON.stringify(normalized, null, 2)}\n`);
  return { filePath, config: normalized };
}

export function syncKitConfigToTargets({
  home = os.homedir(),
  platform = process.platform,
  env = process.env,
  dryRun = false,
} = {}) {
  const opts = { home, platform, env };
  const config = readKitConfig(opts);
  const kit = kitPaths(opts);
  const gwDir = gatewayDataDir(opts);

  const gatewayPricingPath = path.join(gwDir, 'pricing.json');
  const pluginProvidersPath = path.join(kit.pluginDataDir, 'ai-providers.json');

  // 1. Merge unified provider defaults + user pricing overrides into gateway pricing.json
  const existingGatewayPricing = readJsonSafe(gatewayPricingPath, { $meta: { autoFree: true } });
  const nextGatewayPricing = { ...existingGatewayPricing, $meta: { autoFree: true, ...(existingGatewayPricing?.$meta || {}) } };
  for (const preset of UNIFIED_PROVIDERS) {
    if (!nextGatewayPricing[preset.id]) {
      nextGatewayPricing[preset.id] = { default: { ...preset.defaultPricing } };
    }
  }
  for (const [modelKey, rate] of Object.entries(config.pricingOverrides)) {
    const providerId = String(rate?.provider || 'custom').trim().toLowerCase();
    nextGatewayPricing[providerId] = {
      ...(nextGatewayPricing[providerId] || {}),
      [modelKey]: { input: Number(rate.input || 0), output: Number(rate.output || 0) },
    };
  }

  // 2. Merge configured providers into plugin ai-providers.json without clobbering existing providers
  const existingPluginProviders = readJsonSafe(pluginProvidersPath, { providers: [] });
  const existingList = Array.isArray(existingPluginProviders?.providers) ? existingPluginProviders.providers : [];
  const mergedById = new Map(existingList.map((p) => [p.id, p]));
  for (const p of config.providers) {
    if (!p?.id) continue;
    const preset = getUnifiedProvider(p.id);
    mergedById.set(p.id, {
      ...(mergedById.get(p.id) || {}),
      id: p.id,
      name: p.name || preset?.label || p.id,
      protocol: p.protocol || preset?.apiFormat || 'openai',
      baseUrl: p.baseUrl || preset?.defaultUrl || '',
      models: Array.isArray(p.models) ? p.models : [],
      ...(p.apiKey ? { apiKey: p.apiKey } : {}),
    });
  }
  const nextPluginProviders = { ...existingPluginProviders, providers: Array.from(mergedById.values()) };

  if (!dryRun) {
    atomicWriteFileSync(gatewayPricingPath, `${JSON.stringify(nextGatewayPricing, null, 2)}\n`);
    atomicWriteFileSync(pluginProvidersPath, `${JSON.stringify(nextPluginProviders, null, 2)}\n`);
  }

  return {
    ok: true,
    dryRun,
    gatewayPricingPath,
    pluginProvidersPath,
    providerCount: nextPluginProviders.providers.length,
    pricingOverrideCount: Object.keys(config.pricingOverrides).length,
  };
}
