//! The Rust port of `packages/shared/src/schema.mjs`.
#![forbid(unsafe_code)]

use serde_json::{Map, Value, json};
use url::Url;

const UNSAFE_KEYS: [&str; 3] = ["__proto__", "constructor", "prototype"];

fn undefined() -> Value {
    crate::js::undefined()
}

fn is_undefined(v: &Value) -> bool {
    crate::js::is_undefined(v)
}

fn is_marker(v: &Value) -> bool {
    v.as_object().is_some_and(|o| {
        o.len() == 1
            && ["$undefined", "$num", "$bigint", "$utf16", "$object"]
                .iter()
                .any(|k| o.contains_key(*k))
    })
}

fn js_truthy(v: &Value) -> bool {
    if is_undefined(v) {
        return false;
    }
    if let Some(o) = v.as_object() {
        if let Some(s) = o.get("$num").and_then(Value::as_str) {
            return !matches!(s, "NaN" | "0" | "-0");
        }
        if let Some(s) = o.get("$bigint").and_then(Value::as_str) {
            return s != "0";
        }
    }
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

fn js_string(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => crate::js::number_to_string(n.as_f64().unwrap_or(f64::NAN)),
        Value::Bool(b) => b.to_string(),
        Value::Null => "null".into(),
        Value::Array(a) => a
            .iter()
            .map(|x| {
                if x.is_null() {
                    String::new()
                } else {
                    js_string(x)
                }
            })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(o) => {
            if is_undefined(v) {
                return "undefined".into();
            }
            if let Some(s) = o.get("$num").and_then(Value::as_str) {
                return match s {
                    "NaN" | "Infinity" | "-Infinity" => s.to_string(),
                    "-0" => "0".into(),
                    other => other
                        .parse::<f64>()
                        .map(crate::js::number_to_string)
                        .unwrap_or_else(|_| other.to_string()),
                };
            }
            if let Some(u) = o.get("$utf16").and_then(Value::as_array) {
                let units = u
                    .iter()
                    .filter_map(|x| x.as_u64().and_then(|n| u16::try_from(n).ok()))
                    .collect::<Vec<_>>();
                return String::from_utf16_lossy(&units);
            }
            if let Some(s) = o.get("$bigint").and_then(Value::as_str) {
                return s.to_string();
            }
            "[object Object]".into()
        }
    }
}

fn prop<'a>(o: &'a Map<String, Value>, key: &str) -> Option<&'a Value> {
    o.get(key).filter(|v| !is_undefined(v))
}

/// JS `a || b || c`: the first truthy value, or the fallback.
fn or_value(o: &Map<String, Value>, keys: &[&str], fallback: Value) -> Value {
    keys.iter()
        .find_map(|k| prop(o, k).filter(|v| js_truthy(v)))
        .cloned()
        .unwrap_or(fallback)
}

fn opt<'a>(opts: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    let v = opts?.as_object()?.get(key)?;
    (!is_undefined(v)).then_some(v)
}

fn is_plain_object(v: &Value) -> bool {
    v.is_object() && !is_marker(v)
}

fn is_safe_key_str(key: &str) -> bool {
    !key.is_empty() && !UNSAFE_KEYS.contains(&key)
}

fn scan_unsafe(v: &Value, recursive: bool) -> bool {
    if let Some(a) = v.as_array() {
        return recursive && a.iter().any(|x| scan_unsafe(x, true));
    }
    if !is_plain_object(v) {
        return false;
    }
    let o = match v.as_object() {
        Some(o) => o,
        None => return false,
    };
    o.iter().any(|(k, child)| {
        UNSAFE_KEYS.contains(&k.as_str())
            || (recursive
                && (is_plain_object(child) || child.is_array())
                && scan_unsafe(child, true))
    })
}

fn fail(errors: &[&str]) -> Value {
    json!({ "ok": false, "errors": errors, "value": Value::Null })
}

fn fail_owned(errors: Vec<String>) -> Value {
    json!({ "ok": false, "errors": errors, "value": Value::Null })
}

fn fail_url(code: &str, message: &str) -> Value {
    json!({ "ok": false, "code": code, "errors": [message], "value": Value::Null })
}

/// Port of `isSafeKey` (`packages/shared/src/schema.mjs:4`).
pub fn is_safe_key(key: Value) -> Result<Value, String> {
    Ok(Value::Bool(match &key {
        Value::String(s) => is_safe_key_str(s),
        _ => false,
    }))
}

/// Port of `hasUnsafeKey` (`packages/shared/src/schema.mjs:14`).
pub fn has_unsafe_key(value: Value, arg1: Value) -> Result<Value, String> {
    if arg1.is_null() {
        return Err("TypeError: Cannot read properties of null (reading 'recursive')".into());
    }
    let opts = (!is_undefined(&arg1)).then_some(&arg1);
    let recursive = opt(opts, "recursive").is_some_and(js_truthy);
    Ok(Value::Bool(scan_unsafe(&value, recursive)))
}

/// Port of `validateHttpUrl` (`packages/shared/src/schema.mjs:28`).
pub fn validate_http_url(value: Value, arg1: Value) -> Result<Value, String> {
    if arg1.is_null() {
        return Err("TypeError: Cannot read properties of null (reading 'allowLocal')".into());
    }
    let opts = (!is_undefined(&arg1)).then_some(&arg1);
    let allow_local = opt(opts, "allowLocal").is_none_or(js_truthy);
    let allow_credentials = opt(opts, "allowEmbeddedCredentials").is_some_and(js_truthy);
    let text = match &value {
        Value::String(s) if !s.trim().is_empty() => s.trim(),
        _ => return Ok(fail_url("required", "URL is required")),
    };
    let url = match Url::parse(text) {
        Ok(u) => u,
        Err(_) => return Ok(fail_url("invalid", "Invalid URL: Invalid URL")), // recorded-literal: V8's URL parse error message
    };
    let protocol = format!("{}:", url.scheme());
    if protocol != "http:" && protocol != "https:" {
        return Ok(fail_url("protocol", "URL must use http or https"));
    }
    if !allow_credentials
        && (!url.username().is_empty() || url.password().is_some_and(|p| !p.is_empty()))
    {
        return Ok(fail_url(
            "embedded-credentials",
            "URL must not embed credentials",
        ));
    }
    let host = url.host_str().unwrap_or("");
    let normalized = host.trim_start_matches('[').trim_end_matches(']');
    if !allow_local
        && matches!(
            normalized.to_ascii_lowercase().as_str(),
            "localhost" | "127.0.0.1" | "::1" | "0.0.0.0"
        )
    {
        return Ok(fail_url("local-disallowed", "Local URLs are not allowed"));
    }
    Ok(json!({ "ok": true, "code": Value::Null, "errors": [], "value": url.to_string() }))
}

/// Port of `validateProviderConfig` (`packages/shared/src/schema.mjs:51`).
pub fn validate_provider_config(input: Value) -> Result<Value, String> {
    let o = match input.as_object().filter(|_| is_plain_object(&input)) {
        Some(o) => o,
        None => return Ok(fail(&["Provider config must be an object"])),
    };
    let mut errors = Vec::new();
    if scan_unsafe(&input, false) {
        errors.push("Provider config contains unsafe keys".to_string());
    }
    let id = js_string(&or_value(o, &["id"], Value::String(String::new())));
    let id = id.trim().to_string();
    if !is_safe_key_str(&id) {
        errors.push("id is required".to_string());
    }
    let api_format = js_string(&or_value(
        o,
        &["apiFormat", "protocol"],
        Value::String("openai".into()),
    ));
    let api_format = api_format.trim().to_string();
    let endpoint = or_value(o, &["chatEndpoint", "baseUrl", "defaultUrl"], Value::Null);
    let url_result = validate_http_url(endpoint, undefined())?;
    if url_result["ok"] != Value::Bool(true) {
        for e in url_result["errors"].as_array().into_iter().flatten() {
            errors.push(format!("endpoint: {}", js_string(e)));
        }
    }
    if let Some(k) = prop(o, "apiKey")
        && !k.is_string()
    {
        errors.push("apiKey must be a string".to_string());
    }
    let value = match &url_result["value"] {
        Value::String(s) => s.clone(),
        _ => String::new(),
    };
    Ok(json!({
        "ok": errors.is_empty(),
        "errors": errors,
        "value": {
            "id": id,
            "name": js_string(&or_value(o, &["name"], Value::String(id.clone()))),
            "apiFormat": api_format,
            "baseUrl": value,
            "chatEndpoint": value,
        }
    }))
}

/// Port of `validateCustomModelRecord` (`packages/shared/src/schema.mjs:69`).
pub fn validate_custom_model_record(input: Value) -> Result<Value, String> {
    let o = match input.as_object().filter(|_| is_plain_object(&input)) {
        Some(o) => o,
        None => return Ok(fail(&["Model record must be an object"])),
    };
    let mut errors = Vec::new();
    if scan_unsafe(&input, false) {
        errors.push("Model record contains unsafe keys".to_string());
    }
    let id = js_string(&or_value(o, &["id"], Value::String(String::new())));
    let id = id.trim().to_string();
    let provider = js_string(&or_value(o, &["provider"], Value::String(String::new())));
    let provider = provider.trim().to_string();
    let model_id = js_string(&or_value(
        o,
        &["modelId", "externalModelName"],
        Value::String(String::new()),
    ));
    let model_id = model_id.trim().to_string();
    if !is_safe_key_str(&id) {
        errors.push("id is required".to_string());
    }
    if !is_safe_key_str(&provider) {
        errors.push("provider is required".to_string());
    }
    if model_id.is_empty() {
        errors.push("modelId is required".to_string());
    }
    let api_url = or_value(o, &["apiUrl", "baseUrl"], Value::Null);
    let url_result = validate_http_url(api_url, undefined())?;
    if url_result["ok"] != Value::Bool(true) {
        for e in url_result["errors"].as_array().into_iter().flatten() {
            errors.push(format!("apiUrl: {}", js_string(e)));
        }
    }
    let headers = or_value(o, &["customHeaders"], Value::Null);
    if !is_undefined(&headers) && prop(o, "customHeaders").is_some() && !is_plain_object(&headers) {
        errors.push("customHeaders must be an object".to_string());
    }
    if js_truthy(&headers) && scan_unsafe(&headers, false) {
        errors.push("customHeaders contains unsafe keys".to_string());
    }
    let value = match &url_result["value"] {
        Value::String(s) => s.clone(),
        _ => String::new(),
    };
    let enabled = prop(o, "enabled") != Some(&Value::Bool(false));
    Ok(json!({
        "ok": errors.is_empty(),
        "errors": errors,
        "value": {
            "id": id,
            "name": js_string(&or_value(o, &["name"], Value::String(model_id.clone()))),
            "provider": provider,
            "apiFormat": js_string(&or_value(o, &["apiFormat"], Value::String("openai".into()))),
            "apiUrl": value,
            "modelId": model_id,
            "enabled": enabled,
            "customHeaders": if js_truthy(&headers) { headers } else { json!({}) },
        }
    }))
}

/// Port of `validateKitConfig` (`packages/shared/src/schema.mjs:99`).
pub fn validate_kit_config(input: Value) -> Result<Value, String> {
    let o = match input.as_object().filter(|_| is_plain_object(&input)) {
        Some(o) => o,
        None => return Ok(fail(&["Kit config must be an object"])),
    };
    let mut errors = Vec::new();
    if scan_unsafe(&input, true) {
        errors.push("Kit config contains unsafe keys".to_string());
    }
    if let Some(schema) = prop(o, "schema")
        && schema != &Value::from(1)
    {
        errors.push("Unsupported kit config schema".to_string());
    }
    if let Some(providers) = prop(o, "providers")
        && !providers.is_array()
    {
        errors.push("providers must be an array".to_string());
    }
    if let Some(pricing) = prop(o, "pricingOverrides")
        && !is_plain_object(pricing)
    {
        errors.push("pricingOverrides must be an object".to_string());
    }
    Ok(json!({
        "ok": errors.is_empty(),
        "errors": errors,
        "value": {
            "schema": 1,
            "providers": or_value(o, &["providers"], json!([])),
            "pricingOverrides": or_value(o, &["pricingOverrides"], json!({})),
        }
    }))
}

fn valid_route_model(v: &Value) -> bool {
    match v {
        Value::String(s) => !s.trim().is_empty(),
        Value::Array(a) => {
            !a.is_empty()
                && a.iter().all(|x| match x {
                    Value::String(s) => !s.trim().is_empty(),
                    _ => false,
                })
        }
        _ => false,
    }
}

/// Port of `validateGatewayModelsMap` (`packages/shared/src/schema.mjs:113`).
pub fn validate_gateway_models_map(input: Value) -> Result<Value, String> {
    if !input.is_object() || input.is_array() {
        return Ok(fail(&["Model configuration must be an object"]));
    }
    if scan_unsafe(&input, true) {
        return Ok(fail(&["Model configuration contains unsafe keys"]));
    }
    let o = match input.as_object() {
        Some(o) => o,
        None => return Ok(fail(&["Model configuration must be an object"])),
    };
    if let Some(mode) = prop(o, "_routing_mode") {
        let valid = match mode {
            Value::String(s) => matches!(s.as_str(), "priority-chain" | "per-model-per-provider"),
            _ => false,
        };
        if !valid {
            return Ok(fail(&["Invalid routing mode"]));
        }
    }
    if let Some(pm) = prop(o, "_provider_models") {
        if !pm.is_object() || pm.is_array() || is_marker(pm) {
            return Ok(fail(&["Provider model map must be an object"]));
        }
        for routes in pm.as_object().into_iter().flat_map(|m| m.values()) {
            if !routes.is_object() || routes.is_array() || is_marker(routes) {
                return Ok(fail(&["Every model needs a provider map"]));
            }
            for model in routes.as_object().into_iter().flat_map(|m| m.values()) {
                if !valid_route_model(model) {
                    return Ok(fail(&[
                        "Provider routes must contain a model name or a nonempty fallback list",
                    ]));
                }
            }
        }
    }
    if let Some(t) = prop(o, "_compaction_threshold") {
        let n = t.as_f64();
        if n.is_none_or(|x| !x.is_finite() || x <= 0.0 || x >= 1.0) {
            return Ok(fail(&["Compaction threshold must be between 0 and 1"]));
        }
    }
    if let Some(t) = prop(o, "_compaction_tail_turns") {
        let n = t.as_f64();
        if n.is_none_or(|x| !x.is_finite() || x.fract() != 0.0 || x < 1.0) {
            return Ok(fail(&["Compaction must retain at least one turn"]));
        }
    }
    if let Some(windows) = prop(o, "_context_windows") {
        let bad = !windows.is_object()
            || windows.is_array()
            || is_marker(windows)
            || windows
                .as_object()
                .is_some_and(|m| m.values().any(|v| !is_positive_int(v, 256)));
        if bad {
            return Ok(fail(&[
                "Context windows must contain positive token limits (at least 256)",
            ]));
        }
    }
    if let Some(caps) = prop(o, "_model_capabilities") {
        if !caps.is_object() || caps.is_array() || is_marker(caps) {
            return Ok(fail(&["Model capabilities must be an alias map"]));
        }
        for entry in caps.as_object().into_iter().flat_map(|m| m.values()) {
            if !entry.is_object() || entry.is_array() || is_marker(entry) {
                return Ok(fail(&["Model capabilities must contain objects"]));
            }
            let entry_map = entry.as_object().into_iter().next().into_iter();
            for key in ["supportsVision", "supportsThinking"] {
                if let Some(v) = entry_map.clone().find_map(|m| m.get(key))
                    && !v.is_boolean()
                {
                    return Ok(fail_owned(vec![format!("{key} must be a boolean")]));
                }
            }
        }
    }
    Ok(json!({ "ok": true, "errors": [], "value": input }))
}

fn is_positive_int(v: &Value, min: i64) -> bool {
    v.as_i64().is_some_and(|n| n >= min)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_keys_and_unsafe_scan() -> Result<(), String> {
        assert_eq!(is_safe_key(Value::String("ok".into()))?, Value::Bool(true));
        assert_eq!(
            is_safe_key(Value::String("__proto__".into()))?,
            Value::Bool(false)
        );
        assert_eq!(
            has_unsafe_key(json!({"a": {"constructor": 1}}), json!({"recursive": true}))?,
            Value::Bool(true)
        );
        Ok(())
    }

    #[test]
    fn url_and_provider_validation() -> Result<(), String> {
        let ok = validate_http_url(Value::String("HTTP://Example.COM:80/a".into()), undefined())?;
        assert_eq!(ok["value"], Value::String("http://example.com/a".into()));
        let bad = validate_http_url(Value::String("ftp://x".into()), undefined())?;
        assert_eq!(bad["code"], Value::String("protocol".into()));
        let p = validate_provider_config(json!({"id": "p1", "baseUrl": "https://x.io"}))?;
        assert_eq!(p["ok"], Value::Bool(true));
        Ok(())
    }

    #[test]
    fn gateway_map_validation() -> Result<(), String> {
        let ok = validate_gateway_models_map(json!({"_routing_mode": "priority-chain"}))?;
        assert_eq!(ok["ok"], Value::Bool(true));
        let bad = validate_gateway_models_map(json!({"_routing_mode": "nope"}))?;
        assert_eq!(
            bad["errors"][0],
            Value::String("Invalid routing mode".into())
        );
        Ok(())
    }
}
