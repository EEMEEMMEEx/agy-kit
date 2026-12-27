//! The Rust port of `packages/patcher/src/schemaValidator.ts`.
#![forbid(unsafe_code)]

use crate::js::{self, is_undefined};
use serde_json::{Map, Value, json};
use std::collections::HashSet;
use url::Url;

const UNSAFE_KEYS: [&str; 3] = ["__proto__", "constructor", "prototype"];
const VALID_PROVIDERS: [&str; 37] = [
    "openai",
    "anthropic",
    "google",
    "google-cloudcode",
    "openrouter",
    "workers-ai",
    "together",
    "huggingface",
    "sambanova",
    "siliconflow",
    "novita",
    "dashscope",
    "deepseek",
    "kimi",
    "fireworks",
    "groq",
    "mistral",
    "codestral",
    "cerebras",
    "nvidia",
    "minimax",
    "opencode",
    "zen",
    "opencode-go",
    "wafer",
    "zai",
    "xai",
    "ollama",
    "lmstudio",
    "llamacpp",
    "vllm",
    "localai",
    "tabby",
    "textgen",
    "litellm",
    "aphrodite",
    "custom",
];
const THINKING_PATTERNS: [&str; 13] = [
    "thinking",
    "reasoning",
    "reasoner",
    "o1",
    "o3",
    "r1",
    "opus-4",
    "sonnet-4",
    "claude-4",
    "3-7",
    "4-7",
    "3.7",
    "4.7",
];
const CLAUDE_PATTERNS: [&str; 3] = ["claude", "opus", "sonnet"];
const COMPACTION_TOKEN_RESERVE: i64 = 1024;
const NATIVE_DEFAULT_CHECKPOINT_THRESHOLD: i64 = 50_000;
const MAX_SAFE_INT: f64 = 9_007_199_254_740_991.0;

fn ok() -> Result<Value, String> {
    Ok(json!({ "valid": true }))
}

fn err(msg: impl Into<String>) -> Result<Value, String> {
    Ok(json!({ "valid": false, "error": msg.into() }))
}

fn is_prim_marker(v: &Value) -> bool {
    v.as_object().is_some_and(|o| {
        o.len() == 1
            && ["$undefined", "$utf16", "$num", "$bigint"]
                .iter()
                .any(|k| o.contains_key(*k))
    })
}

fn is_any_marker(v: &Value) -> bool {
    v.as_object().is_some_and(|o| {
        o.len() == 1
            && [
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
            ]
            .iter()
            .any(|k| o.contains_key(*k))
    })
}

fn is_js_object(v: &Value) -> bool {
    v.is_array() || (v.is_object() && !is_prim_marker(v))
}

fn is_plain_object(v: &Value) -> bool {
    v.is_object() && !is_any_marker(v)
}

fn is_js_string(v: &Value) -> bool {
    js::string_units(v).is_some()
}

fn js_truthy(v: &Value) -> bool {
    if is_undefined(v) {
        return false;
    }
    if let Some(n) = js::as_number(v) {
        return n != 0.0 && !n.is_nan();
    }
    if let Some(u) = js::string_units(v) {
        return !u.is_empty();
    }
    if let Some(s) = v
        .as_object()
        .and_then(|o| o.get("$bigint"))
        .and_then(Value::as_str)
    {
        return s != "0";
    }
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(_) => false,
        Value::String(s) => !s.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

fn js_string(v: &Value) -> String {
    if is_undefined(v) {
        return "undefined".into();
    }
    if let Some(n) = js::as_number(v) {
        return js::number_to_string(n);
    }
    if let Some(u) = js::string_units(v) {
        return String::from_utf16_lossy(&u);
    }
    match v {
        Value::Bool(b) => b.to_string(),
        Value::Null => "null".into(),
        Value::Array(a) => a
            .iter()
            .map(|x| {
                if x.is_null() || is_undefined(x) {
                    String::new()
                } else {
                    js_string(x)
                }
            })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(o) => o
            .get("$bigint")
            .and_then(Value::as_str)
            .map_or_else(|| "[object Object]".into(), ToString::to_string),
        Value::String(s) => s.clone(),
        Value::Number(_) => String::new(),
    }
}

fn prop<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    if is_plain_object(v) {
        v.as_object()?.get(key).filter(|x| !is_undefined(x))
    } else {
        None
    }
}

fn safe_int(v: &Value) -> Option<i64> {
    let n = js::as_number(v)?;
    if n.is_finite() && n.fract() == 0.0 && n.abs() <= MAX_SAFE_INT {
        Some(n as i64)
    } else {
        None
    }
}

fn has_unsafe_key_recursive(v: &Value) -> bool {
    if let Some(a) = v.as_array() {
        return a.iter().any(has_unsafe_key_recursive);
    }
    let Some(o) = v.as_object().filter(|_| is_plain_object(v)) else {
        return false;
    };
    o.iter().any(|(k, child)| {
        UNSAFE_KEYS.contains(&k.as_str())
            || ((is_plain_object(child) || child.is_array()) && has_unsafe_key_recursive(child))
    })
}

fn validate_url(api_url: &str) -> Result<Url, String> {
    let text = api_url.trim();
    if text.is_empty() {
        return Err("Invalid API URL: URL is required".into());
    }
    let url = Url::parse(text).map_err(|_| "Invalid API URL: Invalid URL: Invalid URL")?; // recorded-literal: V8's URL parse error message
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err("API URL must use http or https protocol".into());
    }
    if !url.username().is_empty() || url.password().is_some_and(|p| !p.is_empty()) {
        return Err(
            "Use the API key or custom headers field instead of embedding credentials in the API URL"
                .into(),
        );
    }
    Ok(url)
}

fn workers_ai_account_path(url: &Url, provider: &str) -> Result<bool, &'static str> {
    let is_cf_origin = url.scheme() == "https"
        && url.host_str() == Some("api.cloudflare.com")
        && url.port().is_none()
        && url.path().starts_with("/client/v4/accounts/");
    if provider != "workers-ai" && !is_cf_origin {
        return Ok(false);
    }
    let rest = url.path().strip_prefix("/client/v4/accounts/");
    let valid = rest.is_some_and(|r| {
        let Some((acct, tail)) = r.split_once('/') else {
            return false;
        };
        let tail = tail.strip_suffix('/').unwrap_or(tail);
        (tail == "ai/v1" || tail == "ai/v1/chat/completions")
            && acct.len() == 32
            && acct.bytes().all(|b| b.is_ascii_hexdigit())
    });
    if !valid {
        return Err(
            "Set the Cloudflare API URL to https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID/ai/v1/chat/completions using your 32-character Account ID.",
        );
    }
    Ok(true)
}

fn detect_cap_limits(m: &Map<String, Value>) -> (i64, i64) {
    let lower = |k: &str| {
        m.get(k)
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_ascii_lowercase()
    };
    let name = lower("name");
    let ext = lower("externalModelName");
    let display = lower("displayName");
    let provider = m.get("provider").and_then(Value::as_str).unwrap_or("");
    let is_thinking = match m
        .get("supportsThinking")
        .filter(|v| !v.is_null() && !is_undefined(v))
    {
        Some(Value::Bool(b)) => *b,
        _ => {
            matches!(provider, "anthropic" | "openai" | "openrouter")
                || THINKING_PATTERNS
                    .iter()
                    .any(|p| name.contains(p) || ext.contains(p) || display.contains(p))
        }
    };
    let is_deepseek =
        name.contains("deepseek") || ext.contains("deepseek") || display.contains("deepseek");
    let is_claude = provider == "anthropic"
        || CLAUDE_PATTERNS
            .iter()
            .any(|p| name.contains(p) || ext.contains(p));
    let max_tokens = m
        .get("contextWindow")
        .and_then(safe_int)
        .unwrap_or(if is_claude { 200_000 } else { 1_048_576 });
    let max_output =
        m.get("maxOutputTokens")
            .and_then(safe_int)
            .unwrap_or(if is_deepseek || is_thinking {
                32_768
            } else {
                16_384
            });
    (max_tokens, max_output)
}

fn is_valid_header_key(key: &str) -> bool {
    !key.is_empty()
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+.^_`|~-".contains(&b))
        && !matches!(
            key.to_ascii_lowercase().as_str(),
            "host" | "content-length" | "connection" | "transfer-encoding"
        )
}

/// Port of `validateCandidate` (`packages/patcher/src/schemaValidator.ts:49`).
pub fn validate_candidate(candidate: Value) -> Result<Value, String> {
    if !is_js_object(&candidate) {
        return err("Candidate is null or not an object");
    }
    let Some(content) = prop(&candidate, "content").filter(|v| is_js_object(v)) else {
        return err("Candidate missing content object");
    };
    if !prop(content, "parts").is_some_and(Value::is_array) {
        return err("Candidate content.parts is not an array");
    }
    if let Some(role) = prop(content, "role").filter(|v| js_truthy(v))
        && role.as_str() != Some("model")
    {
        return err(format!("Unexpected candidate role: {}", js_string(role)));
    }
    if let Some(fr) = prop(&candidate, "finishReason").filter(|v| js_truthy(v))
        && !is_js_string(fr)
    {
        return err("finishReason must be a string");
    }
    ok()
}

/// Port of `validateGenerateContentResponse` (`packages/patcher/src/schemaValidator.ts:73`).
pub fn validate_generate_content_response(response: Value) -> Result<Value, String> {
    if !is_js_object(&response) {
        return err("Response is null or not an object");
    }
    let Some(Value::Array(candidates)) = prop(&response, "candidates") else {
        return err("Response candidates is not an array");
    };
    if candidates.is_empty() {
        return err("Response has no candidates");
    }
    for (i, cand) in candidates.iter().enumerate() {
        let res = validate_candidate(cand.clone())?;
        if res["valid"] != Value::Bool(true) {
            return err(format!(
                "Candidate[{i}]: {}",
                res["error"].as_str().unwrap_or("")
            ));
        }
    }
    ok()
}

/// Port of `validateCloudCodeEnvelope` (`packages/patcher/src/schemaValidator.ts:96`).
pub fn validate_cloud_code_envelope(envelope: Value) -> Result<Value, String> {
    if !is_js_object(&envelope) {
        return err("Envelope is null or not an object");
    }
    let Some(resp) = prop(&envelope, "response").filter(|v| is_js_object(v)) else {
        return err("Envelope missing response object");
    };
    validate_generate_content_response(resp.clone())
}

/// Port of `validateCustomModel` (`packages/patcher/src/schemaValidator.ts:110`).
pub fn validate_custom_model(model: Value) -> Result<Value, String> {
    if !is_js_object(&model) {
        return err("Model is null or not an object");
    }
    for field in ["name", "provider", "apiUrl"] {
        if !prop(&model, field).is_some_and(|v| is_js_string(v) && js_truthy(v)) {
            return err(format!("Missing or invalid required field: {field}"));
        }
    }
    let name = prop(&model, "name").map(js_string).unwrap_or_default();
    if !name.starts_with("models/") && !name.contains('/') {
        return err("Model name must start with \"models/\"");
    }
    let provider = prop(&model, "provider").map(js_string).unwrap_or_default();
    if !VALID_PROVIDERS.contains(&provider.as_str()) {
        return err(format!(
            "Unsupported provider: {provider}. Must be one of: {}",
            VALID_PROVIDERS.join(", ")
        ));
    }
    let api_url = prop(&model, "apiUrl").map(js_string).unwrap_or_default();
    let parsed_url = match validate_url(&api_url) {
        Ok(u) => u,
        Err(msg) => return err(msg),
    };
    match workers_ai_account_path(&parsed_url, &provider) {
        Ok(true) => {
            if prop(&model, "apiFormat").is_some_and(|v| v.as_str() != Some("openai")) {
                return err("Cloudflare Workers AI requires the OpenAI compatible API format");
            }
        }
        Ok(false) => {}
        Err(msg) => return err(format!("Invalid API URL: {msg}")),
    }
    if has_unsafe_key_recursive(&model) {
        return err("Model contains unsafe keys");
    }
    for field in ["externalModelName", "displayName", "apiKey"] {
        if let Some(v) = prop(&model, field).filter(|v| js_truthy(v))
            && !is_js_string(v)
        {
            return err(format!("{field} must be a string"));
        }
    }
    if prop(&model, "allowUnauthorized").is_some_and(|v| !v.is_boolean()) {
        return err("allowUnauthorized must be a boolean");
    }
    if let Some(af) = prop(&model, "apiFormat")
        && !matches!(af.as_str(), Some("openai" | "anthropic" | "google"))
    {
        return err("apiFormat must be openai, anthropic or google");
    }
    if provider == "google-cloudcode"
        && prop(&model, "apiFormat").is_some_and(|v| v.as_str() != Some("google"))
    {
        return err("Google Cloud Code requires the google API format");
    }
    for field in [
        "enabled",
        "rawUrl",
        "gateway",
        "supportsVision",
        "supportsThinking",
        "encryptedHeaders",
        "encryptedGoogleAccounts",
    ] {
        if prop(&model, field).is_some_and(|v| !v.is_boolean()) {
            return err(format!("{field} must be a boolean"));
        }
    }
    for field in ["reasoningEffort", "compactionReasoningEffort"] {
        if let Some(v) = prop(&model, field)
            && !matches!(
                v.as_str(),
                Some("none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max")
            )
        {
            return err(format!("Invalid {field}"));
        }
    }
    for field in [
        "contextWindow",
        "maxOutputTokens",
        "thinkingBudget",
        "timeout",
        "idleTimeout",
        "retryBudgetMs",
        "maxRetries",
    ] {
        let min = if matches!(field, "thinkingBudget" | "maxRetries") {
            0
        } else {
            1
        };
        let max = if field == "maxRetries" {
            5
        } else if matches!(field, "timeout" | "idleTimeout" | "retryBudgetMs") {
            3_600_000
        } else {
            1_000_000_000
        };
        if let Some(v) = prop(&model, field)
            && !safe_int(v).is_some_and(|n| n >= min && n <= max)
        {
            return err(format!("{field} must be an integer from {min} to {max}"));
        }
    }
    if let (Some(cw), Some(mo)) = (
        prop(&model, "contextWindow").and_then(safe_int),
        prop(&model, "maxOutputTokens").and_then(safe_int),
    ) && mo >= cw
    {
        return err("maxOutputTokens must be smaller than contextWindow");
    }
    if let Some(pct_val) = prop(&model, "compactionThresholdPercent") {
        let Some(pct) = safe_int(pct_val).filter(|&n| (10..=90).contains(&n)) else {
            return err("compactionThresholdPercent must be an integer from 10 to 90");
        };
        if prop(&model, "contextWindow").is_none() {
            return err(
                "Set the actual contextWindow before configuring compactionThresholdPercent",
            );
        }
        let empty = Map::new();
        let (max_tokens, max_output) = detect_cap_limits(model.as_object().unwrap_or(&empty));
        let limit = max_tokens - max_output - COMPACTION_TOKEN_RESERVE;
        if limit < NATIVE_DEFAULT_CHECKPOINT_THRESHOLD {
            return err(
                "IDE 2.5.5 requires at least 50000 input tokens after reserving the real model output limit and 1024 extra tokens before it can apply a custom compaction threshold; use the actual provider limits or leave the threshold unset",
            );
        }
        let threshold = ((max_tokens as f64 * pct as f64 / 100.0).floor() as i64).min(limit);
        if threshold < 1024 {
            return err(
                "Compaction needs at least 1024 input tokens after reserving the model output limit and 1024 extra tokens; increase contextWindow or lower maxOutputTokens to the actual provider limit",
            );
        }
    }
    if let Some(fb) = prop(&model, "fallbackModels") {
        let valid = fb.as_array().is_some_and(|arr| {
            arr.len() <= 20
                && arr
                    .iter()
                    .all(|v| v.as_str().is_some_and(|s| !s.trim().is_empty()))
        });
        if !valid {
            return err("fallbackModels must contain up to 20 saved model names");
        }
    }
    if let Some(nr) = prop(&model, "nativeRoles") {
        let valid = nr.as_array().is_some_and(|arr| {
            arr.len() <= 2
                && arr
                    .iter()
                    .all(|v| matches!(v.as_str(), Some("orchestrator" | "executor")))
                && arr
                    .iter()
                    .filter_map(Value::as_str)
                    .collect::<HashSet<_>>()
                    .len()
                    == arr.len()
        });
        if !valid {
            return err("nativeRoles must contain unique values from orchestrator and executor");
        }
    }
    if let Some(cb) = prop(&model, "circuitBreaker") {
        if !is_plain_object(cb) {
            return err("circuitBreaker must be an object");
        }
        if prop(cb, "enabled").is_some_and(|v| !v.is_boolean()) {
            return err("circuitBreaker.enabled must be boolean");
        }
        for field in ["failureThreshold", "cooldownMs"] {
            if let Some(v) = prop(cb, field)
                && !safe_int(v).is_some_and(|n| (1..=3_600_000).contains(&n))
            {
                return err(format!(
                    "circuitBreaker.{field} must be a positive integer up to 3600000"
                ));
            }
        }
    }
    if let Some(ch) = prop(&model, "customHeaders") {
        let Some(ho) = ch.as_object().filter(|_| is_plain_object(ch)) else {
            return err("customHeaders must be an object");
        };
        for (k, v) in ho {
            let ok_val = v.as_str().is_some_and(|s| !s.contains(['\r', '\n']));
            if !is_valid_header_key(k) || !ok_val {
                return err("customHeaders contains a reserved or invalid header");
            }
        }
    }
    if let Some(eb) = prop(&model, "extraBody") {
        let Some(eo) = eb.as_object().filter(|_| is_plain_object(eb)) else {
            return err("extraBody must be an object");
        };
        for k in eo.keys() {
            if matches!(
                k.as_str(),
                "model"
                    | "messages"
                    | "contents"
                    | "system"
                    | "systemInstruction"
                    | "tools"
                    | "stream"
            ) {
                return err(format!("extraBody cannot override {k}"));
            }
        }
    }
    if let Some(sp) = prop(&model, "systemPrompt")
        && !js::string_units(sp).is_some_and(|u| u.len() <= 20_000)
    {
        return err("systemPrompt must be text of at most 20000 characters");
    }
    if prop(&model, "googleProject").is_some_and(|v| !is_js_string(v)) {
        return err("googleProject must be a string");
    }
    if let Some(ga) = prop(&model, "googleAccounts") {
        let Some(arr) = ga.as_array().filter(|a| a.len() <= 50) else {
            return err("googleAccounts must be an array with at most 50 accounts");
        };
        let mut ids = HashSet::new();
        for entry in arr {
            let Some(id) = prop(entry, "id")
                .filter(|_| is_js_object(entry))
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
            else {
                return err("Each Google account needs a unique id");
            };
            if !ids.insert(id) {
                return err("Each Google account needs a unique id");
            }
            for field in [
                "label",
                "email",
                "refreshToken",
                "accessToken",
                "clientId",
                "clientSecret",
                "project",
            ] {
                if prop(entry, field).is_some_and(|v| !is_js_string(v)) {
                    return err(format!("Google account {field} must be a string"));
                }
            }
            if prop(entry, "authMode")
                .is_some_and(|v| !matches!(v.as_str(), Some("custom" | "antigravity")))
            {
                return err("Google account authMode must be custom or antigravity");
            }
            if prop(entry, "cloudCodeEndpoint").is_some_and(|v| {
                !matches!(
                    v.as_str(),
                    Some(
                        "https://cloudcode-pa.googleapis.com"
                            | "https://daily-cloudcode-pa.googleapis.com"
                    )
                )
            }) {
                return err(
                    "Google account cloudCodeEndpoint must be an official Cloud Code origin",
                );
            }
            if let Some(exp) = prop(entry, "expiresAt")
                && !safe_int(exp).is_some_and(|n| n >= 0)
            {
                return err("Google account expiresAt must be a timestamp in milliseconds");
            }
            if prop(entry, "enabled").is_some_and(|v| !v.is_boolean()) {
                return err("Google account enabled must be a boolean");
            }
        }
    }
    if let Some(gp) = prop(&model, "googlePool") {
        if !is_plain_object(gp) {
            return err("googlePool must be an object");
        }
        if prop(gp, "nativeFailoverEnabled").is_some_and(|v| !v.is_boolean()) {
            return err("googlePool.nativeFailoverEnabled must be a boolean");
        }
        if let Some(pref) = prop(gp, "preferredAccountId") {
            let valid = pref.as_str().is_some_and(|s| {
                !s.trim().is_empty()
                    && prop(&model, "googleAccounts")
                        .and_then(Value::as_array)
                        .is_some_and(|arr| {
                            arr.iter()
                                .any(|acc| prop(acc, "id").and_then(Value::as_str) == Some(s))
                        })
            });
            if !valid {
                return err("googlePool.preferredAccountId must identify an account in this model");
            }
        }
        if prop(gp, "strategy").is_some_and(|v| {
            !matches!(
                v.as_str(),
                Some("round-robin" | "least-loaded" | "quota" | "adaptive")
            )
        }) {
            return err("Invalid Google pool strategy");
        }
        for field in ["maxConcurrency", "cooldownMs"] {
            let max = if field == "maxConcurrency" {
                100
            } else {
                3_600_000
            };
            if let Some(v) = prop(gp, field)
                && !safe_int(v).is_some_and(|n| n >= 1 && n <= max)
            {
                return err(format!(
                    "googlePool.{field} must be a positive integer up to {max}"
                ));
            }
        }
    }
    ok()
}

/// Port of `validateCustomModels` (`packages/patcher/src/schemaValidator.ts:293`).
pub fn validate_custom_models(models: Value) -> Result<Value, String> {
    let Some(arr) = models.as_array() else {
        return err("Models must be an array");
    };
    for (i, item) in arr.iter().enumerate() {
        let res = validate_custom_model(item.clone())?;
        if res["valid"] != Value::Bool(true) {
            return err(format!(
                "Model[{i}]: {}",
                res["error"].as_str().unwrap_or("")
            ));
        }
    }
    ok()
}

/// Port of `validateGenerateContentRequest` (`packages/patcher/src/schemaValidator.ts:309`).
pub fn validate_generate_content_request(body: Value) -> Result<Value, String> {
    if !is_js_object(&body) {
        return err("Body is null or not an object");
    }
    if !prop(&body, "contents")
        .and_then(Value::as_array)
        .is_some_and(|a| !a.is_empty())
    {
        return err("Request must have non-empty contents array");
    }
    if prop(&body, "systemInstruction").is_some_and(|v| js_truthy(v) && !is_js_object(v)) {
        return err("systemInstruction must be an object");
    }
    if prop(&body, "generationConfig").is_some_and(|v| js_truthy(v) && !is_js_object(v)) {
        return err("generationConfig must be an object");
    }
    if prop(&body, "tools").is_some_and(|v| js_truthy(v) && !v.is_array()) {
        return err("tools must be an array");
    }
    ok()
}

/// Port of `validateOpenAiChunk` (`packages/patcher/src/schemaValidator.ts:332`).
pub fn validate_open_ai_chunk(chunk: Value) -> Result<Value, String> {
    if !is_js_object(&chunk) {
        return err("Chunk is null or not an object");
    }
    if !prop(&chunk, "choices").is_some_and(Value::is_array) {
        return err("Chunk choices is not an array");
    }
    ok()
}

/// Port of `validateAnthropicEvent` (`packages/patcher/src/schemaValidator.ts:346`).
pub fn validate_anthropic_event(event: Value) -> Result<Value, String> {
    if !is_js_object(&event) {
        return err("Event is null or not an object");
    }
    let Some(ty) = prop(&event, "type").filter(|v| is_js_string(v) && js_truthy(v)) else {
        return err("Event missing type field");
    };
    let ty_str = js_string(ty);
    if !matches!(
        ty_str.as_str(),
        "message_start"
            | "content_block_start"
            | "content_block_delta"
            | "content_block_stop"
            | "message_delta"
            | "message_stop"
            | "ping"
            | "error"
    ) {
        return err(format!("Unknown event type: {ty_str}"));
    }
    ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_responses_and_events() {
        assert_eq!(
            validate_generate_content_response(
                json!({ "candidates": [{ "content": { "parts": [] } }] })
            )
            .unwrap(),
            json!({ "valid": true })
        );
        assert_eq!(
            validate_anthropic_event(json!({ "type": "ping" })).unwrap(),
            json!({ "valid": true })
        );
        assert_eq!(
            validate_open_ai_chunk(json!({ "choices": [] })).unwrap(),
            json!({ "valid": true })
        );
    }

    #[test]
    fn validates_custom_models_and_constraints() {
        let model = json!({
            "name": "models/gpt-4o",
            "provider": "openai",
            "apiUrl": "https://api.openai.com/v1/chat/completions",
            "contextWindow": 128000,
            "maxOutputTokens": 16384,
            "compactionThresholdPercent": 75
        });
        assert_eq!(
            validate_custom_model(model).unwrap(),
            json!({ "valid": true })
        );
        let bad = json!({
            "name": "models/gpt-4o",
            "provider": "openai",
            "apiUrl": "ftp://api.openai.com/v1"
        });
        assert!(
            !validate_custom_model(bad).unwrap()["valid"]
                .as_bool()
                .unwrap_or(true)
        );
    }
}
