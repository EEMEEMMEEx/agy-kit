//! The Rust port of `packages/patcher/src/proxy/modelUtils.ts`.
//!
//! Structured values cross the bridge as `serde_json::Value`; `crate::js` supplies the
//! number and undefined markers the recorder uses.

#![forbid(unsafe_code)]

use regex::Regex;
use serde_json::{Map, Value};
use std::sync::OnceLock;

const COMPACTION_TOKEN_RESERVE: f64 = 1024.0;
const NATIVE_DEFAULT_CHECKPOINT_THRESHOLD: f64 = 50_000.0;
const MAX_SAFE_INTEGER: f64 = 9_007_199_254_740_991.0;

fn compiled(pattern: &str) -> Result<Regex, String> {
    Regex::new(pattern).map_err(|e| e.to_string())
}

fn thinking() -> Result<&'static Regex, String> {
    static R: OnceLock<Result<Regex, String>> = OnceLock::new();
    R.get_or_init(|| {
        compiled(
            r"(?i)thinking|reasoning|reasoner|o1|o3|r1|opus-4|sonnet-4|claude-4|3-7|4-7|3\.7|4\.7",
        )
    })
    .as_ref()
    .map_err(|e| e.clone())
}

fn deepseek() -> Result<&'static Regex, String> {
    static R: OnceLock<Result<Regex, String>> = OnceLock::new();
    R.get_or_init(|| compiled("(?i)deepseek"))
        .as_ref()
        .map_err(|e| e.clone())
}

fn claude() -> Result<&'static Regex, String> {
    static R: OnceLock<Result<Regex, String>> = OnceLock::new();
    R.get_or_init(|| compiled("(?i)claude|opus|sonnet"))
        .as_ref()
        .map_err(|e| e.clone())
}

fn claude_thinking() -> Result<&'static Regex, String> {
    static R: OnceLock<Result<Regex, String>> = OnceLock::new();
    R.get_or_init(|| compiled("(?i)opus-4|sonnet-4|claude-4|claude-3-5|claude-3-7"))
        .as_ref()
        .map_err(|e| e.clone())
}

fn thinking_model() -> Result<&'static Regex, String> {
    static R: OnceLock<Result<Regex, String>> = OnceLock::new();
    R.get_or_init(|| compiled("(?i)opus-4|sonnet-4|claude-4"))
        .as_ref()
        .map_err(|e| e.clone())
}

fn image_support() -> Result<&'static Regex, String> {
    static R: OnceLock<Result<Regex, String>> = OnceLock::new();
    R.get_or_init(|| {
        compiled(
            r"(?i)gpt-4o|gpt-4-turbo|claude|gemini|vision|llava|qwenvl|pixtral|yi-vision|cogvlm|kimi|moonshot",
        )
    })
    .as_ref()
    .map_err(|e| e.clone())
}

/// The JS pattern looks ahead for the trailing boundary; matching each boundary the same way
/// keeps overlapping candidates (for example `a/deepseek-vl2/x`) behaving identically.
fn deepseek_image() -> Result<&'static Regex, String> {
    static R: OnceLock<Result<Regex, String>> = OnceLock::new();
    R.get_or_init(|| {
        compiled(
            r"(?:deepseek[-_ ]?vl2?|janus(?:[-_ ]?pro)?|deepseek-flash|deepseek-v4\.1-flash)(?:$|[-_:/\s])",
        )
    })
    .as_ref()
    .map_err(|e| e.clone())
}

fn deepseek_image_test(text: &str) -> Result<bool, String> {
    let inner = deepseek_image()?;
    Ok(text.char_indices().any(|(at, c)| {
        if at == 0 {
            inner.is_match(text)
        } else if c.is_whitespace() || c == '/' {
            inner.is_match(&text[at + c.len_utf8()..])
        } else {
            false
        }
    }))
}

/// Property access on a primitive (other than null/undefined) yields `undefined` in JS.
fn get<'a>(value: &'a Value, key: &str) -> Option<&'a Value> {
    value
        .as_object()
        .and_then(|o| o.get(key))
        .filter(|v| !crate::js::is_undefined(v))
}

fn nullish<'a>(value: &'a Value, key: &str) -> Option<&'a Value> {
    get(value, key).filter(|v| !v.is_null())
}

fn truthy(value: &Value) -> bool {
    if crate::js::is_undefined(value) {
        return false;
    }
    match value {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) => true,
        Value::Object(_) => crate::js::as_number(value).is_none_or(|x| x != 0.0 && !x.is_nan()),
    }
}

fn lower_field(model: &Value, key: &str) -> Result<String, String> {
    match get(model, key) {
        None => Ok(String::new()),
        Some(Value::String(s)) => Ok(s.to_lowercase()),
        Some(v) if truthy(v) => Err(format!("TypeError: {key}.toLowerCase is not a function")),
        Some(_) => Ok(String::new()),
    }
}

fn safe_integer(value: &Value) -> bool {
    crate::js::as_number(value)
        .is_some_and(|n| n.is_finite() && n.fract() == 0.0 && n.abs() <= MAX_SAFE_INTEGER)
}

fn to_number(value: &Value) -> f64 {
    match value {
        Value::Null => 0.0,
        Value::Bool(b) => f64::from(*b),
        Value::Number(n) => n.as_f64().unwrap_or(f64::NAN),
        Value::String(s) => {
            let t = s.trim();
            if t.is_empty() {
                0.0
            } else {
                t.parse::<f64>().unwrap_or(f64::NAN)
            }
        }
        Value::Array(items) => match items.as_slice() {
            [] => 0.0,
            [one] if !matches!(one, Value::Null | Value::Array(_) | Value::Object(_)) => {
                to_number(one)
            }
            _ => f64::NAN,
        },
        Value::Object(_) => crate::js::as_number(value).unwrap_or(f64::NAN),
    }
}

fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.min(b)
    }
}

fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.max(b)
    }
}

fn capabilities(
    is_thinking: Value,
    is_deepseek: bool,
    is_claude: bool,
    max_tokens: Value,
    max_output_tokens: Value,
    supports_images: Value,
) -> Value {
    let mut out = Map::new();
    out.insert("isThinking".into(), is_thinking);
    out.insert("isDeepSeek".into(), Value::Bool(is_deepseek));
    out.insert("isClaude".into(), Value::Bool(is_claude));
    out.insert("maxTokens".into(), max_tokens);
    out.insert("maxOutputTokens".into(), max_output_tokens);
    out.insert("supportsImages".into(), supports_images);
    Value::Object(out)
}

/// Port of `nativeCheckpointConfig` (`packages/patcher/src/proxy/modelUtils.ts:47`).
pub fn native_checkpoint_config(
    model: serde_json::Value,
) -> Result<Option<serde_json::Value>, String> {
    let cap = detect_model_capabilities(model.clone(), Some(true))?;
    let cap = cap
        .as_object()
        .ok_or_else(|| "TypeError: capabilities is not an object".to_string())?;
    let max_tokens = crate::js::as_number(&cap["maxTokens"]);
    let max_output_tokens = crate::js::as_number(&cap["maxOutputTokens"]);
    if !safe_integer(&cap["maxTokens"])
        || !safe_integer(&cap["maxOutputTokens"])
        || max_output_tokens.is_none_or(|n| n <= 0.0)
        || match (max_tokens, max_output_tokens) {
            (Some(a), Some(b)) => a <= b,
            _ => true,
        }
    {
        return Ok(None);
    }
    let max_tokens =
        max_tokens.ok_or_else(|| "TypeError: maxTokens is not a number".to_string())?;
    let max_output_tokens = max_output_tokens
        .ok_or_else(|| "TypeError: maxOutputTokens is not a number".to_string())?;

    let mut config = Map::new();
    if let Some(effort) = get(&model, "compactionReasoningEffort").and_then(Value::as_str)
        && ["none", "minimal", "low", "medium", "high", "xhigh"].contains(&effort)
    {
        config.insert("useLastPlannerModel".into(), Value::Bool(true));
        config.insert(
            "maxOutputTokens".into(),
            crate::js::number(js_min(8192.0, max_output_tokens)),
        );
    }

    if let Some(percent) = get(&model, "compactionThresholdPercent") {
        let max_token_limit = max_tokens - max_output_tokens - COMPACTION_TOKEN_RESERVE;
        let threshold = js_min(
            (max_tokens * to_number(percent) / 100.0).floor(),
            max_token_limit,
        );
        if safe_integer(percent)
            && (10.0..=90.0).contains(&to_number(percent))
            && get(&model, "contextWindow").is_some_and(safe_integer)
            && threshold.is_finite()
            && threshold.fract() == 0.0
            && threshold.abs() <= MAX_SAFE_INTEGER
            && threshold >= 1024.0
            && max_token_limit >= NATIVE_DEFAULT_CHECKPOINT_THRESHOLD
        {
            config.insert("maxTokenLimit".into(), crate::js::number(max_token_limit));
            config.insert("tokenThreshold".into(), crate::js::number(threshold));
        }
    }

    if config.is_empty() {
        Ok(None)
    } else {
        Ok(Some(Value::Object(config)))
    }
}

/// Port of `nativeModelExperiments` (`packages/patcher/src/proxy/modelUtils.ts:79`).
pub fn native_model_experiments(model: serde_json::Value) -> Result<serde_json::Value, String> {
    let Some(checkpoint) = native_checkpoint_config(model)? else {
        return Ok(crate::js::undefined());
    };
    let text = serde_json::to_string(&checkpoint).map_err(|e| e.to_string())?;
    let mut entry = Map::new();
    entry.insert("stringValue".into(), Value::String(text));
    let mut experiments = Map::new();
    experiments.insert(
        "CASCADE_USE_EXPERIMENT_CHECKPOINTER".into(),
        Value::Object(entry),
    );
    let mut out = Map::new();
    out.insert("experiments".into(), Value::Object(experiments));
    Ok(Value::Object(out))
}

/// Port of `nativeCatalogCapabilities` (`packages/patcher/src/proxy/modelUtils.ts:93`).
pub fn native_catalog_capabilities(model: serde_json::Value) -> Result<serde_json::Value, String> {
    let cap = detect_model_capabilities(model.clone(), Some(true))?;
    let checkpoint = native_checkpoint_config(model)?;
    let should_bump = checkpoint.as_ref().is_some_and(|cp| {
        cp.get("tokenThreshold")
            .is_some_and(|v| !crate::js::is_undefined(v))
            && cp
                .get("maxTokenLimit")
                .and_then(crate::js::as_number)
                .is_some_and(|n| n >= NATIVE_DEFAULT_CHECKPOINT_THRESHOLD)
    });
    if !should_bump {
        return Ok(cap);
    }
    let mut out = cap
        .as_object()
        .ok_or_else(|| "TypeError: capabilities is not an object".to_string())?
        .clone();
    let max_tokens = crate::js::as_number(&out["maxTokens"]).unwrap_or(f64::NAN);
    let max_output_tokens = crate::js::as_number(&out["maxOutputTokens"]).unwrap_or(f64::NAN);
    out.insert(
        "maxTokens".into(),
        crate::js::number(js_max(
            max_tokens,
            NATIVE_DEFAULT_CHECKPOINT_THRESHOLD + js_max(40_000.0, max_output_tokens),
        )),
    );
    Ok(Value::Object(out))
}

/// Port of `detectModelCapabilities` (`packages/patcher/src/proxy/modelUtils.ts:121`).
pub fn detect_model_capabilities(
    m: serde_json::Value,
    include_display_name: Option<bool>,
) -> Result<serde_json::Value, String> {
    if m.is_null() {
        return Err("TypeError: Cannot read properties of null (reading 'name')".into());
    }
    let include = include_display_name.unwrap_or(true);
    let name_lower = lower_field(&m, "name")?;
    let ext_lower = lower_field(&m, "externalModelName")?;
    let display_lower = if include {
        lower_field(&m, "displayName")?
    } else {
        String::new()
    };
    let provider = get(&m, "provider").and_then(Value::as_str).unwrap_or("");

    let is_thinking = nullish(&m, "supportsThinking").cloned().unwrap_or_else(|| {
        Value::Bool(
            provider == "anthropic"
                || provider == "openai"
                || provider == "openrouter"
                || thinking().is_ok_and(|r| r.is_match(&name_lower))
                || thinking().is_ok_and(|r| r.is_match(&ext_lower))
                || (include && thinking().is_ok_and(|r| r.is_match(&display_lower))),
        )
    });
    let is_deepseek = deepseek()?.is_match(&name_lower)
        || deepseek()?.is_match(&ext_lower)
        || (include && deepseek()?.is_match(&display_lower));
    let is_claude = provider == "anthropic"
        || claude()?.is_match(&name_lower)
        || claude()?.is_match(&ext_lower);

    let max_tokens = nullish(&m, "contextWindow").cloned().unwrap_or_else(|| {
        crate::js::number(if is_claude {
            f64::from(200_000)
        } else {
            f64::from(1_048_576)
        })
    });
    let max_output_tokens = nullish(&m, "maxOutputTokens").cloned().unwrap_or_else(|| {
        crate::js::number(if is_deepseek || truthy(&is_thinking) {
            f64::from(32_768)
        } else {
            f64::from(16_384)
        })
    });

    let all_names = format!("{name_lower} {ext_lower} {display_lower}");
    let supports_images = nullish(&m, "supportsVision").cloned().unwrap_or_else(|| {
        Value::Bool(
            provider == "anthropic"
                || provider == "google"
                || image_support().is_ok_and(|r| r.is_match(&all_names))
                || deepseek_image_test(&all_names).unwrap_or(false),
        )
    });

    Ok(capabilities(
        is_thinking,
        is_deepseek,
        is_claude,
        max_tokens,
        max_output_tokens,
        supports_images,
    ))
}

/// Port of `detectModelCapabilitiesByName` (`packages/patcher/src/proxy/modelUtils.ts:161`).
pub fn detect_model_capabilities_by_name(model_name: String) -> Result<serde_json::Value, String> {
    let lower = model_name.to_lowercase();
    let mut out = Map::new();
    out.insert(
        "isClaudeThinkingModel".into(),
        Value::Bool(claude_thinking()?.is_match(&lower)),
    );
    out.insert(
        "isThinkingModel".into(),
        Value::Bool(thinking_model()?.is_match(&lower)),
    );
    Ok(Value::Object(out))
}
