//! The Rust port of `packages/gateway/src/opencode-endpoints.ts`.
//!
//! `endpointError` stays in TypeScript so callers receive a real `Error` instance.

#![forbid(unsafe_code)]

use serde_json::{Map, Value};

const RESPONSES_MODELS: &[&str] = &[
    "grok-4.6",
    "gpt-5.6-luna",
    "muse-spark-1.3-contributor",
    "muse-spark-1.2-contributor",
];

const MESSAGES_MODELS: &[&str] = &[
    "minimax-m3",
    "minimax-m2.7",
    "minimax-m2.5",
    "qwen3.8-max",
    "qwen3.8-flash",
    "qwen3.7-max",
    "qwen3.7-plus",
    "qwen3.6-plus",
];

const ZEN_RESPONSES_MODELS: &[&str] = &[
    "gpt-6-astra",
    "gpt-5.6-sol",
    "gpt-5.6-terra",
    "gpt-5.6-luna",
    "gpt-5.5",
    "gpt-5.5-pro",
    "gpt-5.4",
    "gpt-5.4-pro",
    "gpt-5.4-mini",
    "gpt-5.4-nano",
    "gpt-5.3-codex",
    "gpt-5.3-codex-spark",
    "gpt-5.2",
    "gpt-5.2-codex",
    "gpt-5.1",
    "gpt-5.1-codex",
    "gpt-5.1-codex-max",
    "gpt-5.1-codex-mini",
    "gpt-5",
    "gpt-5-codex",
    "gpt-5-nano",
    "grok-4.6",
    "grok-4.5",
    "grok-build-0.1",
    "muse-spark-1.3",
    "muse-spark-1.2",
];

const ZEN_MESSAGES_MODELS: &[&str] = &[
    "claude-fable-5-1",
    "claude-fable-5",
    "claude-opus-5",
    "claude-opus-4-8",
    "claude-opus-4-7",
    "claude-opus-4-6",
    "claude-opus-4-5",
    "claude-sonnet-5",
    "claude-sonnet-4-6",
    "claude-sonnet-4-5",
    "claude-haiku-4-5",
    "qwen3.7-max",
    "qwen3.7-plus",
    "qwen3.6-plus",
    "qwen3.5-plus",
];

const ZEN_GOOGLE_NATIVE_MODELS: &[&str] = &[
    "gemini-3.8-flash",
    "gemini-3.7-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.1-pro",
    "gemini-3-flash",
];

fn normalize_id(model_id: &str) -> String {
    model_id
        .strip_prefix("models/")
        .unwrap_or(model_id)
        .to_lowercase()
}

fn is_js_undefined(v: &Value) -> bool {
    matches!(v, Value::Object(m) if m.len() == 1 && m.get("$undefined") == Some(&Value::Bool(true)))
}

fn is_marker_map(m: &Map<String, Value>) -> bool {
    const MARKERS: &[&str] = &[
        "$undefined",
        "$utf16",
        "$num",
        "$bigint",
        "$date",
        "$regexp",
        "$bytes",
        "$buffer",
        "$map",
        "$set",
        "$object",
    ];
    m.len() == 1
        && m.keys()
            .next()
            .is_some_and(|k| MARKERS.contains(&k.as_str()))
}

fn unwrap_object(v: &Value) -> Option<&Map<String, Value>> {
    match v {
        Value::Object(m) => {
            if m.len() == 1
                && let Some(Value::Object(inner)) = m.get("$object")
            {
                return Some(inner);
            }
            (!is_marker_map(m)).then_some(m)
        }
        _ => None,
    }
}

fn js_entries(v: &Value) -> Result<Vec<(String, Value)>, String> {
    if v.is_null() || is_js_undefined(v) {
        return Err("TypeError: Cannot convert undefined or null to object".to_string());
    }
    if let Some(m) = unwrap_object(v) {
        return Ok(m.iter().map(|(k, val)| (k.clone(), val.clone())).collect());
    }
    match v {
        Value::Array(arr) => Ok(arr
            .iter()
            .enumerate()
            .map(|(i, val)| (i.to_string(), val.clone()))
            .collect()),
        Value::String(s) => Ok(s
            .encode_utf16()
            .enumerate()
            .filter_map(|(i, u)| {
                char::from_u32(u32::from(u)).map(|c| (i.to_string(), Value::String(c.to_string())))
            })
            .collect()),
        _ => Ok(Vec::new()),
    }
}

fn js_get_prop<'a>(v: &'a Value, key: &str) -> Result<Option<&'a Value>, String> {
    if v.is_null() {
        return Err(format!(
            "TypeError: Cannot read properties of null (reading '{key}')"
        ));
    }
    if is_js_undefined(v) {
        return Err(format!(
            "TypeError: Cannot read properties of undefined (reading '{key}')"
        ));
    }
    Ok(unwrap_object(v).and_then(|m| m.get(key)))
}

fn check_gateway(alias: &str, model: Option<&Value>, gateway: &str, warnings: &mut Vec<String>) {
    let Some(val) = model else {
        return;
    };
    let items: &[Value] = match val {
        Value::Array(arr) => arr,
        other => std::slice::from_ref(other),
    };
    for item in items {
        let Some(m) = item.as_str() else {
            continue;
        };
        let endpoint = if gateway == "zen" {
            get_zen_endpoint_str(m)
        } else {
            get_go_endpoint_str(m)
        };
        if endpoint == "google-native" {
            warnings.push(format!(
                "{alias} \u{2192} {gateway}:{m} requires a Google-native endpoint, which this proxy does not support. Remap to a chat/responses/messages model."
            ));
        }
    }
}

fn get_go_endpoint_str(model_id: &str) -> &'static str {
    let id = normalize_id(model_id);
    if RESPONSES_MODELS.contains(&id.as_str()) {
        "responses"
    } else if MESSAGES_MODELS.contains(&id.as_str()) {
        "messages"
    } else {
        "unknown"
    }
}

fn get_zen_endpoint_str(model_id: &str) -> &'static str {
    let id = normalize_id(model_id);
    if ZEN_RESPONSES_MODELS.contains(&id.as_str()) {
        "responses"
    } else if ZEN_MESSAGES_MODELS.contains(&id.as_str()) {
        "messages"
    } else if ZEN_GOOGLE_NATIVE_MODELS.contains(&id.as_str()) {
        "google-native"
    } else {
        "unknown"
    }
}

/// Port of `getGoEndpoint` (`packages/gateway/src/opencode-endpoints.ts:38`).
pub fn get_go_endpoint(model_id: String) -> Result<String, String> {
    Ok(get_go_endpoint_str(&model_id).to_string())
}

/// Port of `isGoChatCompatible` (`packages/gateway/src/opencode-endpoints.ts:46`).
pub fn is_go_chat_compatible(model_id: String) -> Result<bool, String> {
    Ok(!matches!(
        get_go_endpoint_str(&model_id),
        "responses" | "messages"
    ))
}

/// Port of `getZenEndpoint` (`packages/gateway/src/opencode-endpoints.ts:81`).
pub fn get_zen_endpoint(model_id: String) -> Result<String, String> {
    Ok(get_zen_endpoint_str(&model_id).to_string())
}

/// Port of `findEndpointMismatches` (`packages/gateway/src/opencode-endpoints.ts:108`).
pub fn find_endpoint_mismatches(provider_map: Value) -> Result<Vec<String>, String> {
    let entries = js_entries(&provider_map)?;
    let mut warnings = Vec::new();
    let mut default_entry: Option<Value> = None;

    for (alias, per_provider) in entries {
        if alias == "default" {
            default_entry = Some(per_provider);
            continue;
        }
        check_gateway(
            &alias,
            js_get_prop(&per_provider, "opencode-go")?,
            "opencode-go",
            &mut warnings,
        );
        check_gateway(
            &alias,
            js_get_prop(&per_provider, "zen")?,
            "zen",
            &mut warnings,
        );
    }

    if let Some(defaults) = default_entry.filter(|v| {
        !v.is_null()
            && !is_js_undefined(v)
            && v != &Value::Bool(false)
            && v != &Value::String(String::new())
            && v != &Value::from(0)
    }) {
        check_gateway(
            "default",
            js_get_prop(&defaults, "opencode-go")?,
            "opencode-go",
            &mut warnings,
        );
        check_gateway(
            "default",
            js_get_prop(&defaults, "zen")?,
            "zen",
            &mut warnings,
        );
    }

    Ok(warnings)
}

/// Port of `findGoEndpointMismatches` (`packages/gateway/src/opencode-endpoints.ts:137`).
pub fn find_go_endpoint_mismatches(provider_map: Value) -> Result<Vec<String>, String> {
    find_endpoint_mismatches(provider_map)
}
