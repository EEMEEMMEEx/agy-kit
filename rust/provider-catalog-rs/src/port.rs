//! The Rust port of `packages/gateway/src/provider-catalog.ts`.
//!
//! `getProviderApiKey` stays in TypeScript because it defaults to `process.env`.

#![forbid(unsafe_code)]

use serde_json::{Map, Value};

struct DefSpec {
    id: &'static str,
    name: &'static str,
    base_url: &'static str,
    adapter_type: &'static str,
    key_required: bool,
    env_key_override: Option<&'static str>,
    base_url_env_override: Option<&'static str>,
    capabilities: Option<(bool, bool, Option<bool>)>,
    api_key_aliases: Option<&'static [&'static str]>,
}

fn upper_snake(id: &str) -> String {
    let mut out = String::with_capacity(id.len());
    let mut in_sep = false;
    for ch in id.chars() {
        if ch.is_ascii_alphanumeric() {
            if in_sep && !out.is_empty() {
                out.push('_');
            }
            in_sep = false;
            out.push(ch.to_ascii_uppercase());
        } else {
            in_sep = true;
        }
    }
    out
}

fn env_key_for(spec: &DefSpec) -> String {
    if let Some(k) = spec.env_key_override {
        return k.to_string();
    }
    if !spec.key_required {
        return String::new();
    }
    format!("{}_API_KEY", upper_snake(spec.id))
}

fn base_url_env_for(spec: &DefSpec) -> String {
    if let Some(k) = spec.base_url_env_override {
        return k.to_string();
    }
    let prefix = if spec.id == "zen" {
        "OPENCODE".to_string()
    } else {
        upper_snake(spec.id)
    };
    format!("{prefix}_BASE_URL")
}

// Reconstructed from `packages/shared/src/providers.mjs` (`gatewayOrder !== null`, sorted ascending).
const BUILTIN_DEFS: &[DefSpec] = &[
    DefSpec {
        id: "openai",
        name: "OpenAI",
        base_url: "https://api.openai.com/v1",
        adapter_type: "openai",
        key_required: true,
        env_key_override: None,
        base_url_env_override: None,
        capabilities: Some((true, true, Some(true))),
        api_key_aliases: None,
    },
    DefSpec {
        id: "anthropic",
        name: "Anthropic",
        base_url: "https://api.anthropic.com/v1",
        adapter_type: "anthropic",
        key_required: true,
        env_key_override: None,
        base_url_env_override: None,
        capabilities: Some((true, true, Some(true))),
        api_key_aliases: None,
    },
    DefSpec {
        id: "google",
        name: "Google Gemini",
        base_url: "https://generativelanguage.googleapis.com",
        adapter_type: "google",
        key_required: true,
        env_key_override: None,
        base_url_env_override: None,
        capabilities: Some((false, true, Some(true))),
        api_key_aliases: None,
    },
    DefSpec {
        id: "nvidia",
        name: "NVIDIA NIM",
        base_url: "https://integrate.api.nvidia.com/v1",
        adapter_type: "openai",
        key_required: true,
        env_key_override: None,
        base_url_env_override: None,
        capabilities: Some((true, true, None)),
        api_key_aliases: None,
    },
    DefSpec {
        id: "openrouter",
        name: "OpenRouter",
        base_url: "https://openrouter.ai/api/v1",
        adapter_type: "openai",
        key_required: true,
        env_key_override: None,
        base_url_env_override: None,
        capabilities: Some((true, true, None)),
        api_key_aliases: None,
    },
    DefSpec {
        id: "groq",
        name: "Groq",
        base_url: "https://api.groq.com/openai/v1",
        adapter_type: "openai",
        key_required: true,
        env_key_override: None,
        base_url_env_override: None,
        capabilities: Some((false, false, None)),
        api_key_aliases: None,
    },
    DefSpec {
        id: "zen",
        name: "Zen (OpenCode)",
        base_url: "https://opencode.ai/zen/v1",
        adapter_type: "openai",
        key_required: false,
        env_key_override: Some("OPENCODE_API_KEY"),
        base_url_env_override: Some("OPENCODE_BASE_URL"),
        capabilities: Some((true, false, None)),
        api_key_aliases: None,
    },
    DefSpec {
        id: "opencode-go",
        name: "OpenCode Go",
        base_url: "https://opencode.ai/zen/go/v1",
        adapter_type: "openai",
        key_required: true,
        env_key_override: Some("OPENCODE_GO_API_KEY"),
        base_url_env_override: None,
        capabilities: Some((true, false, None)),
        api_key_aliases: None,
    },
    DefSpec {
        id: "ollama",
        name: "Ollama (Local)",
        base_url: "http://localhost:11434",
        adapter_type: "openai",
        key_required: false,
        env_key_override: None,
        base_url_env_override: None,
        capabilities: Some((false, true, None)),
        api_key_aliases: None,
    },
    DefSpec {
        id: "vllm",
        name: "vLLM (Local)",
        base_url: "http://localhost:8000",
        adapter_type: "openai",
        key_required: false,
        env_key_override: None,
        base_url_env_override: None,
        capabilities: Some((false, true, None)),
        api_key_aliases: None,
    },
    DefSpec {
        id: "lmstudio",
        name: "LM Studio (Local)",
        base_url: "http://localhost:1234",
        adapter_type: "openai",
        key_required: false,
        env_key_override: None,
        base_url_env_override: None,
        capabilities: Some((false, true, None)),
        api_key_aliases: None,
    },
    DefSpec {
        id: "together",
        name: "Together AI",
        base_url: "https://api.together.ai/v1",
        adapter_type: "openai",
        key_required: true,
        env_key_override: None,
        base_url_env_override: None,
        capabilities: None,
        api_key_aliases: None,
    },
    DefSpec {
        id: "huggingface",
        name: "Hugging Face Inference Providers",
        base_url: "https://router.huggingface.co/v1",
        adapter_type: "openai",
        key_required: true,
        env_key_override: None,
        base_url_env_override: None,
        capabilities: None,
        api_key_aliases: Some(&["HF_TOKEN"]),
    },
    DefSpec {
        id: "sambanova",
        name: "SambaNova",
        base_url: "https://api.sambanova.ai/v1",
        adapter_type: "openai",
        key_required: true,
        env_key_override: None,
        base_url_env_override: None,
        capabilities: None,
        api_key_aliases: None,
    },
    DefSpec {
        id: "siliconflow",
        name: "SiliconFlow",
        base_url: "https://api.siliconflow.com/v1",
        adapter_type: "openai",
        key_required: true,
        env_key_override: None,
        base_url_env_override: None,
        capabilities: None,
        api_key_aliases: None,
    },
    DefSpec {
        id: "novita",
        name: "Novita AI",
        base_url: "https://api.novita.ai/openai/v1",
        adapter_type: "openai",
        key_required: true,
        env_key_override: None,
        base_url_env_override: None,
        capabilities: None,
        api_key_aliases: None,
    },
    DefSpec {
        id: "dashscope",
        name: "Alibaba Cloud Model Studio (International)",
        base_url: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
        adapter_type: "openai",
        key_required: true,
        env_key_override: None,
        base_url_env_override: None,
        capabilities: None,
        api_key_aliases: None,
    },
    DefSpec {
        id: "deepseek",
        name: "DeepSeek",
        base_url: "https://api.deepseek.com/v1",
        adapter_type: "openai",
        key_required: true,
        env_key_override: None,
        base_url_env_override: None,
        capabilities: None,
        api_key_aliases: None,
    },
    DefSpec {
        id: "mistral",
        name: "Mistral AI",
        base_url: "https://api.mistral.ai/v1",
        adapter_type: "openai",
        key_required: true,
        env_key_override: None,
        base_url_env_override: None,
        capabilities: None,
        api_key_aliases: None,
    },
    DefSpec {
        id: "xai",
        name: "xAI",
        base_url: "https://api.x.ai/v1",
        adapter_type: "openai",
        key_required: true,
        env_key_override: None,
        base_url_env_override: None,
        capabilities: None,
        api_key_aliases: None,
    },
    DefSpec {
        id: "cerebras",
        name: "Cerebras",
        base_url: "https://api.cerebras.ai/v1",
        adapter_type: "openai",
        key_required: true,
        env_key_override: None,
        base_url_env_override: None,
        capabilities: None,
        api_key_aliases: None,
    },
    DefSpec {
        id: "fireworks",
        name: "Fireworks AI",
        base_url: "https://api.fireworks.ai/inference/v1",
        adapter_type: "openai",
        key_required: true,
        env_key_override: None,
        base_url_env_override: None,
        capabilities: None,
        api_key_aliases: None,
    },
    DefSpec {
        id: "workers-ai",
        name: "Cloudflare Workers AI",
        base_url: "https://api.cloudflare.com/client/v4/accounts/ACCOUNT_ID/ai/v1",
        adapter_type: "openai",
        key_required: true,
        env_key_override: None,
        base_url_env_override: None,
        capabilities: None,
        api_key_aliases: None,
    },
];

fn spec_to_value(spec: &DefSpec) -> Value {
    let mut map = Map::new();
    map.insert("id".into(), Value::String(spec.id.into()));
    map.insert("name".into(), Value::String(spec.name.into()));
    map.insert("envKey".into(), Value::String(env_key_for(spec)));
    map.insert("baseUrl".into(), Value::String(spec.base_url.into()));
    map.insert(
        "adapterType".into(),
        Value::String(spec.adapter_type.into()),
    );
    if let Some((reasoning, images, system_messages)) = spec.capabilities {
        let mut cap_map = Map::new();
        cap_map.insert("supportsReasoning".into(), Value::Bool(reasoning));
        cap_map.insert("supportsImages".into(), Value::Bool(images));
        if let Some(ssm) = system_messages {
            cap_map.insert("supportsSystemMessages".into(), Value::Bool(ssm));
        }
        map.insert("capabilities".into(), Value::Object(cap_map));
    }
    map.insert("baseUrlEnv".into(), Value::String(base_url_env_for(spec)));
    if let Some(aliases) = spec.api_key_aliases {
        map.insert(
            "apiKeyAliases".into(),
            Value::Array(aliases.iter().map(|s| Value::String((*s).into())).collect()),
        );
    }
    Value::Object(map)
}

/// Port of `getProviderDefinition` (`packages/gateway/src/provider-catalog.ts:30`).
pub fn get_provider_definition(id: String) -> Result<Option<Value>, String> {
    Ok(BUILTIN_DEFS
        .iter()
        .find(|def| def.id == id)
        .map(spec_to_value))
}
