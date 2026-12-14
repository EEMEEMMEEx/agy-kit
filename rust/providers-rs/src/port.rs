//! The Rust port of `packages/shared/src/providers.mjs`.
#![forbid(unsafe_code)]

use crate::catalog;
use crate::js::{self, is_undefined};
use serde_json::{Map, Value};

const BASELINE: [(&str, f64, f64, f64); 6] = [
    ("gemini-4-carbon", 2.0, 10.0, 0.1),
    ("gemini-4-argon", 2.0, 10.0, 0.1),
    ("gemini-4-neon", 3.0, 15.0, 0.15),
    ("gemini-4-hydrogen", 1.5, 7.5, 0.075),
    ("claude-opus-5-5", 4.0, 20.0, 0.2),
    ("claude-sonnet-5-5", 2.0, 10.0, 0.1),
];

fn is_js_ws(c: char) -> bool {
    matches!(
        c as u32,
        0x0009..=0x000D
            | 0x0020
            | 0x00A0
            | 0x1680
            | 0x2000..=0x200A
            | 0x2028
            | 0x2029
            | 0x202F
            | 0x205F
            | 0x3000
            | 0xFEFF
    )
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
        if let Some(a) = o.get("$utf16").and_then(Value::as_array) {
            return !a.is_empty();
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
        Value::Number(n) => js::number_to_string(n.as_f64().unwrap_or(f64::NAN)),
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
                        .map(js::number_to_string)
                        .unwrap_or_else(|_| other.to_string()),
                };
            }
            if let Some(units) = js::string_units(v) {
                return String::from_utf16_lossy(&units);
            }
            if let Some(s) = o.get("$bigint").and_then(Value::as_str) {
                return s.to_string();
            }
            "[object Object]".into()
        }
    }
}

fn or_empty(v: &Value) -> String {
    if js_truthy(v) {
        js_string(v)
    } else {
        String::new()
    }
}

fn lower_key(v: &Value) -> String {
    or_empty(v).trim().to_lowercase()
}

fn strip_parenthesized(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut depth = 0i32;
    for ch in text.chars() {
        if ch == '(' {
            depth += 1;
        } else if ch == ')' {
            if depth > 0 {
                depth -= 1;
            }
        } else if depth == 0 {
            out.push(ch);
        }
    }
    out
}

fn collapse_ws(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut in_ws = false;
    for ch in text.chars() {
        if is_js_ws(ch) {
            if !in_ws {
                out.push('-');
                in_ws = true;
            }
        } else {
            out.push(ch);
            in_ws = false;
        }
    }
    out
}

fn replace_claude_dot(s: &str) -> String {
    let mut result = s.to_string();
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if s.get(i..).is_some_and(|rest| rest.starts_with("claude-")) {
            let mut pos = i + 7;
            let mut alt = None;
            for candidate in ["opus", "sonnet", "haiku"] {
                if s.get(pos..).is_some_and(|rest| rest.starts_with(candidate)) {
                    alt = Some(candidate.len());
                    break;
                }
            }
            if let Some(len) = alt {
                pos += len;
                if bytes.get(pos) == Some(&b'-') {
                    pos += 1;
                    let d1 = pos;
                    while pos < bytes.len() && bytes[pos].is_ascii_digit() {
                        pos += 1;
                    }
                    if pos > d1 && bytes.get(pos) == Some(&b'.') {
                        let dot = pos;
                        pos += 1;
                        let d2 = pos;
                        while pos < bytes.len() && bytes[pos].is_ascii_digit() {
                            pos += 1;
                        }
                        if pos > d2 {
                            result.replace_range(dot..dot + 1, "-");
                            return result;
                        }
                    }
                }
            }
        }
        i += 1;
    }
    result
}

/// Port of `normalizeModelKey` (`packages/shared/src/providers.mjs:422`).
pub fn normalize_model_key(label: Value) -> Result<Value, String> {
    let lowered = or_empty(&label).to_lowercase();
    let stripped = strip_parenthesized(&lowered);
    let trimmed = stripped.trim_matches(is_js_ws);
    let collapsed = collapse_ws(trimmed);
    Ok(Value::String(replace_claude_dot(&collapsed)))
}

fn find_unified(key: &str) -> Option<Value> {
    catalog::SPECS
        .iter()
        .filter(|spec| spec.unified_url.is_some())
        .find(|spec| spec.id == key)
        .map(catalog::unified_provider)
}

/// Port of `getUnifiedProvider` (`packages/shared/src/providers.mjs:429`).
pub fn get_unified_provider(id: Value) -> Result<Value, String> {
    Ok(find_unified(&lower_key(&id)).unwrap_or(Value::Null))
}

/// Port of `getProviderPreset` (`packages/shared/src/providers.mjs:434`).
pub fn get_provider_preset(id: Value) -> Result<Value, String> {
    let key = lower_key(&id);
    Ok(catalog::SPECS
        .iter()
        .find(|spec| spec.id == key.as_str())
        .map(catalog::build_provider)
        .unwrap_or(Value::Null))
}

fn property(v: &Value, key: &str) -> Option<Value> {
    match v {
        Value::Object(o) => o.get(key).filter(|x| !is_undefined(x)).cloned(),
        Value::Array(a) => key.parse::<usize>().ok().and_then(|i| a.get(i).cloned()),
        Value::String(s) => {
            if key == "length" {
                Some(Value::Number((s.chars().count() as u64).into()))
            } else {
                key.parse::<usize>()
                    .ok()
                    .and_then(|i| s.chars().nth(i))
                    .map(|c| Value::String(c.to_string()))
            }
        }
        _ => None,
    }
}

fn spread_into(target: &mut Map<String, Value>, v: &Value) {
    if is_undefined(v) || v.is_null() {
        return;
    }
    match v {
        Value::Object(o) => {
            for (k, val) in o {
                target.insert(k.clone(), val.clone());
            }
        }
        Value::Array(a) => {
            for (i, val) in a.iter().enumerate() {
                target.insert(i.to_string(), val.clone());
            }
        }
        Value::String(s) => {
            for (i, c) in s.chars().enumerate() {
                target.insert(i.to_string(), Value::String(c.to_string()));
            }
        }
        _ => {}
    }
}

fn baseline_pricing(key: &str) -> Option<(f64, f64, f64)> {
    BASELINE
        .iter()
        .find(|(name, _, _, _)| *name == key)
        .map(|(_, input, output, cache)| (*input, *output, *cache))
}

fn baseline_entry(key: &str) -> Option<Map<String, Value>> {
    let (input, output, cache) = baseline_pricing(key)?;
    let mut m = Map::new();
    m.insert("input".into(), js::number(input));
    m.insert("output".into(), js::number(output));
    m.insert("cache".into(), js::number(cache));
    Some(m)
}

fn result_object(
    source: &str,
    model: String,
    provider: Value,
    pricing: &Map<String, Value>,
) -> Value {
    let mut out = Map::new();
    out.insert("source".into(), Value::String(source.into()));
    out.insert("model".into(), Value::String(model));
    out.insert("provider".into(), provider);
    spread_into(&mut out, &Value::Object(pricing.clone()));
    Value::Object(out)
}

/// Port of `resolveUnifiedPricing` (`packages/shared/src/providers.mjs:439`).
pub fn resolve_unified_pricing(arg0: Value) -> Result<Value, String> {
    let arg = if is_undefined(&arg0) {
        Map::new()
    } else if arg0.is_null() {
        return Err("TypeError: Cannot read properties of null (reading 'model')".into());
    } else if let Value::Object(o) = arg0 {
        o
    } else {
        Map::new()
    };
    let raw_model = arg
        .get("model")
        .filter(|v| !is_undefined(v))
        .cloned()
        .unwrap_or(Value::Null);
    let raw_provider = arg
        .get("provider")
        .filter(|v| !is_undefined(v))
        .cloned()
        .unwrap_or(Value::Null);
    let raw_overrides = arg
        .get("overrides")
        .filter(|v| !is_undefined(v))
        .cloned()
        .unwrap_or_else(|| Value::Object(Map::new()));

    let model_value = if raw_model.is_null() {
        String::new()
    } else {
        normalize_model_key(raw_model.clone())?
            .as_str()
            .unwrap_or("")
            .to_string()
    };
    let provider_key = lower_key(&raw_provider);
    let overrides_hit = if model_value.is_empty() {
        None
    } else {
        property(&raw_overrides, &model_value).filter(js_truthy)
    };
    if let Some(hit) = overrides_hit {
        let mut pricing = Map::new();
        spread_into(&mut pricing, &hit);
        let provider = if provider_key.is_empty() {
            Value::Null
        } else {
            Value::String(provider_key.clone())
        };
        return Ok(result_object(
            "user-override",
            model_value.clone(),
            provider,
            &pricing,
        ));
    }

    if !model_value.is_empty() {
        if let Some(entry) = baseline_entry(&model_value) {
            let provider = if provider_key.is_empty() {
                Value::String("google".into())
            } else {
                Value::String(provider_key.clone())
            };
            return Ok(result_object(
                "model-baseline",
                model_value.clone(),
                provider,
                &entry,
            ));
        }
        let mut names: Vec<&str> = BASELINE.iter().map(|(name, _, _, _)| *name).collect();
        js::sort(&mut names, |a, b| (b.len() as f64) - (a.len() as f64));
        for name in names {
            let prefix = format!("{name}-");
            if model_value.starts_with(&prefix)
                && let Some(entry) = baseline_entry(name)
            {
                let provider = if provider_key.is_empty() {
                    Value::String("google".into())
                } else {
                    Value::String(provider_key.clone())
                };
                return Ok(result_object(
                    "model-baseline",
                    name.to_string(),
                    provider,
                    &entry,
                ));
            }
        }
    }

    if let Some(preset) = find_unified(&provider_key) {
        let model = if model_value.is_empty() {
            "default".to_string()
        } else {
            model_value.clone()
        };
        let id = preset.get("id").cloned().unwrap_or(Value::Null);
        let mut pricing = Map::new();
        if let Some(p) = preset.get("defaultPricing").and_then(Value::as_object) {
            spread_into(&mut pricing, &Value::Object(p.clone()));
        }
        return Ok(result_object("provider-default", model, id, &pricing));
    }

    Ok(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn normalizes_model_keys() {
        assert_eq!(
            normalize_model_key(json!("Claude Opus 4.5 (Thinking)")).unwrap(),
            json!("claude-opus-4-5")
        );
        assert_eq!(
            normalize_model_key(json!("  GPT-4o   (latest)  ")).unwrap(),
            json!("gpt-4o")
        );
    }

    #[test]
    fn resolves_pricing_precedence() {
        let user = resolve_unified_pricing(json!({
            "model": "gemini-4-neon",
            "overrides": { "gemini-4-neon": { "input": 1, "output": 5 } }
        }))
        .unwrap();
        assert_eq!(user["source"], json!("user-override"));
        assert_eq!(user["input"], json!(1));

        let baseline =
            resolve_unified_pricing(json!({ "model": "Gemini 4 Neon (Medium)" })).unwrap();
        assert_eq!(baseline["source"], json!("model-baseline"));
        assert_eq!(baseline["input"], json!(3));

        let fallback = resolve_unified_pricing(json!({
            "model": "llama-3.3-70b", "provider": "groq"
        }))
        .unwrap();
        assert_eq!(fallback["source"], json!("provider-default"));
        assert_eq!(fallback["input"], json!(0.2));
        assert_eq!(
            resolve_unified_pricing(crate::js::undefined()).unwrap(),
            Value::Null
        );
    }
}
