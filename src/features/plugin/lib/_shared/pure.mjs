// src/shared/src/generated-version.mjs
var KIT_VERSION = "2.13.0";
var KIT_TAG = `v${KIT_VERSION}`;
function formatUserAgent(component = "agy-kit") {
  const name = String(component || "").trim() || "agy-kit";
  return `${name}/${KIT_VERSION}`;
}

// src/shared/src/design-tokens.mjs
var AGY_KIT_TOKENS = Object.freeze({
  dark: Object.freeze({
    bg: "#000000",
    bgElevated: "#1c1c1e",
    surface: "#1c1c1e",
    surfaceHover: "#262629",
    surface2: "#2c2c2e",
    surface3: "#3a3a3c",
    border: "rgba(84, 84, 88, 0.55)",
    borderStrong: "rgba(142, 142, 147, 0.45)",
    borderControl: "rgba(142, 142, 147, 0.65)",
    borderFocus: "rgba(10, 132, 255, 0.65)",
    focusRing: "#0a84ff",
    focusRingSoft: "rgba(10, 132, 255, 0.28)",
    text: "#f1f5f9",
    textSecondary: "#d1d1d6",
    textMuted: "#94a3b8",
    accent: "#0a84ff",
    accentHover: "#59acff",
    accentDim: "rgba(10, 132, 255, 0.16)",
    accentGlow: "rgba(10, 132, 255, 0.18)",
    accentText: "#59acff",
    accentSolid: "#0974df",
    accentSolidHover: "#1a84ee",
    onAccent: "#ffffff",
    submitInk: "#ffffff",
    redSolidOn: "#1f0a0a",
    inputBg: "#111115",
    popover: "#1c1c1e",
    popoverHover: "#2c2c2e",
    selectBg: "#16161d",
    selectHoverBg: "#2c2c2e",
    selectOptgroupBg: "#111119",
    selectOptionHoverBg: "#2c2c2e",
    selectActiveBg: "#0c3562",
    selectText: "#fafafa",
    gold: "#ff9f0a",
    goldHover: "#fdba74",
    goldDim: "rgba(255, 159, 10, 0.16)",
    success: "#4ade80",
    successDim: "rgba(48, 209, 88, 0.14)",
    warning: "#fdba74",
    warningDim: "rgba(255, 159, 10, 0.14)",
    danger: "#fca5a5",
    dangerDim: "rgba(255, 69, 58, 0.14)",
    info: "#59acff",
    glassBg: "rgba(30, 30, 32, 0.68)",
    glassBorder: "rgba(255, 255, 255, 0.12)",
    glassHighlight: "rgba(255, 255, 255, 0.12)",
    segmentTrack: "rgba(118, 118, 128, 0.24)",
    segmentSelected: "#636366",
    shadow: "0 1px 3px rgba(0, 0, 0, 0.45)",
    shadowLg: "0 20px 52px rgba(0, 0, 0, 0.65)"
  }),
  light: Object.freeze({
    bg: "#f2f2f7",
    bgElevated: "#f2f2f7",
    surface: "#ffffff",
    surfaceHover: "#f5f5f7",
    surface2: "rgba(120, 120, 128, 0.12)",
    surface3: "rgba(120, 120, 128, 0.20)",
    border: "rgba(60, 60, 67, 0.18)",
    borderStrong: "rgba(60, 60, 67, 0.29)",
    borderControl: "rgba(60, 60, 67, 0.48)",
    borderFocus: "rgba(0, 122, 255, 0.55)",
    focusRing: "#007aff",
    focusRingSoft: "rgba(0, 122, 255, 0.24)",
    text: "#000000",
    textSecondary: "#3c3c43",
    textMuted: "#4c4c54",
    accent: "#007aff",
    accentHover: "#0062ce",
    accentDim: "rgba(0, 122, 255, 0.12)",
    accentGlow: "rgba(0, 122, 255, 0.16)",
    accentText: "#0052ad",
    accentSolid: "#0071ec",
    accentSolidHover: "#0062ce",
    onAccent: "#ffffff",
    submitInk: "#ffffff",
    redSolidOn: "#ffffff",
    inputBg: "#ffffff",
    popover: "#ffffff",
    popoverHover: "#f2f2f7",
    selectBg: "#ffffff",
    selectHoverBg: "#f2f2f7",
    selectOptgroupBg: "#f2f2f7",
    selectOptionHoverBg: "#e5e5ea",
    selectActiveBg: "#dcebff",
    selectText: "#000000",
    gold: "#9a3412",
    goldHover: "#7c2d12",
    goldDim: "rgba(255, 149, 0, 0.14)",
    success: "#166534",
    successDim: "rgba(52, 199, 89, 0.14)",
    warning: "#9a3412",
    warningDim: "rgba(255, 149, 0, 0.14)",
    danger: "#b91c1c",
    dangerDim: "rgba(255, 59, 48, 0.12)",
    info: "#0062ce",
    glassBg: "rgba(255, 255, 255, 0.68)",
    glassBorder: "rgba(0, 0, 0, 0.08)",
    glassHighlight: "rgba(255, 255, 255, 0.72)",
    segmentTrack: "rgba(118, 118, 128, 0.12)",
    segmentSelected: "#ffffff",
    shadow: "0 1px 3px rgba(0, 0, 0, 0.06)",
    shadowLg: "0 18px 44px rgba(0, 0, 0, 0.12)"
  }),
  shared: Object.freeze({
    radius: "14px",
    radiusSm: "10px",
    radiusLg: "22px",
    fontSizeXs: "11px",
    fontSizeSm: "12px",
    fontSizeBase: "13px",
    fontSizeMd: "14px",
    fontSizeLg: "16px",
    fontSizeXl: "20px",
    space1: "4px",
    space2: "8px",
    space3: "12px",
    space4: "16px",
    space5: "20px",
    space6: "24px",
    fontSans: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Roboto, 'Helvetica Neue', Arial, system-ui, sans-serif",
    fontMono: "'SF Mono', 'Cascadia Code', 'Fira Code', ui-monospace, Consolas, monospace",
    transitionFast: "150ms cubic-bezier(0.4, 0, 0.2, 1)",
    transitionBase: "200ms cubic-bezier(0.16, 1, 0.3, 1)",
    transitionDashboard: "180ms cubic-bezier(0.4, 0, 0.2, 1)",
    transitionSlow: "280ms cubic-bezier(0.16, 1, 0.3, 1)"
  })
});
function formatTokenVars(prefix, entries) {
  return Object.entries(entries).map(([k, v]) => `  --${prefix}-${k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}: ${v};`).join("\n");
}
function pickPalette(source, includeSelectPopup) {
  const palette = { ...source };
  if (!includeSelectPopup) {
    delete palette.selectBg;
    delete palette.selectHoverBg;
    delete palette.selectOptgroupBg;
    delete palette.selectOptionHoverBg;
    delete palette.selectActiveBg;
    delete palette.selectText;
  }
  return palette;
}
function renderDesignTokensCss({
  prefix = "kit",
  selectorDark = ":root",
  selectorLight = '[data-theme="light"]',
  defaultScheme = "dark",
  includeSelectPopup = true
} = {}) {
  const dark = pickPalette(AGY_KIT_TOKENS.dark, includeSelectPopup);
  const light = pickPalette(AGY_KIT_TOKENS.light, includeSelectPopup);
  if (defaultScheme === "light") {
    const blocks2 = [
      `${selectorLight || ":root"} {`,
      formatTokenVars(prefix, light),
      formatTokenVars(prefix, AGY_KIT_TOKENS.shared),
      "}"
    ];
    if (selectorDark) {
      if (selectorDark.startsWith("@media")) {
        blocks2.push(`${selectorDark} {
  :root {
${formatTokenVars(prefix, dark).replace(/^/gm, "  ")}
  }
}`);
      } else {
        blocks2.push(`${selectorDark} {`, formatTokenVars(prefix, dark), "}");
      }
    }
    return blocks2.join("\n");
  }
  const blocks = [
    `${selectorDark} {`,
    formatTokenVars(prefix, dark),
    formatTokenVars(prefix, AGY_KIT_TOKENS.shared),
    "}"
  ];
  if (selectorLight) {
    blocks.push(`${selectorLight} {`, formatTokenVars(prefix, light), "}");
  }
  return blocks.join("\n");
}

// src/shared/src/providers.mjs
function envKeyFor(id, keyRequired) {
  if (!keyRequired) return "";
  return `${String(id).toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_API_KEY`;
}
function baseUrlEnvFor(id) {
  return `${id === "zen" ? "OPENCODE" : String(id).toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_BASE_URL`;
}
function deriveBaseUrl(endpoint) {
  if (!endpoint) return "";
  try {
    const url = new URL(endpoint);
    const cleaned = url.pathname.replace(/\/(?:chat\/completions|messages)\/?$/, "");
    url.pathname = cleaned || "/";
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return "";
  }
}
function defineProvider({
  id,
  label,
  name = label,
  apiFormat = "openai",
  defaultUrl = "",
  chatEndpoint = defaultUrl,
  baseUrl = deriveBaseUrl(defaultUrl),
  keyRequired = true,
  envKey = envKeyFor(id, keyRequired),
  baseUrlEnv = baseUrlEnvFor(id),
  apiKeyAliases,
  capabilities,
  defaultPricing = { input: 0, output: 0 },
  gatewayOrder = null,
  unifiedDefaultUrl = null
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
    ...apiKeyAliases ? { apiKeyAliases: Object.freeze([...apiKeyAliases]) } : {},
    ...capabilities ? { capabilities: Object.freeze({ ...capabilities }) } : {},
    defaultPricing: Object.freeze({ ...defaultPricing }),
    gatewayBuiltin: gatewayOrder !== null,
    gatewayOrder,
    unifiedDefaultUrl
  });
}
var PROVIDER_CATALOG = Object.freeze([
  defineProvider({
    id: "openai",
    label: "OpenAI",
    defaultUrl: "https://api.openai.com/v1/chat/completions",
    baseUrl: "https://api.openai.com/v1",
    capabilities: { supportsReasoning: true, supportsImages: true, supportsSystemMessages: true },
    defaultPricing: { input: 2.5, output: 10 },
    gatewayOrder: 1,
    unifiedDefaultUrl: "https://api.openai.com/v1/chat/completions"
  }),
  defineProvider({
    id: "anthropic",
    label: "Anthropic",
    apiFormat: "anthropic",
    defaultUrl: "https://api.anthropic.com/v1/messages",
    baseUrl: "https://api.anthropic.com/v1",
    capabilities: { supportsReasoning: true, supportsImages: true, supportsSystemMessages: true },
    defaultPricing: { input: 3, output: 15 },
    gatewayOrder: 2,
    unifiedDefaultUrl: "https://api.anthropic.com/v1/messages"
  }),
  defineProvider({
    id: "google",
    label: "Google Gemini",
    apiFormat: "google",
    defaultUrl: "https://generativelanguage.googleapis.com/v1beta",
    baseUrl: "https://generativelanguage.googleapis.com",
    capabilities: { supportsReasoning: false, supportsImages: true, supportsSystemMessages: true },
    defaultPricing: { input: 1.25, output: 5 },
    gatewayOrder: 3,
    unifiedDefaultUrl: "https://generativelanguage.googleapis.com/v1beta"
  }),
  defineProvider({
    id: "google-cloudcode",
    label: "Google Cloud Code account pool",
    apiFormat: "google",
    defaultUrl: "https://daily-cloudcode-pa.googleapis.com",
    baseUrl: "https://daily-cloudcode-pa.googleapis.com",
    keyRequired: false
  }),
  defineProvider({
    id: "openrouter",
    label: "OpenRouter",
    defaultUrl: "https://openrouter.ai/api/v1/chat/completions",
    baseUrl: "https://openrouter.ai/api/v1",
    capabilities: { supportsReasoning: true, supportsImages: true },
    defaultPricing: { input: 0.5, output: 1.5 },
    gatewayOrder: 5,
    unifiedDefaultUrl: "https://openrouter.ai/api/v1/chat/completions"
  }),
  defineProvider({
    id: "workers-ai",
    label: "Cloudflare Workers AI",
    defaultUrl: "https://api.cloudflare.com/client/v4/accounts/ACCOUNT_ID/ai/v1/chat/completions",
    baseUrl: "https://api.cloudflare.com/client/v4/accounts/ACCOUNT_ID/ai/v1",
    gatewayOrder: 23
  }),
  defineProvider({
    id: "together",
    label: "Together AI",
    defaultUrl: "https://api.together.ai/v1/chat/completions",
    baseUrl: "https://api.together.ai/v1",
    defaultPricing: { input: 0.6, output: 1.8 },
    gatewayOrder: 12,
    unifiedDefaultUrl: "https://api.together.ai/v1/chat/completions"
  }),
  defineProvider({
    id: "huggingface",
    label: "Hugging Face Inference Providers",
    defaultUrl: "https://router.huggingface.co/v1/chat/completions",
    baseUrl: "https://router.huggingface.co/v1",
    apiKeyAliases: ["HF_TOKEN"],
    gatewayOrder: 13
  }),
  defineProvider({
    id: "sambanova",
    label: "SambaNova",
    defaultUrl: "https://api.sambanova.ai/v1/chat/completions",
    baseUrl: "https://api.sambanova.ai/v1",
    gatewayOrder: 14
  }),
  defineProvider({
    id: "siliconflow",
    label: "SiliconFlow (International)",
    name: "SiliconFlow",
    defaultUrl: "https://api.siliconflow.com/v1/chat/completions",
    baseUrl: "https://api.siliconflow.com/v1",
    gatewayOrder: 15
  }),
  defineProvider({
    id: "novita",
    label: "Novita AI",
    defaultUrl: "https://api.novita.ai/openai/v1/chat/completions",
    baseUrl: "https://api.novita.ai/openai/v1",
    gatewayOrder: 16
  }),
  defineProvider({
    id: "dashscope",
    label: "Alibaba Cloud Model Studio (International)",
    defaultUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions",
    baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    gatewayOrder: 17
  }),
  defineProvider({
    id: "deepseek",
    label: "DeepSeek",
    defaultUrl: "https://api.deepseek.com/v1/chat/completions",
    baseUrl: "https://api.deepseek.com/v1",
    defaultPricing: { input: 0.27, output: 1.1 },
    gatewayOrder: 18,
    unifiedDefaultUrl: "https://api.deepseek.com/v1/chat/completions"
  }),
  defineProvider({
    id: "kimi",
    label: "Moonshot / Kimi",
    defaultUrl: "https://api.moonshot.ai/v1/chat/completions",
    baseUrl: "https://api.moonshot.ai/v1"
  }),
  defineProvider({
    id: "fireworks",
    label: "Fireworks AI",
    defaultUrl: "https://api.fireworks.ai/inference/v1/chat/completions",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    defaultPricing: { input: 0.6, output: 1.8 },
    gatewayOrder: 22,
    unifiedDefaultUrl: "https://api.fireworks.ai/inference/v1/chat/completions"
  }),
  defineProvider({
    id: "groq",
    label: "Groq",
    defaultUrl: "https://api.groq.com/openai/v1/chat/completions",
    baseUrl: "https://api.groq.com/openai/v1",
    capabilities: { supportsReasoning: false, supportsImages: false },
    defaultPricing: { input: 0.2, output: 0.2 },
    gatewayOrder: 6,
    unifiedDefaultUrl: "https://api.groq.com/openai/v1/chat/completions"
  }),
  defineProvider({
    id: "mistral",
    label: "Mistral",
    name: "Mistral AI",
    defaultUrl: "https://api.mistral.ai/v1/chat/completions",
    baseUrl: "https://api.mistral.ai/v1",
    defaultPricing: { input: 2, output: 6 },
    gatewayOrder: 19,
    unifiedDefaultUrl: "https://api.mistral.ai/v1/chat/completions"
  }),
  defineProvider({
    id: "codestral",
    label: "Codestral",
    defaultUrl: "https://codestral.mistral.ai/v1/chat/completions",
    baseUrl: "https://codestral.mistral.ai/v1"
  }),
  defineProvider({
    id: "cerebras",
    label: "Cerebras",
    defaultUrl: "https://api.cerebras.ai/v1/chat/completions",
    baseUrl: "https://api.cerebras.ai/v1",
    gatewayOrder: 21
  }),
  defineProvider({
    id: "nvidia",
    label: "NVIDIA NIM",
    defaultUrl: "https://integrate.api.nvidia.com/v1/chat/completions",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    capabilities: { supportsReasoning: true, supportsImages: true },
    defaultPricing: { input: 2.5, output: 20 },
    gatewayOrder: 4,
    unifiedDefaultUrl: "https://integrate.api.nvidia.com/v1/chat/completions"
  }),
  defineProvider({
    id: "minimax",
    label: "MiniMax",
    apiFormat: "anthropic",
    defaultUrl: "https://api.minimax.io/anthropic/v1/messages",
    baseUrl: "https://api.minimax.io/anthropic/v1"
  }),
  defineProvider({
    id: "opencode",
    label: "OpenCode",
    defaultUrl: "https://opencode.ai/inference/openai/v1/chat/completions",
    baseUrl: "https://opencode.ai/inference/openai/v1",
    keyRequired: false
  }),
  defineProvider({
    id: "zen",
    label: "OpenCode Zen",
    name: "Zen (OpenCode)",
    defaultUrl: "https://opencode.ai/zen/v1/chat/completions",
    baseUrl: "https://opencode.ai/zen/v1",
    keyRequired: false,
    envKey: "OPENCODE_API_KEY",
    baseUrlEnv: "OPENCODE_BASE_URL",
    capabilities: { supportsReasoning: true, supportsImages: false },
    defaultPricing: { input: 3, output: 15 },
    gatewayOrder: 7,
    unifiedDefaultUrl: "https://opencode.ai/zen/v1/chat/completions"
  }),
  defineProvider({
    id: "opencode-go",
    label: "OpenCode Go",
    defaultUrl: "https://opencode.ai/inference/go/openai/v1/chat/completions",
    baseUrl: "https://opencode.ai/zen/go/v1",
    envKey: "OPENCODE_GO_API_KEY",
    capabilities: { supportsReasoning: true, supportsImages: false },
    defaultPricing: { input: 0, output: 0 },
    gatewayOrder: 8,
    unifiedDefaultUrl: "https://opencode.ai/inference/go/openai/v1/chat/completions"
  }),
  defineProvider({
    id: "wafer",
    label: "Wafer (custom endpoint)",
    apiFormat: "anthropic",
    defaultUrl: "",
    baseUrl: ""
  }),
  defineProvider({
    id: "zai",
    label: "Z.AI",
    apiFormat: "anthropic",
    defaultUrl: "https://api.z.ai/api/anthropic/v1/messages",
    baseUrl: "https://api.z.ai/api/anthropic/v1"
  }),
  defineProvider({
    id: "xai",
    label: "xAI",
    defaultUrl: "https://api.x.ai/v1/chat/completions",
    baseUrl: "https://api.x.ai/v1",
    defaultPricing: { input: 3, output: 15 },
    gatewayOrder: 20,
    unifiedDefaultUrl: "https://api.x.ai/v1/chat/completions"
  }),
  defineProvider({
    id: "ollama",
    label: "Ollama",
    name: "Ollama (Local)",
    defaultUrl: "http://localhost:11434/v1/chat/completions",
    baseUrl: "http://localhost:11434",
    keyRequired: false,
    capabilities: { supportsReasoning: false, supportsImages: true },
    defaultPricing: { input: 0, output: 0 },
    gatewayOrder: 9,
    unifiedDefaultUrl: "http://127.0.0.1:11434/v1/chat/completions"
  }),
  defineProvider({
    id: "lmstudio",
    label: "LM Studio",
    name: "LM Studio (Local)",
    defaultUrl: "http://localhost:1234/v1/chat/completions",
    baseUrl: "http://localhost:1234",
    keyRequired: false,
    capabilities: { supportsReasoning: false, supportsImages: true },
    gatewayOrder: 11
  }),
  defineProvider({
    id: "llamacpp",
    label: "llama.cpp",
    defaultUrl: "http://localhost:8080/v1/chat/completions",
    baseUrl: "http://localhost:8080",
    keyRequired: false
  }),
  defineProvider({
    id: "vllm",
    label: "vLLM",
    name: "vLLM (Local)",
    defaultUrl: "http://localhost:8000/v1/chat/completions",
    baseUrl: "http://localhost:8000",
    keyRequired: false,
    capabilities: { supportsReasoning: false, supportsImages: true },
    defaultPricing: { input: 0, output: 0 },
    gatewayOrder: 10,
    unifiedDefaultUrl: "http://127.0.0.1:8000/v1/chat/completions"
  }),
  defineProvider({
    id: "localai",
    label: "LocalAI",
    defaultUrl: "http://localhost:8080/v1/chat/completions",
    baseUrl: "http://localhost:8080",
    keyRequired: false
  }),
  defineProvider({
    id: "tabby",
    label: "TabbyAPI",
    defaultUrl: "http://localhost:5000/v1/chat/completions",
    baseUrl: "http://localhost:5000",
    keyRequired: false
  }),
  defineProvider({
    id: "textgen",
    label: "Text Generation WebUI",
    defaultUrl: "http://localhost:5000/v1/chat/completions",
    baseUrl: "http://localhost:5000",
    keyRequired: false
  }),
  defineProvider({
    id: "litellm",
    label: "LiteLLM",
    defaultUrl: "http://localhost:4000/v1/chat/completions",
    baseUrl: "http://localhost:4000",
    keyRequired: false
  }),
  defineProvider({
    id: "aphrodite",
    label: "Aphrodite",
    defaultUrl: "http://localhost:2242/v1/chat/completions",
    baseUrl: "http://localhost:2242",
    keyRequired: false
  }),
  defineProvider({
    id: "custom",
    label: "Custom endpoint",
    defaultUrl: "",
    baseUrl: "",
    keyRequired: false
  })
]);
var DEFAULT_PROTOCOL_BASE_URLS = Object.freeze({
  openai: "https://api.openai.com/v1",
  "openai-responses": "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta"
});
var UNIFIED_PROVIDERS = Object.freeze(
  PROVIDER_CATALOG.filter((p) => p.unifiedDefaultUrl !== null).map(
    (p) => Object.freeze({
      id: p.id,
      label: p.name,
      apiFormat: p.apiFormat,
      defaultUrl: p.unifiedDefaultUrl,
      keyRequired: p.keyRequired,
      defaultPricing: p.defaultPricing
    })
  )
);
var MODEL_PRICING_BASELINE = Object.freeze({
  "gemini-4-carbon": { input: 2, output: 10, cache: 0.1 },
  "gemini-4-argon": { input: 2, output: 10, cache: 0.1 },
  "gemini-4-neon": { input: 3, output: 15, cache: 0.15 },
  "gemini-4-hydrogen": { input: 1.5, output: 7.5, cache: 0.075 },
  "claude-opus-5-5": { input: 4, output: 20, cache: 0.2 },
  "claude-sonnet-5-5": { input: 2, output: 10, cache: 0.1 }
});
function stripParenthesized(text) {
  let out = "";
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(") depth++;
    else if (ch === ")" && depth > 0) depth--;
    else if (depth === 0) out += ch;
  }
  return out;
}
function normalizeModelKey(label) {
  return stripParenthesized(String(label || "").toLowerCase()).trim().replace(/\s+/g, "-").replace(/(claude-(?:opus|sonnet|haiku)-\d+)\.(\d+)/, "$1-$2");
}
function getUnifiedProvider(id) {
  const key = String(id || "").trim().toLowerCase();
  return UNIFIED_PROVIDERS.find((p) => p.id === key) || null;
}
function getProviderPreset(id) {
  const key = String(id || "").trim().toLowerCase();
  return PROVIDER_CATALOG.find((p) => p.id === key) || null;
}
function resolveUnifiedPricing({ model = "", provider = "", overrides = {} } = {}) {
  const modelKey = normalizeModelKey(model);
  const providerKey = String(provider || "").trim().toLowerCase();
  if (modelKey && overrides?.[modelKey]) {
    return { source: "user-override", model: modelKey, provider: providerKey || null, ...overrides[modelKey] };
  }
  if (modelKey && MODEL_PRICING_BASELINE[modelKey]) {
    return { source: "model-baseline", model: modelKey, provider: providerKey || "google", ...MODEL_PRICING_BASELINE[modelKey] };
  }
  const matchedPrefix = Object.keys(MODEL_PRICING_BASELINE).sort((a, b) => b.length - a.length).find((k) => modelKey.startsWith(`${k}-`));
  if (matchedPrefix) {
    return { source: "model-baseline", model: matchedPrefix, provider: providerKey || "google", ...MODEL_PRICING_BASELINE[matchedPrefix] };
  }
  const preset = getUnifiedProvider(providerKey);
  if (preset) {
    return { source: "provider-default", model: modelKey || "default", provider: preset.id, ...preset.defaultPricing };
  }
  return null;
}

// src/shared/src/schema.mjs
var UNSAFE_OBJECT_KEYS = Object.freeze(["__proto__", "constructor", "prototype"]);
var UNSAFE_KEY_SET = new Set(UNSAFE_OBJECT_KEYS);
function isSafeKey(key) {
  return typeof key === "string" && key.length > 0 && !UNSAFE_KEY_SET.has(key);
}
function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
function hasUnsafeKey(value, { recursive = false } = {}) {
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
function validateHttpUrl(value, { allowLocal = true, allowEmbeddedCredentials = false } = {}) {
  if (typeof value !== "string" || !value.trim()) {
    return { ok: false, code: "required", errors: ["URL is required"], value: null };
  }
  let url;
  try {
    url = new URL(value.trim());
  } catch (err) {
    return { ok: false, code: "invalid", errors: [`Invalid URL: ${err?.message || "parse failed"}`], value: null };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, code: "protocol", errors: ["URL must use http or https"], value: null };
  }
  if (!allowEmbeddedCredentials && (url.username || url.password)) {
    return { ok: false, code: "embedded-credentials", errors: ["URL must not embed credentials"], value: null };
  }
  const normalizedHost = url.hostname.replace(/^\[|\]$/g, "");
  if (!allowLocal && /^(localhost|127\.0\.0\.1|::1|0\.0\.0\.0)$/i.test(normalizedHost)) {
    return { ok: false, code: "local-disallowed", errors: ["Local URLs are not allowed"], value: null };
  }
  return { ok: true, code: null, errors: [], value: url.toString() };
}
function validateProviderConfig(input) {
  const errors = [];
  if (!isPlainObject(input)) return { ok: false, errors: ["Provider config must be an object"], value: null };
  if (hasUnsafeKey(input)) errors.push("Provider config contains unsafe keys");
  const id = String(input.id || "").trim();
  if (!id || !isSafeKey(id)) errors.push("id is required");
  const apiFormat = String(input.apiFormat || input.protocol || "openai").trim();
  const endpoint = input.chatEndpoint || input.baseUrl || input.defaultUrl;
  const urlResult = validateHttpUrl(endpoint);
  if (!urlResult.ok) errors.push(...urlResult.errors.map((e) => `endpoint: ${e}`));
  if (input.apiKey !== void 0 && typeof input.apiKey !== "string") errors.push("apiKey must be a string");
  return {
    ok: errors.length === 0,
    errors,
    value: { id, name: String(input.name || id), apiFormat, baseUrl: urlResult.value || "", chatEndpoint: urlResult.value || "" }
  };
}
function validateCustomModelRecord(input) {
  if (!isPlainObject(input)) return { ok: false, errors: ["Model record must be an object"], value: null };
  const errors = [];
  if (hasUnsafeKey(input)) errors.push("Model record contains unsafe keys");
  const id = String(input.id || "").trim();
  const provider = String(input.provider || "").trim();
  const modelId = String(input.modelId || input.externalModelName || "").trim();
  if (!id || !isSafeKey(id)) errors.push("id is required");
  if (!provider || !isSafeKey(provider)) errors.push("provider is required");
  if (!modelId) errors.push("modelId is required");
  const urlResult = validateHttpUrl(input.apiUrl || input.baseUrl);
  if (!urlResult.ok) errors.push(...urlResult.errors.map((e) => `apiUrl: ${e}`));
  if (input.customHeaders !== void 0 && !isPlainObject(input.customHeaders)) errors.push("customHeaders must be an object");
  if (input.customHeaders && hasUnsafeKey(input.customHeaders)) errors.push("customHeaders contains unsafe keys");
  return {
    ok: errors.length === 0,
    errors,
    value: {
      id,
      name: String(input.name || modelId),
      provider,
      apiFormat: String(input.apiFormat || "openai"),
      apiUrl: urlResult.value || "",
      modelId,
      enabled: input.enabled !== false,
      customHeaders: input.customHeaders || {}
    }
  };
}
function validateKitConfig(input) {
  if (!isPlainObject(input)) return { ok: false, errors: ["Kit config must be an object"], value: null };
  const errors = [];
  if (hasUnsafeKey(input, { recursive: true })) errors.push("Kit config contains unsafe keys");
  if (input.schema !== void 0 && input.schema !== 1) errors.push("Unsupported kit config schema");
  if (input.providers !== void 0 && !Array.isArray(input.providers)) errors.push("providers must be an array");
  if (input.pricingOverrides !== void 0 && !isPlainObject(input.pricingOverrides)) errors.push("pricingOverrides must be an object");
  return {
    ok: errors.length === 0,
    errors,
    value: { schema: 1, providers: input.providers || [], pricingOverrides: input.pricingOverrides || {} }
  };
}
function validateGatewayModelsMap(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, errors: ["Model configuration must be an object"], value: null };
  }
  if (hasUnsafeKey(input, { recursive: true })) {
    return { ok: false, errors: ["Model configuration contains unsafe keys"], value: null };
  }
  if (input._routing_mode !== void 0 && !["priority-chain", "per-model-per-provider"].includes(input._routing_mode)) {
    return { ok: false, errors: ["Invalid routing mode"], value: null };
  }
  if (input._provider_models !== void 0) {
    if (!input._provider_models || typeof input._provider_models !== "object" || Array.isArray(input._provider_models)) {
      return { ok: false, errors: ["Provider model map must be an object"], value: null };
    }
    for (const routes of Object.values(input._provider_models)) {
      if (!routes || typeof routes !== "object" || Array.isArray(routes)) {
        return { ok: false, errors: ["Every model needs a provider map"], value: null };
      }
      for (const model of Object.values(routes)) {
        if (typeof model === "string" && model.trim()) continue;
        if (Array.isArray(model) && model.length && model.every((v) => typeof v === "string" && v.trim())) continue;
        return { ok: false, errors: ["Provider routes must contain a model name or a nonempty fallback list"], value: null };
      }
    }
  }
  if (input._compaction_threshold !== void 0 && (!Number.isFinite(input._compaction_threshold) || input._compaction_threshold <= 0 || input._compaction_threshold >= 1)) {
    return { ok: false, errors: ["Compaction threshold must be between 0 and 1"], value: null };
  }
  if (input._compaction_tail_turns !== void 0 && (!Number.isInteger(input._compaction_tail_turns) || input._compaction_tail_turns < 1)) {
    return { ok: false, errors: ["Compaction must retain at least one turn"], value: null };
  }
  if (input._context_windows !== void 0 && (!input._context_windows || typeof input._context_windows !== "object" || Array.isArray(input._context_windows) || Object.values(input._context_windows).some((v) => !Number.isInteger(v) || v < 256))) {
    return { ok: false, errors: ["Context windows must contain positive token limits (at least 256)"], value: null };
  }
  if (input._model_capabilities !== void 0) {
    if (!input._model_capabilities || typeof input._model_capabilities !== "object" || Array.isArray(input._model_capabilities)) {
      return { ok: false, errors: ["Model capabilities must be an alias map"], value: null };
    }
    for (const capabilities of Object.values(input._model_capabilities)) {
      if (!capabilities || typeof capabilities !== "object" || Array.isArray(capabilities)) {
        return { ok: false, errors: ["Model capabilities must contain objects"], value: null };
      }
      for (const key of ["supportsVision", "supportsThinking"]) {
        if (capabilities[key] !== void 0 && typeof capabilities[key] !== "boolean") {
          return { ok: false, errors: [`${key} must be a boolean`], value: null };
        }
      }
    }
  }
  return { ok: true, errors: [], value: input };
}

// src/shared/src/model-store.mjs
var __rustAnything_model_store_rs = ((p) => p && p.env.RUST_ANYTHING_MODE !== "old" && p.env.RUST_ANYTHING_UNIT_MODEL_STORE !== "original" && (() => {
  try {
    const m = p.getBuiltinModule("node:module");
    const at = p.getBuiltinModule("node:path").join(import.meta.dirname, "../../../../../native/model-store-rs/index.cjs");
    return m.createRequire(at)(at);
  } catch (e) {
    if (p.env.RUST_ANYTHING_MODE === "new") throw e;
  }
})())(globalThis.process);
if (__rustAnything_model_store_rs) {
  redactModelRecord = __rustAnything_model_store_rs.redactModelRecord;
  fromPatcherModelEntry = __rustAnything_model_store_rs.fromPatcherModelEntry;
}
var CUSTOM_MODEL_SCHEMA = 2;
var REDACTED_PLACEHOLDER = "__REDACTED__";
var MASK_PLACEHOLDER = "********";
var SHORT_MASK = "****";
var PATCHER_KNOWN_KEYS = /* @__PURE__ */ new Set([
  "id",
  "name",
  "externalModelName",
  "displayName",
  "description",
  "provider",
  "apiFormat",
  "apiUrl",
  "apiKey",
  "enabled",
  "customHeaders",
  "nativeRoles",
  "googleAccounts",
  "updatedAt"
]);
function isMaskedSecret(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return trimmed === REDACTED_PLACEHOLDER || trimmed === "[redacted]" || trimmed === MASK_PLACEHOLDER || trimmed.startsWith("***") || trimmed.includes("...");
}
function maskApiKey(apiKey) {
  if (typeof apiKey !== "string") return "";
  const s = apiKey.trim();
  if (!s) return "";
  if (isMaskedSecret(s)) return s;
  if (s.length <= 8) return SHORT_MASK;
  return `${s.slice(0, 4)}...${s.slice(-4)}`;
}
function createCustomModelRecord(input) {
  const result = validateCustomModelRecord(input);
  if (!result.ok) throw new Error(`Invalid custom model record: ${result.errors.join("; ")}`);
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
    ...typeof input.description === "string" ? { description: input.description } : {},
    apiKey: typeof input.apiKey === "string" ? input.apiKey : "",
    enabled: v.enabled,
    customHeaders: { ...v.customHeaders },
    capabilities: input.capabilities && typeof input.capabilities === "object" ? { roles: [], ...input.capabilities } : { roles: [] },
    extensions: input.extensions && typeof input.extensions === "object" ? { ...input.extensions } : {},
    updatedAt: input.updatedAt || (/* @__PURE__ */ new Date()).toISOString()
  };
}
function redactModelRecord(record, { placeholder = "", redactHeaders = true, redactGoogleAccounts = true } = {}) {
  if (!record || typeof record !== "object") return record;
  const result = { ...record };
  const hasRealKey = typeof record.apiKey === "string" && record.apiKey !== "" && record.apiKey !== "none";
  result.apiKey = hasRealKey ? placeholder || maskApiKey(record.apiKey) : "";
  const maskValue = placeholder || MASK_PLACEHOLDER;
  if (redactHeaders && record.customHeaders && typeof record.customHeaders === "object" && !Array.isArray(record.customHeaders)) {
    result.customHeaders = Object.fromEntries(Object.keys(record.customHeaders).map((key) => [key, maskValue]));
  }
  if (redactGoogleAccounts) {
    if (Array.isArray(record.googleAccounts)) {
      result.googleAccounts = record.googleAccounts.map((account) => {
        if (!account || typeof account !== "object") return account;
        const masked = { ...account };
        for (const field of ["accessToken", "refreshToken", "clientSecret"]) {
          if (masked[field]) masked[field] = maskValue;
        }
        return masked;
      });
    }
    if (record.extensions && typeof record.extensions === "object" && Array.isArray(record.extensions.googleAccounts)) {
      result.extensions = {
        ...record.extensions,
        googleAccounts: record.extensions.googleAccounts.map((account) => {
          if (!account || typeof account !== "object") return account;
          const masked = { ...account };
          for (const field of ["accessToken", "refreshToken", "clientSecret"]) {
            if (masked[field]) masked[field] = maskValue;
          }
          return masked;
        })
      };
    }
  }
  return result;
}
function toPatcherModelEntry(record) {
  const modelId = String(record.modelId || record.externalModelName || record.name || "").replace(/^models\//, "");
  const patcherName = typeof record.extensions?.patcherName === "string" && record.extensions.patcherName ? record.extensions.patcherName : String(record.name || "").startsWith("models/") ? record.name : `models/${modelId}`;
  const extraFields = record.extensions?.patcherFields && typeof record.extensions.patcherFields === "object" ? { ...record.extensions.patcherFields } : {};
  const entry = {
    ...extraFields,
    name: patcherName,
    externalModelName: modelId,
    provider: record.provider,
    apiFormat: record.apiFormat || "openai",
    apiUrl: record.apiUrl,
    apiKey: record.apiKey || "",
    enabled: record.enabled !== false,
    customHeaders: record.customHeaders || {},
    nativeRoles: record.capabilities?.roles || [],
    googleAccounts: record.extensions?.googleAccounts || [],
    updatedAt: record.updatedAt || (/* @__PURE__ */ new Date()).toISOString()
  };
  if (record.displayName) entry.displayName = record.displayName;
  if (typeof record.description === "string") entry.description = record.description;
  return entry;
}
function fromPatcherModelEntry(entry) {
  if (!entry || typeof entry !== "object") return null;
  const modelId = String(entry.externalModelName || entry.name || "").replace(/^models\//, "");
  const patcherFields = {};
  for (const [key, value] of Object.entries(entry)) {
    if (!PATCHER_KNOWN_KEYS.has(key)) {
      patcherFields[key] = value;
    }
  }
  const patcherName = typeof entry.name === "string" && entry.name ? entry.name : `models/${modelId}`;
  return createCustomModelRecord({
    id: entry.id || `${entry.provider || "custom"}::${modelId}`,
    name: modelId,
    displayName: entry.displayName || modelId,
    ...typeof entry.description === "string" ? { description: entry.description } : {},
    provider: entry.provider || "custom",
    apiFormat: entry.apiFormat || "openai",
    apiUrl: entry.apiUrl || "",
    modelId,
    apiKey: entry.apiKey || "",
    enabled: entry.enabled !== false,
    customHeaders: entry.customHeaders || {},
    capabilities: { roles: Array.isArray(entry.nativeRoles) ? [...entry.nativeRoles] : [] },
    extensions: {
      patcherName,
      googleAccounts: Array.isArray(entry.googleAccounts) ? entry.googleAccounts : [],
      ...Object.keys(patcherFields).length > 0 ? { patcherFields } : {}
    },
    updatedAt: entry.updatedAt
  });
}
function toPluginModelRecord(record) {
  return {
    id: record.id,
    name: record.name,
    provider: record.provider,
    protocol: record.apiFormat || "openai",
    baseUrl: record.apiUrl,
    apiKey: record.apiKey || "",
    models: [record.modelId],
    modelMeta: { displayName: record.displayName || record.name, capabilities: record.capabilities || {} }
  };
}
function toPluginPublicModel(record) {
  return {
    id: record.id,
    name: record.name,
    provider: record.provider,
    apiFormat: record.apiFormat || "openai",
    apiUrl: record.apiUrl,
    modelId: record.modelId,
    hasApiKey: Boolean(record.apiKey),
    apiKeyPreview: maskApiKey(record.apiKey || ""),
    enabled: record.enabled !== false,
    updatedAt: record.updatedAt || null
  };
}
function toGatewayProviderRoute(record, { includeApiKey = false } = {}) {
  const route = {
    provider: record.provider,
    model: record.modelId,
    apiFormat: record.apiFormat || "openai",
    baseUrl: record.apiUrl
  };
  if (includeApiKey && record.apiKey) {
    route.apiKey = record.apiKey;
  }
  return {
    [`${record.provider}::${record.modelId}`]: route
  };
}

// src/shared/src/addon-settings.mjs
var ADDON_SETTINGS_FILE = "addon_settings.json";
var SUBAGENT_TIERS = Object.freeze(["inherit", "flash_lite", "flash", "pro"]);
var MODEL_ALIAS = /^@[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
var SUBAGENT_TYPE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
var KNOWN_ADDON_SETTINGS_KEYS = Object.freeze([
  "hiddenNativeModels",
  "subagentTierMap",
  "subagentTypeMap",
  "modelAliases",
  "nativeOverflowModel"
]);
var KNOWN_KEYS = new Set(KNOWN_ADDON_SETTINGS_KEYS);
var TIER_SET = new Set(SUBAGENT_TIERS);
var MAX_ENTRIES = 128;
var MAX_VALUE_LEN = 256;
function defaultAddonSettings() {
  return { hiddenNativeModels: [], subagentTierMap: {}, subagentTypeMap: {}, modelAliases: {} };
}
function modelIds(value) {
  if (!Array.isArray(value)) return void 0;
  const ids = [];
  for (const item of value) {
    if (typeof item !== "string") return void 0;
    const id = item.trim().replace(/^models\//, "");
    if (!id || id.length > MAX_VALUE_LEN) return void 0;
    ids.push(id);
  }
  return [...new Set(ids)];
}
function parseAddonSettings(text, warn = () => {
}) {
  const settings = defaultAddonSettings();
  let raw;
  try {
    raw = JSON.parse(String(text).replace(/^\uFEFF/, ""));
  } catch {
    warn(`${ADDON_SETTINGS_FILE} is not valid JSON; using the defaults`);
    return settings;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    warn(`${ADDON_SETTINGS_FILE} must contain a JSON object; using the defaults`);
    return settings;
  }
  for (const key of Object.keys(raw)) {
    if (!KNOWN_KEYS.has(key)) warn(`Ignoring unknown setting "${key}" in ${ADDON_SETTINGS_FILE}`);
  }
  if (raw.hiddenNativeModels !== void 0) {
    const ids = modelIds(raw.hiddenNativeModels);
    if (ids) settings.hiddenNativeModels = ids;
    else warn(`hiddenNativeModels in ${ADDON_SETTINGS_FILE} must be an array of model IDs; ignoring it`);
  }
  if (raw.subagentTierMap !== void 0) {
    const value = raw.subagentTierMap;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      for (const [tier, target] of Object.entries(value)) {
        if (!TIER_SET.has(tier)) {
          warn(`Ignoring unknown tier "${tier}" in subagentTierMap; expected ${SUBAGENT_TIERS.join(", ")}`);
        } else if (typeof target === "string" && target.trim() && target.length <= MAX_VALUE_LEN) {
          settings.subagentTierMap[tier] = target.trim();
        } else {
          warn(`subagentTierMap.${tier} must be the saved name or @alias of a custom model; ignoring it`);
        }
      }
    } else warn(`subagentTierMap in ${ADDON_SETTINGS_FILE} must be an object; ignoring it`);
  }
  if (raw.subagentTypeMap !== void 0) {
    const value = raw.subagentTypeMap;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      for (const [type, target] of Object.entries(value)) {
        if (!SUBAGENT_TYPE.test(type)) {
          warn(`Ignoring subagent type "${type}" in subagentTypeMap; use letters, digits, ".", "_" or "-"`);
        } else if (typeof target === "string" && target.trim() && target.length <= MAX_VALUE_LEN) {
          const trimmed = target.trim();
          settings.subagentTypeMap[type.toLowerCase()] = trimmed.toLowerCase() === "inherit" ? "inherit" : trimmed;
        } else {
          warn(`subagentTypeMap.${type} must be "inherit" or the saved name or @alias of a custom model; ignoring it`);
        }
      }
    } else warn(`subagentTypeMap in ${ADDON_SETTINGS_FILE} must be an object; ignoring it`);
  }
  if (raw.modelAliases !== void 0) {
    const value = raw.modelAliases;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      for (const [alias, target] of Object.entries(value)) {
        if (!MODEL_ALIAS.test(alias)) {
          warn(`Ignoring alias "${alias}" in modelAliases; start it with @ and use letters, digits, ".", "_" or "-"`);
        } else if (typeof target === "string" && target.trim() && !target.trim().startsWith("@") && target.length <= MAX_VALUE_LEN) {
          settings.modelAliases[alias] = target.trim();
        } else {
          warn(`modelAliases.${alias} must be the saved name of a custom model; ignoring it`);
        }
      }
    } else warn(`modelAliases in ${ADDON_SETTINGS_FILE} must be an object; ignoring it`);
  }
  if (raw.nativeOverflowModel !== void 0) {
    const value = raw.nativeOverflowModel;
    if (typeof value === "string" && value.trim() && value.length <= MAX_VALUE_LEN) settings.nativeOverflowModel = value.trim();
    else warn(`nativeOverflowModel must be the saved name or @alias of a custom model; ignoring it`);
  }
  return settings;
}
function validateAddonSettingsStrict(input, options = {}) {
  const errors = [];
  const checkModels = Array.isArray(options.savedModelNames);
  const savedSet = new Set(checkModels ? options.savedModelNames.map((n) => String(n).trim()).filter(Boolean) : []);
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, errors: [{ field: "root", message: `${ADDON_SETTINGS_FILE} must be a JSON object.` }], value: null };
  }
  const normalizedAliases = {};
  if (input.modelAliases !== void 0) {
    if (!input.modelAliases || typeof input.modelAliases !== "object" || Array.isArray(input.modelAliases)) {
      errors.push({ field: "modelAliases", message: "modelAliases must be an object." });
    } else {
      const entries = Object.entries(input.modelAliases);
      if (entries.length > MAX_ENTRIES) {
        errors.push({ field: "modelAliases", message: `modelAliases exceeds maximum of ${MAX_ENTRIES} entries.` });
      }
      for (const [alias, target] of entries) {
        if (!MODEL_ALIAS.test(alias)) {
          errors.push({
            field: `modelAliases.${alias}`,
            message: `Invalid alias "${alias}". Start with @ and use letters, digits, ".", "_" or "-".`
          });
          continue;
        }
        if (typeof target !== "string" || !target.trim() || target.trim().length > MAX_VALUE_LEN) {
          errors.push({ field: `modelAliases.${alias}`, message: `Alias "${alias}" target must be a non-empty custom model name.` });
          continue;
        }
        const trimmed = target.trim();
        if (trimmed.startsWith("@")) {
          errors.push({ field: `modelAliases.${alias}`, message: `Alias "${alias}" cannot point to another alias ("${trimmed}").` });
          continue;
        }
        if (checkModels && !savedSet.has(trimmed)) {
          errors.push({ field: `modelAliases.${alias}`, message: `Model "${trimmed}" is not in saved custom models.` });
          continue;
        }
        normalizedAliases[alias] = trimmed;
      }
    }
  }
  const aliasSet = new Set(Object.keys(normalizedAliases));
  const targetExists = (target) => {
    if (!checkModels) return true;
    return target.startsWith("@") ? aliasSet.has(target) : savedSet.has(target);
  };
  const normalizedTypes = {};
  if (input.subagentTypeMap !== void 0) {
    if (!input.subagentTypeMap || typeof input.subagentTypeMap !== "object" || Array.isArray(input.subagentTypeMap)) {
      errors.push({ field: "subagentTypeMap", message: "subagentTypeMap must be an object." });
    } else {
      const entries = Object.entries(input.subagentTypeMap);
      if (entries.length > MAX_ENTRIES) {
        errors.push({ field: "subagentTypeMap", message: `subagentTypeMap exceeds maximum of ${MAX_ENTRIES} entries.` });
      }
      const seenLower = /* @__PURE__ */ new Map();
      for (const [typeKey, target] of entries) {
        if (!SUBAGENT_TYPE.test(typeKey)) {
          errors.push({
            field: `subagentTypeMap.${typeKey}`,
            message: `Invalid subagent type "${typeKey}". Use letters, digits, ".", "_" or "-".`
          });
          continue;
        }
        const lower = typeKey.toLowerCase();
        if (seenLower.has(lower)) {
          errors.push({
            field: `subagentTypeMap.${typeKey}`,
            message: `Duplicate subagent type "${typeKey}" (conflicts with "${seenLower.get(lower)}" after lowercasing).`
          });
          continue;
        }
        seenLower.set(lower, typeKey);
        if (typeof target !== "string" || !target.trim() || target.trim().length > MAX_VALUE_LEN) {
          errors.push({
            field: `subagentTypeMap.${typeKey}`,
            message: `subagentTypeMap.${typeKey} must be "inherit", a saved model name, or an @alias.`
          });
          continue;
        }
        const trimmed = target.trim();
        if (trimmed.toLowerCase() === "inherit") {
          normalizedTypes[lower] = "inherit";
        } else if (!targetExists(trimmed)) {
          errors.push({
            field: `subagentTypeMap.${typeKey}`,
            message: trimmed.startsWith("@") ? `Alias "${trimmed}" is not defined in modelAliases.` : `Model "${trimmed}" is not in saved custom models.`
          });
        } else {
          normalizedTypes[lower] = trimmed;
        }
      }
    }
  }
  let normalizedOverflow;
  if (input.nativeOverflowModel !== void 0 && input.nativeOverflowModel !== null && input.nativeOverflowModel !== "") {
    if (typeof input.nativeOverflowModel !== "string" || !input.nativeOverflowModel.trim() || input.nativeOverflowModel.trim().length > MAX_VALUE_LEN) {
      errors.push({ field: "nativeOverflowModel", message: "nativeOverflowModel must be a saved custom model name or @alias." });
    } else {
      const trimmed = input.nativeOverflowModel.trim();
      if (!targetExists(trimmed)) {
        errors.push({
          field: "nativeOverflowModel",
          message: trimmed.startsWith("@") ? `Overflow alias "${trimmed}" is not defined in modelAliases.` : `Overflow model "${trimmed}" is not in saved custom models.`
        });
      } else {
        normalizedOverflow = trimmed;
      }
    }
  }
  let normalizedHidden;
  if (input.hiddenNativeModels !== void 0) {
    if (!Array.isArray(input.hiddenNativeModels)) {
      errors.push({ field: "hiddenNativeModels", message: "hiddenNativeModels must be an array of model IDs." });
    } else if (input.hiddenNativeModels.length > MAX_ENTRIES) {
      errors.push({ field: "hiddenNativeModels", message: `hiddenNativeModels exceeds maximum of ${MAX_ENTRIES} entries.` });
    } else {
      const seen = /* @__PURE__ */ new Set();
      normalizedHidden = [];
      input.hiddenNativeModels.forEach((item, index) => {
        if (typeof item !== "string") {
          errors.push({ field: `hiddenNativeModels[${index}]`, message: `hiddenNativeModels[${index}] must be a string model ID.` });
          return;
        }
        const id = item.trim().replace(/^models\//, "");
        if (!id || id.length > MAX_VALUE_LEN) {
          errors.push({ field: `hiddenNativeModels[${index}]`, message: `hiddenNativeModels[${index}] must be a non-empty model ID (max ${MAX_VALUE_LEN} chars).` });
          return;
        }
        if (!seen.has(id)) {
          seen.add(id);
          normalizedHidden.push(id);
        }
      });
    }
  }
  const normalizedTiers = {};
  if (input.subagentTierMap !== void 0) {
    if (!input.subagentTierMap || typeof input.subagentTierMap !== "object" || Array.isArray(input.subagentTierMap)) {
      errors.push({ field: "subagentTierMap", message: "subagentTierMap must be an object." });
    } else {
      for (const [tier, target] of Object.entries(input.subagentTierMap)) {
        if (!TIER_SET.has(tier)) {
          errors.push({
            field: `subagentTierMap.${tier}`,
            message: `Unknown tier "${tier}". Expected one of: ${SUBAGENT_TIERS.join(", ")}.`
          });
          continue;
        }
        if (typeof target !== "string" || !target.trim() || target.trim().length > MAX_VALUE_LEN) {
          errors.push({
            field: `subagentTierMap.${tier}`,
            message: `subagentTierMap.${tier} must be a saved custom model name or @alias.`
          });
          continue;
        }
        const trimmed = target.trim();
        if (trimmed.toLowerCase() === "inherit") {
          normalizedTiers[tier] = "inherit";
        } else if (!targetExists(trimmed)) {
          errors.push({
            field: `subagentTierMap.${tier}`,
            message: trimmed.startsWith("@") ? `Alias "${trimmed}" is not defined in modelAliases.` : `Model "${trimmed}" is not in saved custom models.`
          });
        } else {
          normalizedTiers[tier] = trimmed;
        }
      }
    }
  }
  const out = { ...input };
  if (normalizedHidden !== void 0) out.hiddenNativeModels = normalizedHidden;
  if (Object.keys(normalizedTiers).length || input.subagentTierMap !== void 0) out.subagentTierMap = normalizedTiers;
  if (Object.keys(normalizedTypes).length || input.subagentTypeMap !== void 0) out.subagentTypeMap = normalizedTypes;
  if (Object.keys(normalizedAliases).length || input.modelAliases !== void 0) out.modelAliases = normalizedAliases;
  if (normalizedOverflow) out.nativeOverflowModel = normalizedOverflow;
  else if (input.nativeOverflowModel === "" || input.nativeOverflowModel === null) delete out.nativeOverflowModel;
  return { ok: errors.length === 0, errors, value: out };
}
function mergeAddonSettingsRaw(rawText, patch) {
  let base = {};
  if (rawText && String(rawText).trim()) {
    const parsed = JSON.parse(String(rawText).replace(/^\uFEFF/, ""));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      base = { ...parsed };
    }
  }
  if (patch && typeof patch === "object" && !Array.isArray(patch)) {
    if ("hiddenNativeModels" in patch) base.hiddenNativeModels = patch.hiddenNativeModels;
    if ("subagentTierMap" in patch) base.subagentTierMap = patch.subagentTierMap;
    if ("subagentTypeMap" in patch) base.subagentTypeMap = patch.subagentTypeMap;
    if ("modelAliases" in patch) base.modelAliases = patch.modelAliases;
    if ("nativeOverflowModel" in patch) {
      if (patch.nativeOverflowModel === "" || patch.nativeOverflowModel === null || patch.nativeOverflowModel === void 0) {
        delete base.nativeOverflowModel;
      } else {
        base.nativeOverflowModel = patch.nativeOverflowModel;
      }
    }
  }
  return base;
}
export {
  ADDON_SETTINGS_FILE,
  AGY_KIT_TOKENS,
  CUSTOM_MODEL_SCHEMA,
  DEFAULT_PROTOCOL_BASE_URLS,
  KIT_TAG,
  KIT_VERSION,
  KNOWN_ADDON_SETTINGS_KEYS,
  MASK_PLACEHOLDER,
  MODEL_ALIAS,
  MODEL_PRICING_BASELINE,
  PROVIDER_CATALOG,
  REDACTED_PLACEHOLDER,
  SUBAGENT_TIERS,
  SUBAGENT_TYPE,
  UNIFIED_PROVIDERS,
  UNSAFE_OBJECT_KEYS,
  createCustomModelRecord,
  defaultAddonSettings,
  formatUserAgent,
  fromPatcherModelEntry,
  getProviderPreset,
  getUnifiedProvider,
  hasUnsafeKey,
  isMaskedSecret,
  isSafeKey,
  maskApiKey,
  mergeAddonSettingsRaw,
  normalizeModelKey,
  parseAddonSettings,
  redactModelRecord,
  renderDesignTokensCss,
  resolveUnifiedPricing,
  toGatewayProviderRoute,
  toPatcherModelEntry,
  toPluginModelRecord,
  toPluginPublicModel,
  validateAddonSettingsStrict,
  validateCustomModelRecord,
  validateGatewayModelsMap,
  validateHttpUrl,
  validateKitConfig,
  validateProviderConfig
};
