// >>> rust-anything: providers-rs is on. `rust-anything disable ../../../rust/providers-rs` removes this block.
// @ts-ignore
const __rustAnything_providers_rs = ((p) => p && p.env.RUST_ANYTHING_MODE !== 'old' && p.env.RUST_ANYTHING_UNIT_PROVIDERS !== 'original' && (() => { try { const m = p.getBuiltinModule('node:module'); const at = p.getBuiltinModule('node:path').join(import.meta.dirname, "../../../rust/providers-rs/index.cjs"); return m.createRequire(at)(at) } catch (e) { if (p.env.RUST_ANYTHING_MODE === 'new') throw e } })())(globalThis.process)
// @ts-ignore
if (__rustAnything_providers_rs) { normalizeModelKey = __rustAnything_providers_rs.normalizeModelKey; getUnifiedProvider = __rustAnything_providers_rs.getUnifiedProvider; getProviderPreset = __rustAnything_providers_rs.getProviderPreset; resolveUnifiedPricing = __rustAnything_providers_rs.resolveUnifiedPricing }
// <<< rust-anything: providers-rs
function envKeyFor(id, keyRequired) {
  if (!keyRequired) return '';
  return `${String(id).toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_API_KEY`;
}

function baseUrlEnvFor(id) {
  return `${id === 'zen' ? 'OPENCODE' : String(id).toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_BASE_URL`;
}

function deriveBaseUrl(endpoint) {
  if (!endpoint) return '';
  try {
    const url = new URL(endpoint);
    const cleaned = url.pathname.replace(/\/(?:chat\/completions|messages)\/?$/, '');
    url.pathname = cleaned || '/';
    url.search = '';
    url.hash = '';
    return url.toString().replace(/\/$/, '');
  } catch {
    return '';
  }
}

function defineProvider({
  id,
  label,
  name = label,
  apiFormat = 'openai',
  defaultUrl = '',
  chatEndpoint = defaultUrl,
  baseUrl = deriveBaseUrl(defaultUrl),
  keyRequired = true,
  envKey = envKeyFor(id, keyRequired),
  baseUrlEnv = baseUrlEnvFor(id),
  apiKeyAliases,
  capabilities,
  defaultPricing = { input: 0, output: 0 },
  gatewayOrder = null,
  unifiedDefaultUrl = null,
}) {
  return Object.freeze({
    id,
    label,
    name,
    apiFormat,
    adapterType: apiFormat,
    defaultUrl,
    chatEndpoint,
    baseUrl,
    keyRequired,
    envKey,
    baseUrlEnv,
    ...(apiKeyAliases ? { apiKeyAliases: Object.freeze([...apiKeyAliases]) } : {}),
    ...(capabilities ? { capabilities: Object.freeze({ ...capabilities }) } : {}),
    defaultPricing: Object.freeze({ ...defaultPricing }),
    gatewayBuiltin: gatewayOrder !== null,
    gatewayOrder,
    unifiedDefaultUrl,
  });
}

// Canonical superset of all providers across Patcher (37), Gateway (23 builtins), and Shared pricing (15).
export const PROVIDER_CATALOG = Object.freeze([
  defineProvider({
    id: 'openai',
    label: 'OpenAI',
    defaultUrl: 'https://api.openai.com/v1/chat/completions',
    baseUrl: 'https://api.openai.com/v1',
    capabilities: { supportsReasoning: true, supportsImages: true, supportsSystemMessages: true },
    defaultPricing: { input: 2.5, output: 10 },
    gatewayOrder: 1,
    unifiedDefaultUrl: 'https://api.openai.com/v1/chat/completions',
  }),
  defineProvider({
    id: 'anthropic',
    label: 'Anthropic',
    apiFormat: 'anthropic',
    defaultUrl: 'https://api.anthropic.com/v1/messages',
    baseUrl: 'https://api.anthropic.com/v1',
    capabilities: { supportsReasoning: true, supportsImages: true, supportsSystemMessages: true },
    defaultPricing: { input: 3, output: 15 },
    gatewayOrder: 2,
    unifiedDefaultUrl: 'https://api.anthropic.com/v1/messages',
  }),
  defineProvider({
    id: 'google',
    label: 'Google Gemini',
    apiFormat: 'google',
    defaultUrl: 'https://generativelanguage.googleapis.com/v1beta',
    baseUrl: 'https://generativelanguage.googleapis.com',
    capabilities: { supportsReasoning: false, supportsImages: true, supportsSystemMessages: true },
    defaultPricing: { input: 1.25, output: 5 },
    gatewayOrder: 3,
    unifiedDefaultUrl: 'https://generativelanguage.googleapis.com/v1beta',
  }),
  defineProvider({
    id: 'google-cloudcode',
    label: 'Google Cloud Code account pool',
    apiFormat: 'google',
    defaultUrl: 'https://daily-cloudcode-pa.googleapis.com',
    baseUrl: 'https://daily-cloudcode-pa.googleapis.com',
    keyRequired: false,
  }),
  defineProvider({
    id: 'openrouter',
    label: 'OpenRouter',
    defaultUrl: 'https://openrouter.ai/api/v1/chat/completions',
    baseUrl: 'https://openrouter.ai/api/v1',
    capabilities: { supportsReasoning: true, supportsImages: true },
    defaultPricing: { input: 0.5, output: 1.5 },
    gatewayOrder: 5,
    unifiedDefaultUrl: 'https://openrouter.ai/api/v1/chat/completions',
  }),
  defineProvider({
    id: 'workers-ai',
    label: 'Cloudflare Workers AI',
    defaultUrl: 'https://api.cloudflare.com/client/v4/accounts/ACCOUNT_ID/ai/v1/chat/completions',
    baseUrl: 'https://api.cloudflare.com/client/v4/accounts/ACCOUNT_ID/ai/v1',
    gatewayOrder: 23,
  }),
  defineProvider({
    id: 'together',
    label: 'Together AI',
    defaultUrl: 'https://api.together.ai/v1/chat/completions',
    baseUrl: 'https://api.together.ai/v1',
    defaultPricing: { input: 0.6, output: 1.8 },
    gatewayOrder: 12,
    unifiedDefaultUrl: 'https://api.together.ai/v1/chat/completions',
  }),
  defineProvider({
    id: 'huggingface',
    label: 'Hugging Face Inference Providers',
    defaultUrl: 'https://router.huggingface.co/v1/chat/completions',
    baseUrl: 'https://router.huggingface.co/v1',
    apiKeyAliases: ['HF_TOKEN'],
    gatewayOrder: 13,
  }),
  defineProvider({
    id: 'sambanova',
    label: 'SambaNova',
    defaultUrl: 'https://api.sambanova.ai/v1/chat/completions',
    baseUrl: 'https://api.sambanova.ai/v1',
    gatewayOrder: 14,
  }),
  defineProvider({
    id: 'siliconflow',
    label: 'SiliconFlow (International)',
    name: 'SiliconFlow',
    defaultUrl: 'https://api.siliconflow.com/v1/chat/completions',
    baseUrl: 'https://api.siliconflow.com/v1',
    gatewayOrder: 15,
  }),
  defineProvider({
    id: 'novita',
    label: 'Novita AI',
    defaultUrl: 'https://api.novita.ai/openai/v1/chat/completions',
    baseUrl: 'https://api.novita.ai/openai/v1',
    gatewayOrder: 16,
  }),
  defineProvider({
    id: 'dashscope',
    label: 'Alibaba Cloud Model Studio (International)',
    defaultUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    gatewayOrder: 17,
  }),
  defineProvider({
    id: 'deepseek',
    label: 'DeepSeek',
    defaultUrl: 'https://api.deepseek.com/v1/chat/completions',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultPricing: { input: 0.27, output: 1.1 },
    gatewayOrder: 18,
    unifiedDefaultUrl: 'https://api.deepseek.com/v1/chat/completions',
  }),
  defineProvider({
    id: 'kimi',
    label: 'Moonshot / Kimi',
    defaultUrl: 'https://api.moonshot.ai/v1/chat/completions',
    baseUrl: 'https://api.moonshot.ai/v1',
  }),
  defineProvider({
    id: 'fireworks',
    label: 'Fireworks AI',
    defaultUrl: 'https://api.fireworks.ai/inference/v1/chat/completions',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    defaultPricing: { input: 0.6, output: 1.8 },
    gatewayOrder: 22,
    unifiedDefaultUrl: 'https://api.fireworks.ai/inference/v1/chat/completions',
  }),
  defineProvider({
    id: 'groq',
    label: 'Groq',
    defaultUrl: 'https://api.groq.com/openai/v1/chat/completions',
    baseUrl: 'https://api.groq.com/openai/v1',
    capabilities: { supportsReasoning: false, supportsImages: false },
    defaultPricing: { input: 0.2, output: 0.2 },
    gatewayOrder: 6,
    unifiedDefaultUrl: 'https://api.groq.com/openai/v1/chat/completions',
  }),
  defineProvider({
    id: 'mistral',
    label: 'Mistral',
    name: 'Mistral AI',
    defaultUrl: 'https://api.mistral.ai/v1/chat/completions',
    baseUrl: 'https://api.mistral.ai/v1',
    defaultPricing: { input: 2, output: 6 },
    gatewayOrder: 19,
    unifiedDefaultUrl: 'https://api.mistral.ai/v1/chat/completions',
  }),
  defineProvider({
    id: 'codestral',
    label: 'Codestral',
    defaultUrl: 'https://codestral.mistral.ai/v1/chat/completions',
    baseUrl: 'https://codestral.mistral.ai/v1',
  }),
  defineProvider({
    id: 'cerebras',
    label: 'Cerebras',
    defaultUrl: 'https://api.cerebras.ai/v1/chat/completions',
    baseUrl: 'https://api.cerebras.ai/v1',
    gatewayOrder: 21,
  }),
  defineProvider({
    id: 'nvidia',
    label: 'NVIDIA NIM',
    defaultUrl: 'https://integrate.api.nvidia.com/v1/chat/completions',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    capabilities: { supportsReasoning: true, supportsImages: true },
    defaultPricing: { input: 2.5, output: 20 },
    gatewayOrder: 4,
    unifiedDefaultUrl: 'https://integrate.api.nvidia.com/v1/chat/completions',
  }),
  defineProvider({
    id: 'minimax',
    label: 'MiniMax',
    apiFormat: 'anthropic',
    defaultUrl: 'https://api.minimax.io/anthropic/v1/messages',
    baseUrl: 'https://api.minimax.io/anthropic/v1',
  }),
  defineProvider({
    id: 'opencode',
    label: 'OpenCode',
    defaultUrl: 'https://opencode.ai/inference/openai/v1/chat/completions',
    baseUrl: 'https://opencode.ai/inference/openai/v1',
    keyRequired: false,
  }),
  defineProvider({
    id: 'zen',
    label: 'OpenCode Zen',
    name: 'Zen (OpenCode)',
    defaultUrl: 'https://opencode.ai/zen/v1/chat/completions',
    baseUrl: 'https://opencode.ai/zen/v1',
    keyRequired: false,
    envKey: 'OPENCODE_API_KEY',
    baseUrlEnv: 'OPENCODE_BASE_URL',
    capabilities: { supportsReasoning: true, supportsImages: false },
    defaultPricing: { input: 3, output: 15 },
    gatewayOrder: 7,
    unifiedDefaultUrl: 'https://opencode.ai/zen/v1/chat/completions',
  }),
  defineProvider({
    id: 'opencode-go',
    label: 'OpenCode Go',
    defaultUrl: 'https://opencode.ai/inference/go/openai/v1/chat/completions',
    baseUrl: 'https://opencode.ai/zen/go/v1',
    envKey: 'OPENCODE_GO_API_KEY',
    capabilities: { supportsReasoning: true, supportsImages: false },
    defaultPricing: { input: 0, output: 0 },
    gatewayOrder: 8,
    unifiedDefaultUrl: 'https://opencode.ai/inference/go/openai/v1/chat/completions',
  }),
  defineProvider({
    id: 'wafer',
    label: 'Wafer (custom endpoint)',
    apiFormat: 'anthropic',
    defaultUrl: '',
    baseUrl: '',
  }),
  defineProvider({
    id: 'zai',
    label: 'Z.AI',
    apiFormat: 'anthropic',
    defaultUrl: 'https://api.z.ai/api/anthropic/v1/messages',
    baseUrl: 'https://api.z.ai/api/anthropic/v1',
  }),
  defineProvider({
    id: 'xai',
    label: 'xAI',
    defaultUrl: 'https://api.x.ai/v1/chat/completions',
    baseUrl: 'https://api.x.ai/v1',
    defaultPricing: { input: 3, output: 15 },
    gatewayOrder: 20,
    unifiedDefaultUrl: 'https://api.x.ai/v1/chat/completions',
  }),
  defineProvider({
    id: 'ollama',
    label: 'Ollama',
    name: 'Ollama (Local)',
    defaultUrl: 'http://localhost:11434/v1/chat/completions',
    baseUrl: 'http://localhost:11434',
    keyRequired: false,
    capabilities: { supportsReasoning: false, supportsImages: true },
    defaultPricing: { input: 0, output: 0 },
    gatewayOrder: 9,
    unifiedDefaultUrl: 'http://127.0.0.1:11434/v1/chat/completions',
  }),
  defineProvider({
    id: 'lmstudio',
    label: 'LM Studio',
    name: 'LM Studio (Local)',
    defaultUrl: 'http://localhost:1234/v1/chat/completions',
    baseUrl: 'http://localhost:1234',
    keyRequired: false,
    capabilities: { supportsReasoning: false, supportsImages: true },
    gatewayOrder: 11,
  }),
  defineProvider({
    id: 'llamacpp',
    label: 'llama.cpp',
    defaultUrl: 'http://localhost:8080/v1/chat/completions',
    baseUrl: 'http://localhost:8080',
    keyRequired: false,
  }),
  defineProvider({
    id: 'vllm',
    label: 'vLLM',
    name: 'vLLM (Local)',
    defaultUrl: 'http://localhost:8000/v1/chat/completions',
    baseUrl: 'http://localhost:8000',
    keyRequired: false,
    capabilities: { supportsReasoning: false, supportsImages: true },
    defaultPricing: { input: 0, output: 0 },
    gatewayOrder: 10,
    unifiedDefaultUrl: 'http://127.0.0.1:8000/v1/chat/completions',
  }),
  defineProvider({
    id: 'localai',
    label: 'LocalAI',
    defaultUrl: 'http://localhost:8080/v1/chat/completions',
    baseUrl: 'http://localhost:8080',
    keyRequired: false,
  }),
  defineProvider({
    id: 'tabby',
    label: 'TabbyAPI',
    defaultUrl: 'http://localhost:5000/v1/chat/completions',
    baseUrl: 'http://localhost:5000',
    keyRequired: false,
  }),
  defineProvider({
    id: 'textgen',
    label: 'Text Generation WebUI',
    defaultUrl: 'http://localhost:5000/v1/chat/completions',
    baseUrl: 'http://localhost:5000',
    keyRequired: false,
  }),
  defineProvider({
    id: 'litellm',
    label: 'LiteLLM',
    defaultUrl: 'http://localhost:4000/v1/chat/completions',
    baseUrl: 'http://localhost:4000',
    keyRequired: false,
  }),
  defineProvider({
    id: 'aphrodite',
    label: 'Aphrodite',
    defaultUrl: 'http://localhost:2242/v1/chat/completions',
    baseUrl: 'http://localhost:2242',
    keyRequired: false,
  }),
  defineProvider({
    id: 'custom',
    label: 'Custom endpoint',
    defaultUrl: '',
    baseUrl: '',
    keyRequired: false,
  }),
]);

export const DEFAULT_PROTOCOL_BASE_URLS = Object.freeze({
  openai: 'https://api.openai.com/v1',
  'openai-responses': 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
});

export const UNIFIED_PROVIDERS = Object.freeze(
  PROVIDER_CATALOG.filter((p) => p.unifiedDefaultUrl !== null).map((p) =>
    Object.freeze({
      id: p.id,
      label: p.name,
      apiFormat: p.apiFormat,
      defaultUrl: p.unifiedDefaultUrl,
      keyRequired: p.keyRequired,
      defaultPricing: p.defaultPricing,
    }),
  ),
);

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
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    else if (depth === 0) out += ch;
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

export function getProviderPreset(id) {
  const key = String(id || '').trim().toLowerCase();
  return PROVIDER_CATALOG.find((p) => p.id === key) || null;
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
