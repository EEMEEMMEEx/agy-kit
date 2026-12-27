//! Source-level provider definitions, ported from `defineProvider` in the original module.
//! Derived fields (env keys, adapter type, endpoints, gateway flag) are computed here just
//! as the original computes them.

use crate::js::number;
use serde_json::{Map, Value, json};

pub struct Spec {
    pub id: &'static str,
    pub label: &'static str,
    pub name: Option<&'static str>,
    pub api_format: Option<&'static str>,
    pub default_url: &'static str,
    pub base_url: &'static str,
    pub key_required: bool,
    pub env_key: Option<&'static str>,
    pub base_url_env: Option<&'static str>,
    pub aliases: &'static [&'static str],
    pub capabilities: &'static [(&'static str, bool)],
    pub pricing: (f64, f64),
    pub gateway_order: Option<i64>,
    pub unified_url: Option<&'static str>,
}

const CAP_ALL: [(&str, bool); 3] = [
    ("supportsReasoning", true),
    ("supportsImages", true),
    ("supportsSystemMessages", true),
];
const CAP_REASON_IMAGES: [(&str, bool); 2] =
    [("supportsReasoning", true), ("supportsImages", true)];
const CAP_NO_REASON: [(&str, bool); 3] = [
    ("supportsReasoning", false),
    ("supportsImages", true),
    ("supportsSystemMessages", true),
];
const CAP_NONE: [(&str, bool); 2] = [("supportsReasoning", false), ("supportsImages", false)];
const CAP_ZEN: [(&str, bool); 2] = [("supportsReasoning", true), ("supportsImages", false)];
const CAP_LOCAL: [(&str, bool); 2] = [("supportsReasoning", false), ("supportsImages", true)];
const HF_ALIASES: [&str; 1] = ["HF_TOKEN"];
const NO_ALIASES: [&str; 0] = [];

pub const SPECS: [Spec; 37] = [
    Spec {
        id: "openai",
        label: "OpenAI",
        name: None,
        api_format: None,
        default_url: "https://api.openai.com/v1/chat/completions",
        base_url: "https://api.openai.com/v1",
        key_required: true,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &CAP_ALL,
        pricing: (2.5, 10.0),
        gateway_order: Some(1),
        unified_url: Some("https://api.openai.com/v1/chat/completions"),
    },
    Spec {
        id: "anthropic",
        label: "Anthropic",
        name: None,
        api_format: Some("anthropic"),
        default_url: "https://api.anthropic.com/v1/messages",
        base_url: "https://api.anthropic.com/v1",
        key_required: true,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &CAP_ALL,
        pricing: (3.0, 15.0),
        gateway_order: Some(2),
        unified_url: Some("https://api.anthropic.com/v1/messages"),
    },
    Spec {
        id: "google",
        label: "Google Gemini",
        name: None,
        api_format: Some("google"),
        default_url: "https://generativelanguage.googleapis.com/v1beta",
        base_url: "https://generativelanguage.googleapis.com",
        key_required: true,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &CAP_NO_REASON,
        pricing: (1.25, 5.0),
        gateway_order: Some(3),
        unified_url: Some("https://generativelanguage.googleapis.com/v1beta"),
    },
    Spec {
        id: "google-cloudcode",
        label: "Google Cloud Code account pool",
        name: None,
        api_format: Some("google"),
        default_url: "https://daily-cloudcode-pa.googleapis.com",
        base_url: "https://daily-cloudcode-pa.googleapis.com",
        key_required: false,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.0, 0.0),
        gateway_order: None,
        unified_url: None,
    },
    Spec {
        id: "openrouter",
        label: "OpenRouter",
        name: None,
        api_format: None,
        default_url: "https://openrouter.ai/api/v1/chat/completions",
        base_url: "https://openrouter.ai/api/v1",
        key_required: true,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &CAP_REASON_IMAGES,
        pricing: (0.5, 1.5),
        gateway_order: Some(5),
        unified_url: Some("https://openrouter.ai/api/v1/chat/completions"),
    },
    Spec {
        id: "workers-ai",
        label: "Cloudflare Workers AI",
        name: None,
        api_format: None,
        default_url: "https://api.cloudflare.com/client/v4/accounts/ACCOUNT_ID/ai/v1/chat/completions",
        base_url: "https://api.cloudflare.com/client/v4/accounts/ACCOUNT_ID/ai/v1",
        key_required: true,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.0, 0.0),
        gateway_order: Some(23),
        unified_url: None,
    },
    Spec {
        id: "together",
        label: "Together AI",
        name: None,
        api_format: None,
        default_url: "https://api.together.ai/v1/chat/completions",
        base_url: "https://api.together.ai/v1",
        key_required: true,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.6, 1.8),
        gateway_order: Some(12),
        unified_url: Some("https://api.together.ai/v1/chat/completions"),
    },
    Spec {
        id: "huggingface",
        label: "Hugging Face Inference Providers",
        name: None,
        api_format: None,
        default_url: "https://router.huggingface.co/v1/chat/completions",
        base_url: "https://router.huggingface.co/v1",
        key_required: true,
        env_key: None,
        base_url_env: None,
        aliases: &HF_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.0, 0.0),
        gateway_order: Some(13),
        unified_url: None,
    },
    Spec {
        id: "sambanova",
        label: "SambaNova",
        name: None,
        api_format: None,
        default_url: "https://api.sambanova.ai/v1/chat/completions",
        base_url: "https://api.sambanova.ai/v1",
        key_required: true,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.0, 0.0),
        gateway_order: Some(14),
        unified_url: None,
    },
    Spec {
        id: "siliconflow",
        label: "SiliconFlow (International)",
        name: Some("SiliconFlow"),
        api_format: None,
        default_url: "https://api.siliconflow.com/v1/chat/completions",
        base_url: "https://api.siliconflow.com/v1",
        key_required: true,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.0, 0.0),
        gateway_order: Some(15),
        unified_url: None,
    },
    Spec {
        id: "novita",
        label: "Novita AI",
        name: None,
        api_format: None,
        default_url: "https://api.novita.ai/openai/v1/chat/completions",
        base_url: "https://api.novita.ai/openai/v1",
        key_required: true,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.0, 0.0),
        gateway_order: Some(16),
        unified_url: None,
    },
    Spec {
        id: "dashscope",
        label: "Alibaba Cloud Model Studio (International)",
        name: None,
        api_format: None,
        default_url: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions",
        base_url: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
        key_required: true,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.0, 0.0),
        gateway_order: Some(17),
        unified_url: None,
    },
    Spec {
        id: "deepseek",
        label: "DeepSeek",
        name: None,
        api_format: None,
        default_url: "https://api.deepseek.com/v1/chat/completions",
        base_url: "https://api.deepseek.com/v1",
        key_required: true,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.27, 1.1),
        gateway_order: Some(18),
        unified_url: Some("https://api.deepseek.com/v1/chat/completions"),
    },
    Spec {
        id: "kimi",
        label: "Moonshot / Kimi",
        name: None,
        api_format: None,
        default_url: "https://api.moonshot.ai/v1/chat/completions",
        base_url: "https://api.moonshot.ai/v1",
        key_required: true,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.0, 0.0),
        gateway_order: None,
        unified_url: None,
    },
    Spec {
        id: "fireworks",
        label: "Fireworks AI",
        name: None,
        api_format: None,
        default_url: "https://api.fireworks.ai/inference/v1/chat/completions",
        base_url: "https://api.fireworks.ai/inference/v1",
        key_required: true,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.6, 1.8),
        gateway_order: Some(22),
        unified_url: Some("https://api.fireworks.ai/inference/v1/chat/completions"),
    },
    Spec {
        id: "groq",
        label: "Groq",
        name: None,
        api_format: None,
        default_url: "https://api.groq.com/openai/v1/chat/completions",
        base_url: "https://api.groq.com/openai/v1",
        key_required: true,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &CAP_NONE,
        pricing: (0.2, 0.2),
        gateway_order: Some(6),
        unified_url: Some("https://api.groq.com/openai/v1/chat/completions"),
    },
    Spec {
        id: "mistral",
        label: "Mistral",
        name: Some("Mistral AI"),
        api_format: None,
        default_url: "https://api.mistral.ai/v1/chat/completions",
        base_url: "https://api.mistral.ai/v1",
        key_required: true,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (2.0, 6.0),
        gateway_order: Some(19),
        unified_url: Some("https://api.mistral.ai/v1/chat/completions"),
    },
    Spec {
        id: "codestral",
        label: "Codestral",
        name: None,
        api_format: None,
        default_url: "https://codestral.mistral.ai/v1/chat/completions",
        base_url: "https://codestral.mistral.ai/v1",
        key_required: true,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.0, 0.0),
        gateway_order: None,
        unified_url: None,
    },
    Spec {
        id: "cerebras",
        label: "Cerebras",
        name: None,
        api_format: None,
        default_url: "https://api.cerebras.ai/v1/chat/completions",
        base_url: "https://api.cerebras.ai/v1",
        key_required: true,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.0, 0.0),
        gateway_order: Some(21),
        unified_url: None,
    },
    Spec {
        id: "nvidia",
        label: "NVIDIA NIM",
        name: None,
        api_format: None,
        default_url: "https://integrate.api.nvidia.com/v1/chat/completions",
        base_url: "https://integrate.api.nvidia.com/v1",
        key_required: true,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &CAP_REASON_IMAGES,
        pricing: (2.5, 20.0),
        gateway_order: Some(4),
        unified_url: Some("https://integrate.api.nvidia.com/v1/chat/completions"),
    },
    Spec {
        id: "minimax",
        label: "MiniMax",
        name: None,
        api_format: Some("anthropic"),
        default_url: "https://api.minimax.io/anthropic/v1/messages",
        base_url: "https://api.minimax.io/anthropic/v1",
        key_required: true,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.0, 0.0),
        gateway_order: None,
        unified_url: None,
    },
    Spec {
        id: "opencode",
        label: "OpenCode",
        name: None,
        api_format: None,
        default_url: "https://opencode.ai/inference/openai/v1/chat/completions",
        base_url: "https://opencode.ai/inference/openai/v1",
        key_required: false,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.0, 0.0),
        gateway_order: None,
        unified_url: None,
    },
    Spec {
        id: "zen",
        label: "OpenCode Zen",
        name: Some("Zen (OpenCode)"),
        api_format: None,
        default_url: "https://opencode.ai/zen/v1/chat/completions",
        base_url: "https://opencode.ai/zen/v1",
        key_required: false,
        env_key: Some("OPENCODE_API_KEY"),
        base_url_env: Some("OPENCODE_BASE_URL"),
        aliases: &NO_ALIASES,
        capabilities: &CAP_ZEN,
        pricing: (3.0, 15.0),
        gateway_order: Some(7),
        unified_url: Some("https://opencode.ai/zen/v1/chat/completions"),
    },
    Spec {
        id: "opencode-go",
        label: "OpenCode Go",
        name: None,
        api_format: None,
        default_url: "https://opencode.ai/inference/go/openai/v1/chat/completions",
        base_url: "https://opencode.ai/zen/go/v1",
        key_required: true,
        env_key: Some("OPENCODE_GO_API_KEY"),
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &CAP_ZEN,
        pricing: (0.0, 0.0),
        gateway_order: Some(8),
        unified_url: Some("https://opencode.ai/inference/go/openai/v1/chat/completions"),
    },
    Spec {
        id: "wafer",
        label: "Wafer (custom endpoint)",
        name: None,
        api_format: Some("anthropic"),
        default_url: "",
        base_url: "",
        key_required: true,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.0, 0.0),
        gateway_order: None,
        unified_url: None,
    },
    Spec {
        id: "zai",
        label: "Z.AI",
        name: None,
        api_format: Some("anthropic"),
        default_url: "https://api.z.ai/api/anthropic/v1/messages",
        base_url: "https://api.z.ai/api/anthropic/v1",
        key_required: true,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.0, 0.0),
        gateway_order: None,
        unified_url: None,
    },
    Spec {
        id: "xai",
        label: "xAI",
        name: None,
        api_format: None,
        default_url: "https://api.x.ai/v1/chat/completions",
        base_url: "https://api.x.ai/v1",
        key_required: true,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (3.0, 15.0),
        gateway_order: Some(20),
        unified_url: Some("https://api.x.ai/v1/chat/completions"),
    },
    Spec {
        id: "ollama",
        label: "Ollama",
        name: Some("Ollama (Local)"),
        api_format: None,
        default_url: "http://localhost:11434/v1/chat/completions",
        base_url: "http://localhost:11434",
        key_required: false,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &CAP_LOCAL,
        pricing: (0.0, 0.0),
        gateway_order: Some(9),
        unified_url: Some("http://127.0.0.1:11434/v1/chat/completions"),
    },
    Spec {
        id: "lmstudio",
        label: "LM Studio",
        name: Some("LM Studio (Local)"),
        api_format: None,
        default_url: "http://localhost:1234/v1/chat/completions",
        base_url: "http://localhost:1234",
        key_required: false,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &CAP_LOCAL,
        pricing: (0.0, 0.0),
        gateway_order: Some(11),
        unified_url: None,
    },
    Spec {
        id: "llamacpp",
        label: "llama.cpp",
        name: None,
        api_format: None,
        default_url: "http://localhost:8080/v1/chat/completions",
        base_url: "http://localhost:8080",
        key_required: false,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.0, 0.0),
        gateway_order: None,
        unified_url: None,
    },
    Spec {
        id: "vllm",
        label: "vLLM",
        name: Some("vLLM (Local)"),
        api_format: None,
        default_url: "http://localhost:8000/v1/chat/completions",
        base_url: "http://localhost:8000",
        key_required: false,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &CAP_LOCAL,
        pricing: (0.0, 0.0),
        gateway_order: Some(10),
        unified_url: Some("http://127.0.0.1:8000/v1/chat/completions"),
    },
    Spec {
        id: "localai",
        label: "LocalAI",
        name: None,
        api_format: None,
        default_url: "http://localhost:8080/v1/chat/completions",
        base_url: "http://localhost:8080",
        key_required: false,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.0, 0.0),
        gateway_order: None,
        unified_url: None,
    },
    Spec {
        id: "tabby",
        label: "TabbyAPI",
        name: None,
        api_format: None,
        default_url: "http://localhost:5000/v1/chat/completions",
        base_url: "http://localhost:5000",
        key_required: false,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.0, 0.0),
        gateway_order: None,
        unified_url: None,
    },
    Spec {
        id: "textgen",
        label: "Text Generation WebUI",
        name: None,
        api_format: None,
        default_url: "http://localhost:5000/v1/chat/completions",
        base_url: "http://localhost:5000",
        key_required: false,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.0, 0.0),
        gateway_order: None,
        unified_url: None,
    },
    Spec {
        id: "litellm",
        label: "LiteLLM",
        name: None,
        api_format: None,
        default_url: "http://localhost:4000/v1/chat/completions",
        base_url: "http://localhost:4000",
        key_required: false,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.0, 0.0),
        gateway_order: None,
        unified_url: None,
    },
    Spec {
        id: "aphrodite",
        label: "Aphrodite",
        name: None,
        api_format: None,
        default_url: "http://localhost:2242/v1/chat/completions",
        base_url: "http://localhost:2242",
        key_required: false,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.0, 0.0),
        gateway_order: None,
        unified_url: None,
    },
    Spec {
        id: "custom",
        label: "Custom endpoint",
        name: None,
        api_format: None,
        default_url: "",
        base_url: "",
        key_required: false,
        env_key: None,
        base_url_env: None,
        aliases: &NO_ALIASES,
        capabilities: &NO_ALIASES_CAP,
        pricing: (0.0, 0.0),
        gateway_order: None,
        unified_url: None,
    },
];

const NO_ALIASES_CAP: [(&str, bool); 0] = [];

fn upper_env_name(id: &str) -> String {
    id.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_uppercase()
            } else {
                '_'
            }
        })
        .collect()
}

fn env_key_for(spec: &Spec) -> String {
    if !spec.key_required {
        return String::new();
    }
    format!("{}_API_KEY", upper_env_name(spec.id))
}

fn base_url_env_for(spec: &Spec) -> String {
    let name = if spec.id == "zen" {
        "OPENCODE".to_string()
    } else {
        upper_env_name(spec.id)
    };
    format!("{name}_BASE_URL")
}

pub fn build_provider(spec: &Spec) -> Value {
    let api_format = spec.api_format.unwrap_or("openai");
    let mut out = Map::new();
    out.insert("id".into(), Value::String(spec.id.into()));
    out.insert("label".into(), Value::String(spec.label.into()));
    out.insert(
        "name".into(),
        Value::String(spec.name.unwrap_or(spec.label).into()),
    );
    out.insert("apiFormat".into(), Value::String(api_format.into()));
    out.insert("adapterType".into(), Value::String(api_format.into()));
    out.insert("defaultUrl".into(), Value::String(spec.default_url.into()));
    out.insert(
        "chatEndpoint".into(),
        Value::String(spec.default_url.into()),
    );
    out.insert("baseUrl".into(), Value::String(spec.base_url.into()));
    out.insert("keyRequired".into(), Value::Bool(spec.key_required));
    out.insert(
        "envKey".into(),
        Value::String(
            spec.env_key
                .map(str::to_string)
                .unwrap_or_else(|| env_key_for(spec)),
        ),
    );
    out.insert(
        "baseUrlEnv".into(),
        Value::String(
            spec.base_url_env
                .map(str::to_string)
                .unwrap_or_else(|| base_url_env_for(spec)),
        ),
    );
    if !spec.aliases.is_empty() {
        out.insert(
            "apiKeyAliases".into(),
            Value::Array(
                spec.aliases
                    .iter()
                    .map(|a| Value::String((*a).into()))
                    .collect(),
            ),
        );
    }
    if !spec.capabilities.is_empty() {
        let mut caps = Map::new();
        for (key, value) in spec.capabilities {
            caps.insert((*key).into(), Value::Bool(*value));
        }
        out.insert("capabilities".into(), Value::Object(caps));
    }
    let mut pricing = Map::new();
    pricing.insert("input".into(), number(spec.pricing.0));
    pricing.insert("output".into(), number(spec.pricing.1));
    out.insert("defaultPricing".into(), Value::Object(pricing));
    out.insert(
        "gatewayBuiltin".into(),
        Value::Bool(spec.gateway_order.is_some()),
    );
    out.insert(
        "gatewayOrder".into(),
        spec.gateway_order.map(|n| json!(n)).unwrap_or(Value::Null),
    );
    out.insert(
        "unifiedDefaultUrl".into(),
        spec.unified_url
            .map(|u| Value::String(u.into()))
            .unwrap_or(Value::Null),
    );
    Value::Object(out)
}

pub fn unified_provider(spec: &Spec) -> Value {
    let full = build_provider(spec);
    let mut pricing = Map::new();
    if let Some(p) = full.get("defaultPricing").and_then(Value::as_object) {
        for key in ["input", "output"] {
            if let Some(v) = p.get(key) {
                pricing.insert(key.to_string(), v.clone());
            }
        }
    }
    let mut out = Map::new();
    for key in ["id", "label", "apiFormat", "defaultUrl", "keyRequired"] {
        if let Some(v) = full.get(key) {
            out.insert(key.to_string(), v.clone());
        }
    }
    out.insert(
        "label".into(),
        full.get("name").cloned().unwrap_or(Value::Null),
    );
    out.insert("defaultPricing".into(), Value::Object(pricing));
    Value::Object(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_derived_fields() {
        let openai = build_provider(&SPECS[0]);
        assert_eq!(openai["envKey"], json!("OPENAI_API_KEY"));
        assert_eq!(openai["baseUrlEnv"], json!("OPENAI_BASE_URL"));
        assert_eq!(openai["gatewayBuiltin"], json!(true));
        let zen = build_provider(&SPECS[22]);
        assert_eq!(zen["envKey"], json!("OPENCODE_API_KEY"));
        assert_eq!(zen["baseUrlEnv"], json!("OPENCODE_BASE_URL"));
    }
}
