//! The Rust port of `packages/patcher/src/proxy/requestOptions.ts`.
#![forbid(unsafe_code)]

mod pinned;

use crate::js::{self, is_undefined, undefined};
use chrono::{DateTime, Local, NaiveDate, NaiveDateTime};
use serde_json::{Map, Value, json};
use std::time::UNIX_EPOCH;

const ESTIMATED_IMAGE_TOKENS: usize = 1024;
#[rustfmt::skip]
const RESERVED: [&str; 7] = ["model", "messages", "contents", "system", "systemInstruction", "tools", "stream"];
#[rustfmt::skip]
const PRIM_MARKERS: [&str; 4] = ["$undefined", "$utf16", "$num", "$bigint"];
#[rustfmt::skip]
const ALL_MARKERS: [&str; 11] = ["$undefined", "$utf16", "$num", "$bigint", "$date", "$regexp", "$bytes", "$buffer", "$map", "$set", "$object"];

#[rustfmt::skip]
fn has_marker(v: &Value, keys: &[&str]) -> bool { v.as_object().is_some_and(|o| o.len() == 1 && keys.iter().any(|k| o.contains_key(*k))) }
#[rustfmt::skip]
fn is_plain_object(v: &Value) -> bool { v.is_object() && !has_marker(v, &ALL_MARKERS) }
#[rustfmt::skip]
fn is_js_object(v: &Value) -> bool { v.is_array() || (v.is_object() && !has_marker(v, &PRIM_MARKERS)) }
#[rustfmt::skip]
fn is_nullish(v: &Value) -> bool { v.is_null() || is_undefined(v) }
#[rustfmt::skip]
fn check_not_nullish(v: &Value, prop: &str) -> Result<(), String> {
    if v.is_null() { Err(format!("TypeError: Cannot read properties of null (reading '{prop}')")) }
    else if is_undefined(v) { Err(format!("TypeError: Cannot read properties of undefined (reading '{prop}')")) }
    else { Ok(()) }
}

#[rustfmt::skip]
fn js_truthy(v: &Value) -> bool {
    if is_undefined(v) { return false; }
    if let Some(o) = v.as_object() {
        if let Some(s) = o.get("$num").and_then(Value::as_str) { return !matches!(s, "NaN" | "0" | "-0"); }
        if let Some(s) = o.get("$bigint").and_then(Value::as_str) { return s != "0"; }
        if let Some(a) = o.get("$utf16").and_then(Value::as_array) { return !a.is_empty(); }
    }
    match v { Value::Null => false, Value::Bool(b) => *b, Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()), Value::String(s) => !s.is_empty(), _ => true }
}

#[rustfmt::skip]
fn is_js_ws(u: u16) -> bool { matches!(u, 0x0009..=0x000D | 0x0020 | 0x00A0 | 0x1680 | 0x2000..=0x200A | 0x2028 | 0x2029 | 0x202F | 0x205F | 0x3000 | 0xFEFF) }

#[rustfmt::skip]
fn trim_units(mut s: &[u16]) -> &[u16] {
    while s.first().is_some_and(|&u| is_js_ws(u)) { s = &s[1..]; }
    while s.last().is_some_and(|&u| is_js_ws(u)) { s = &s[..s.len() - 1]; }
    s
}

#[rustfmt::skip]
fn parse_js_num_str(s: &str) -> f64 {
    let t = s.trim_matches(|c: char| is_js_ws(c as u16));
    if t.is_empty() { return 0.0; }
    for (p1, p2, r) in [("0x", "0X", 16), ("0b", "0B", 2), ("0o", "0O", 8)] {
        if let Some(rest) = t.strip_prefix(p1).or_else(|| t.strip_prefix(p2)) { return u64::from_str_radix(rest, r).map(|n| n as f64).unwrap_or(f64::NAN); }
    }
    match t { "Infinity" | "+Infinity" => f64::INFINITY, "-Infinity" => f64::NEG_INFINITY, _ => t.parse::<f64>().unwrap_or(f64::NAN) }
}

#[rustfmt::skip]
fn js_to_number(v: &Value) -> f64 {
    if let Some(n) = js::as_number(v) { return n; }
    if is_undefined(v) { return f64::NAN; }
    match v {
        Value::Null => 0.0,
        Value::Bool(b) => if *b { 1.0 } else { 0.0 },
        Value::String(s) => parse_js_num_str(s),
        Value::Array(a) => match a.as_slice() { [] => 0.0, [x] if is_nullish(x) => 0.0, [x] => js_to_number(x), _ => f64::NAN },
        Value::Object(_) => js::string_units(v).map(|u| parse_js_num_str(&String::from_utf16_lossy(&u))).unwrap_or(f64::NAN),
        Value::Number(n) => n.as_f64().unwrap_or(f64::NAN),
    }
}

#[rustfmt::skip]
fn spread_new(src: &Value) -> Map<String, Value> {
    let mut m = Map::new();
    if is_plain_object(src) { if let Some(o) = src.as_object() { for (k, v) in o { m.insert(k.clone(), v.clone()); } } }
    else if let Some(a) = src.as_array() { for (i, v) in a.iter().enumerate() { m.insert(i.to_string(), v.clone()); } }
    else if let Some(u) = js::string_units(src) { for (i, &unit) in u.iter().enumerate() { m.insert(i.to_string(), js::utf16_string(&[unit])); } }
    m
}

#[rustfmt::skip]
fn get_prop<'a>(v: &'a Value, key: &str) -> Option<&'a Value> { is_plain_object(v).then(|| v.as_object()?.get(key).filter(|x| !is_undefined(x))).flatten() }

/// Port of `isAntigravityCompactionRequest` (`packages/patcher/src/proxy/requestOptions.ts:29`).
pub fn is_antigravity_compaction_request(body: Value) -> Result<bool, String> {
    check_not_nullish(&body, "contents")?;
    let Some(Value::Array(contents)) = get_prop(&body, "contents") else {
        return Ok(false);
    };
    let Some(last) = contents.last() else {
        return Ok(false);
    };
    if get_prop(last, "role").and_then(Value::as_str) != Some("user") {
        return Ok(false);
    }
    let parts = match get_prop(last, "parts") {
        Some(Value::Array(arr)) if !arr.is_empty() => arr,
        Some(v) if js::string_units(v).is_some_and(|u| !u.is_empty()) => {
            return Err("TypeError: last.parts.some is not a function".into());
        }
        _ => return Ok(false),
    };
    let mut joined = Vec::new();
    for (idx, part) in parts.iter().enumerate() {
        check_not_nullish(part, "text")?;
        let Some(tu) = get_prop(part, "text").and_then(js::string_units) else {
            return Ok(false);
        };
        if is_plain_object(part)
            && part
                .as_object()
                .is_some_and(|o| o.keys().any(|k| k != "text"))
        {
            return Ok(false);
        }
        if idx > 0 {
            joined.push(b'\n' as u16);
        }
        joined.extend_from_slice(&tu);
    }
    let mut collapsed = Vec::with_capacity(joined.len());
    let mut in_ws = false;
    for &u in &joined {
        if is_js_ws(u) {
            in_ws = !collapsed.is_empty();
        } else {
            if in_ws {
                collapsed.push(b' ' as u16);
                in_ws = false;
            }
            collapsed.push(u);
        }
    }
    let text = String::from_utf16_lossy(&collapsed);
    let legacy = text.starts_with("You have been working on the task described above but have not yet completed it. Write a continuation summary that will allow you (or another instance of yourself) to resume work efficiently in a future context window where the full conversation history will NOT be available")
        && text.contains("Do not call any tools, simply just provide the summary based on the information available in the current context window.")
        && ["1. **Task Overview**", "2. **Progress**", "3. **Key Findings**", "4. **Active Context**", "5. **Next Steps**", "6. **Commitments & Constraints**"].iter().all(|s| text.contains(s))
        && text.ends_with("Wrap your response in <summary></summary> tags.");
    let session = text.starts_with("Your main task now is to generate a continuation summary of this session.")
        && text.contains("Another agent will read ONLY this summary to continue the work.")
        && ["1. Outstanding User Requests", "2. User Knowledge", "3. Work Accomplished", "4. Model Knowledge", "5. Files and Code", "6. Current Work and Next Steps"].iter().all(|s| text.contains(s))
        && text.ends_with("Do not call any tools. You must respond directly with the summary without calling any tools or attempting further investigation.");
    Ok(legacy || session)
}

fn starts_with_ci(s: &str, prefix: &str) -> bool {
    s.len() >= prefix.len()
        && s.is_char_boundary(prefix.len())
        && s[..prefix.len()].eq_ignore_ascii_case(prefix)
}

fn estimate_part(part: &Value) -> (Value, usize) {
    let mut images = 0usize;
    let mut estimated = part.clone();
    for field in ["inlineData", "fileData"] {
        let Some(att) = get_prop(part, field).filter(|v| is_js_object(v)) else {
            continue;
        };
        let is_img = get_prop(att, "mimeType")
            .and_then(js::string_units)
            .is_some_and(|u| starts_with_ci(&String::from_utf16_lossy(trim_units(&u)), "image/"))
            || (field == "fileData"
                && get_prop(att, "fileUri")
                    .and_then(js::string_units)
                    .is_some_and(|u| starts_with_ci(&String::from_utf16_lossy(&u), "data:image/")));
        if is_img {
            images += 1;
            let mut att_copy = spread_new(att);
            att_copy.insert(
                if field == "inlineData" {
                    "data"
                } else {
                    "fileUri"
                }
                .into(),
                Value::String(String::new()),
            );
            let mut pc = spread_new(&estimated);
            pc.insert(field.into(), Value::Object(att_copy));
            estimated = Value::Object(pc);
        }
    }
    if let Some(resp) = get_prop(&estimated, "functionResponse").filter(|v| is_js_object(v))
        && let Some(Value::Array(rparts)) = get_prop(resp, "parts")
    {
        let nested: Vec<Value> = rparts
            .iter()
            .map(|np| {
                let arg = if js_truthy(np) {
                    np.clone()
                } else {
                    Value::Object(Map::new())
                };
                let (ep, imgs) = estimate_part(&arg);
                images += imgs;
                ep
            })
            .collect();
        let mut rc = spread_new(resp);
        rc.insert("parts".into(), Value::Array(nested));
        let mut pc = spread_new(&estimated);
        pc.insert("functionResponse".into(), Value::Object(rc));
        estimated = Value::Object(pc);
    }
    (estimated, images)
}

fn sanitize_json_value(v: &Value) -> Value {
    if is_undefined(v) {
        return Value::Null;
    }
    if let Some(n) = js::as_number(v) {
        if !n.is_finite() {
            return Value::Null;
        }
        return serde_json::from_str(&js::number_to_string(n)).unwrap_or(Value::Null);
    }
    if let Some(o) = v.as_object() {
        if let Some(arr) = o.get("$utf16").and_then(Value::as_array) {
            let units: Vec<u16> = arr
                .iter()
                .filter_map(|x| x.as_u64().map(|n| n as u16))
                .collect();
            let mut s = String::new();
            let mut i = 0;
            while i < units.len() {
                let u = units[i];
                if (0xD800..=0xDBFF).contains(&u)
                    && units
                        .get(i + 1)
                        .is_some_and(|n| (0xDC00..=0xDFFF).contains(n))
                {
                    let cp =
                        0x10000 + (((u as u32 - 0xD800) << 10) | (units[i + 1] as u32 - 0xDC00));
                    if let Some(c) = char::from_u32(cp) {
                        s.push(c);
                    }
                    i += 2;
                } else if (0xD800..=0xDFFF).contains(&u) {
                    s.push_str("123456"); // lone surrogate serializes as \uXXXX (6 UTF-8 bytes)
                    i += 1;
                } else {
                    if let Some(c) = char::from_u32(u as u32) {
                        s.push(c);
                    }
                    i += 1;
                }
            }
            return Value::String(s);
        }
        if let Some(d) = o.get("$date").and_then(Value::as_str) {
            return Value::String(d.to_string());
        }
    }
    match v {
        Value::Array(a) => Value::Array(a.iter().map(sanitize_json_value).collect()),
        Value::Object(m) => Value::Object(
            m.iter()
                .filter(|(_, val)| !is_undefined(val))
                .map(|(k, val)| (k.clone(), sanitize_json_value(val)))
                .collect(),
        ),
        _ => v.clone(),
    }
}

fn estimate_context_tokens(body: &Map<String, Value>) -> usize {
    let mut image_tokens = 0usize;
    let mut est = body.clone();
    if let Some(Value::Array(contents)) = body.get("contents") {
        let est_contents: Vec<Value> = contents
            .iter()
            .map(|c| {
                let mut ec = spread_new(c);
                if let Some(Value::Array(parts)) = get_prop(c, "parts") {
                    let ep: Vec<Value> = parts
                        .iter()
                        .map(|p| {
                            let (ep, imgs) = estimate_part(p);
                            image_tokens += imgs * ESTIMATED_IMAGE_TOKENS;
                            ep
                        })
                        .collect();
                    ec.insert("parts".into(), Value::Array(ep));
                } else {
                    ec.insert("parts".into(), undefined());
                }
                Value::Object(ec)
            })
            .collect();
        est.insert("contents".into(), Value::Array(est_contents));
    } else {
        est.insert("contents".into(), undefined());
    }
    let clean = sanitize_json_value(&Value::Object(est));
    let bytes = serde_json::to_string(&clean).map(|s| s.len()).unwrap_or(0);
    bytes.div_ceil(3) + image_tokens
}

/// Port of `trimContext` (`packages/patcher/src/proxy/requestOptions.ts:216`).
pub fn trim_context(
    body: Value,
    context_window: Value,
    max_output_tokens: Value,
) -> Result<Value, String> {
    if !js_truthy(&context_window) {
        return Ok(body);
    }
    let budget = js_to_number(&context_window)
        - if is_undefined(&max_output_tokens) {
            0.0
        } else {
            js_to_number(&max_output_tokens)
        };
    check_not_nullish(&body, "contents")?;
    let contents = match get_prop(&body, "contents") {
        None => Vec::new(),
        Some(v) if !js_truthy(v) => Vec::new(),
        Some(Value::Array(arr)) => arr.clone(),
        Some(_) => return Err("TypeError: body.contents is not iterable".into()),
    };
    let mut groups: Vec<Vec<Value>> = Vec::new();
    for content in contents {
        check_not_nullish(&content, "role")?;
        let is_model = get_prop(&content, "role").and_then(Value::as_str) == Some("model");
        let has_fn_resp = if !is_model {
            match get_prop(&content, "parts") {
                None => false,
                Some(Value::Array(parts)) => {
                    let mut found = false;
                    for p in parts {
                        check_not_nullish(p, "functionResponse")?;
                        if get_prop(p, "functionResponse").is_some_and(js_truthy) {
                            found = true;
                            break;
                        }
                    }
                    found
                }
                Some(_) => return Err("TypeError: content.parts?.some is not a function".into()),
            }
        } else {
            false
        };
        if groups.is_empty() || (!is_model && !has_fn_resp) {
            groups.push(Vec::new());
        }
        if let Some(last) = groups.last_mut() {
            last.push(content);
        }
    }
    let mut result = spread_new(&body);
    let flatten =
        |gs: &[Vec<Value>]| Value::Array(gs.iter().flat_map(|g| g.iter().cloned()).collect());
    result.insert("contents".into(), flatten(&groups));
    while (estimate_context_tokens(&result) as f64) > budget && groups.len() > 1 {
        groups.remove(0);
        result.insert("contents".into(), flatten(&groups));
    }
    if (estimate_context_tokens(&result) as f64) > budget {
        return Err("Error: The latest turn, system instructions and tools exceed the configured contextWindow.".into());
    }
    Ok(Value::Object(result))
}

fn extract_gemini_major(name: &str) -> Option<u64> {
    for (idx, _) in name.match_indices("gemini-") {
        if idx > 0 && name.as_bytes()[idx - 1] != b'/' {
            continue;
        }
        let rest = &name[idx + 7..];
        let dlen = rest.bytes().take_while(|b| b.is_ascii_digit()).count();
        if dlen > 0
            && matches!(
                rest.as_bytes().get(dlen).copied(),
                None | Some(b'.') | Some(b'-')
            )
        {
            return rest[..dlen].parse().ok();
        }
    }
    None
}

fn matches_seg(name: &str, prefixes: &[&str]) -> bool {
    prefixes.iter().any(|p| {
        name.match_indices(p).any(|(idx, _)| {
            (idx == 0 || name.as_bytes()[idx - 1] == b'/')
                && matches!(
                    name.as_bytes().get(idx + p.len()).copied(),
                    None | Some(b'-')
                )
        })
    })
}

fn apply_compaction_effort(
    result: &mut Map<String, Value>,
    model: &Value,
    format: &str,
    effort_val: &Value,
) -> Result<(), String> {
    let mut reasoning = result
        .get("reasoning")
        .filter(|v| is_plain_object(v))
        .map(spread_new)
        .unwrap_or_default();
    for k in ["effort", "max_tokens", "enabled"] {
        reasoning.shift_remove(k);
    }
    for k in [
        "reasoning_effort",
        "reasoning",
        "thinking",
        "thinking_budget",
    ] {
        result.shift_remove(k);
    }
    if let Some(oc) = result.get("output_config").filter(|v| is_plain_object(v)) {
        let mut output = spread_new(oc);
        output.shift_remove("effort");
        if output.is_empty() {
            result.shift_remove("output_config");
        } else {
            result.insert("output_config".into(), Value::Object(output));
        }
    }
    let effort_str = effort_val.as_str();
    let budget = match effort_str {
        Some("none") => Some(0.0),
        Some("minimal") | Some("low") => Some(1024.0),
        Some("medium") => Some(4096.0),
        Some("high") => Some(8192.0),
        Some("xhigh") => Some(16384.0),
        _ => None,
    };
    if format == "openai" {
        let url = get_prop(model, "apiUrl")
            .and_then(js::string_units)
            .map(|u| String::from_utf16_lossy(&u))
            .unwrap_or_default();
        let open_router = get_prop(model, "provider").and_then(Value::as_str) == Some("openrouter")
            || (starts_with_ci(&url, "https://openrouter.ai")
                && matches!(url.as_bytes().get(21).copied(), None | Some(b'/')));
        if open_router {
            reasoning.insert("effort".into(), effort_val.clone());
            reasoning.insert("enabled".into(), Value::Bool(effort_str != Some("none")));
            result.insert("reasoning".into(), Value::Object(reasoning));
        } else {
            result.insert("reasoning_effort".into(), effort_val.clone());
        }
    } else if format == "anthropic" {
        if effort_str == Some("none") {
            result.insert("thinking".into(), json!({ "type": "disabled" }));
        } else {
            let available = result
                .get("max_tokens")
                .map(js_to_number)
                .unwrap_or(f64::NAN)
                - 1.0;
            if available < 1024.0 || !available.is_finite() {
                return Err("Error: Compaction thinking requires maxOutputTokens greater than 1024 for Anthropic; use none to disable it.".into());
            }
            let bt = budget.map_or_else(
                || js::number(f64::NAN),
                |b: f64| js::number(b.min(available)),
            );
            result.insert(
                "thinking".into(),
                Value::Object(Map::from_iter([
                    ("type".into(), json!("enabled")),
                    ("budget_tokens".into(), bt),
                ])),
            );
            for k in ["temperature", "top_p", "top_k"] {
                result.shift_remove(k);
            }
        }
    } else {
        let mut generation = result
            .get("generationConfig")
            .filter(|v| js_truthy(v))
            .map(spread_new)
            .unwrap_or_default();
        if get_prop(model, "gateway").is_some_and(js_truthy) {
            generation.shift_remove("thinkingConfig");
            generation.insert("compactionReasoningEffort".into(), effort_val.clone());
            result.insert("generationConfig".into(), Value::Object(generation));
            return Ok(());
        }
        let raw_name = get_prop(model, "externalModelName")
            .filter(|v| js_truthy(v))
            .or_else(|| get_prop(model, "name").filter(|v| js_truthy(v)));
        let Some(nu) = raw_name.and_then(js::string_units) else {
            return Err(
                "TypeError: Cannot read properties of undefined (reading 'replace')".into(),
            );
        };
        let ns = String::from_utf16_lossy(&nu);
        let lower = ns.strip_prefix("models/").unwrap_or(&ns).to_lowercase();
        if extract_gemini_major(&lower).is_some_and(|v| v >= 3) {
            let minimal = matches_seg(
                &lower,
                &[
                    "gemini-3-flash",
                    "gemini-3.1-flash-lite",
                    "gemini-3.5-flash-lite",
                    "gemini-3.6-flash",
                ],
            );
            let level = match effort_str {
                Some("high") | Some("xhigh") => "HIGH",
                Some("medium") => "MEDIUM",
                Some("none") | Some("minimal") if minimal => "MINIMAL",
                _ => "LOW",
            };
            let is_3_pro = lower.starts_with("gemini-3-pro")
                && matches!(lower.as_bytes().get(12).copied(), None | Some(b'-'));
            generation.insert("thinkingConfig".into(), json!({ "thinkingLevel": if is_3_pro && level == "MEDIUM" { "HIGH" } else { level } }));
        } else {
            let tb = if effort_str == Some("none") && matches_seg(&lower, &["gemini-2.5-pro"]) {
                js::number(128.0)
            } else {
                budget.map_or_else(undefined, js::number)
            };
            generation.insert(
                "thinkingConfig".into(),
                Value::Object(Map::from_iter([("thinkingBudget".into(), tb)])),
            );
        }
        result.insert("generationConfig".into(), Value::Object(generation));
    }
    Ok(())
}

/// Port of `applyRequestOptions` (`packages/patcher/src/proxy/requestOptions.ts:235`).
pub fn apply_request_options(
    payload: Value,
    model: Value,
    format: String,
    stream: bool,
    compaction_effort: Value,
) -> Result<Value, String> {
    check_not_nullish(&model, "extraBody")?;
    let mut result = spread_new(&payload);
    if let Some(extra) = get_prop(&model, "extraBody").filter(|v| js_truthy(v)) {
        for (key, value) in spread_new(extra) {
            if RESERVED.contains(&key.as_str()) {
                return Err(format!("Error: extraBody cannot override {key}"));
            }
            result.insert(key, value);
        }
    }
    let has_compaction = !is_undefined(&compaction_effort);
    if format == "google" {
        result.shift_remove("stream");
        let mut generation = result
            .get("generationConfig")
            .filter(|v| js_truthy(v))
            .map(spread_new)
            .unwrap_or_default();
        if let Some(mot) = get_prop(&model, "maxOutputTokens") {
            generation.insert("maxOutputTokens".into(), mot.clone());
        }
        if !has_compaction && let Some(tb) = get_prop(&model, "thinkingBudget") {
            generation.insert(
                "thinkingConfig".into(),
                Value::Object(Map::from_iter([("thinkingBudget".into(), tb.clone())])),
            );
        }
        result.insert("generationConfig".into(), Value::Object(generation));
    } else {
        result.insert("stream".into(), Value::Bool(stream));
        if let Some(mot) = get_prop(&model, "maxOutputTokens") {
            let key = if format == "openai"
                && result
                    .get("max_completion_tokens")
                    .is_some_and(|v| !is_undefined(v))
            {
                "max_completion_tokens"
            } else {
                "max_tokens"
            };
            result.insert(key.into(), mot.clone());
        }
        if !has_compaction
            && format == "openai"
            && let Some(re) = get_prop(&model, "reasoningEffort")
        {
            result.insert("reasoning_effort".into(), re.clone());
        }
        if !has_compaction
            && format == "anthropic"
            && let Some(tb) = get_prop(&model, "thinkingBudget")
        {
            if js::as_number(tb) == Some(0.0) {
                result.insert("thinking".into(), json!({ "type": "disabled" }));
            } else {
                let tb_num = js_to_number(tb);
                let max_num = result
                    .get("max_tokens")
                    .map(js_to_number)
                    .unwrap_or(f64::NAN);
                if tb_num < 1024.0 || tb_num >= max_num {
                    return Err("Error: Anthropic thinkingBudget must be at least 1024 and smaller than maxOutputTokens.".into());
                }
                result.insert(
                    "thinking".into(),
                    Value::Object(Map::from_iter([
                        ("type".into(), json!("enabled")),
                        ("budget_tokens".into(), tb.clone()),
                    ])),
                );
                result.shift_remove("temperature");
            }
        }
    }
    if has_compaction {
        apply_compaction_effort(&mut result, &model, &format, &compaction_effort)?;
    }
    Ok(Value::Object(result))
}

fn date_parse(text: &str) -> Option<f64> {
    if let Ok(dt) =
        DateTime::parse_from_rfc3339(text).or_else(|_| DateTime::parse_from_rfc2822(text))
    {
        return Some(dt.timestamp_millis() as f64);
    }
    if let Ok(t) = httpdate::parse_http_date(text) {
        return Some(t.duration_since(UNIX_EPOCH).ok()?.as_millis() as f64);
    }
    for fmt in [
        "%Y-%m-%dT%H:%M:%S%.f",
        "%Y-%m-%d %H:%M:%S%.f",
        "%Y-%m-%dT%H:%M:%S",
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d",
    ] {
        if let Ok(dt) = NaiveDateTime::parse_from_str(text, fmt) {
            return Some(dt.and_utc().timestamp_millis() as f64);
        }
        if let Ok(d) = NaiveDate::parse_from_str(text, fmt) {
            return Some(d.and_hms_opt(0, 0, 0)?.and_utc().timestamp_millis() as f64);
        }
    }
    if let Some((head, _)) = text.split_once(" (") {
        for fmt in [
            "%a %b %d %Y %H:%M:%S GMT%z",
            "%a %b %d %Y %H:%M:%S",
            "%a, %d %b %Y %H:%M:%S GMT",
        ] {
            if let Ok(dt) = DateTime::parse_from_str(head, fmt) {
                return Some(dt.timestamp_millis() as f64);
            }
            if let Ok(dt) = NaiveDateTime::parse_from_str(head, fmt) {
                return Some(dt.and_local_timezone(Local).earliest()?.timestamp_millis() as f64);
            }
        }
    }
    let digits = if !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit()) {
        Some(text)
    } else {
        text.rsplit_once('-')
            .map(|(_, d)| d)
            .filter(|d| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit()))
    }?;
    let n: i64 = digits.parse().ok()?;
    let (y, m) = match digits.len() {
        1 if n > 0 => (2001, n as u32),
        1 => (2000, 1),
        2 => (if n <= 49 { 2000 + n } else { 1900 + n }, 1),
        _ => (n, 1),
    };
    let date = NaiveDate::from_ymd_opt(u32::try_from(y).ok()?.clamp(0, 9999) as i32, m, 1)?;
    Some(
        date.and_hms_opt(0, 0, 0)?
            .and_local_timezone(Local)
            .earliest()?
            .timestamp_millis() as f64,
    )
}

/// Port of `parseRetryAfter` (`packages/patcher/src/proxy/requestOptions.ts:279`).
pub fn parse_retry_after(value: Value, now: Value) -> Result<f64, String> {
    let first = match &value {
        Value::Array(arr) => arr.first().cloned().unwrap_or_else(undefined),
        _ => value,
    };
    if is_nullish(&first) {
        return Ok(0.0);
    }
    let Some(units) = js::string_units(&first) else {
        return Err(
            "TypeError: (Array.isArray(value) ? value[0] : value)?.trim is not a function".into(),
        );
    };
    let trimmed = trim_units(&units);
    if trimmed.is_empty() {
        return Ok(0.0);
    }
    let raw = String::from_utf16_lossy(trimmed);
    let now_ms = if is_undefined(&now) {
        pinned::now_ms()
    } else {
        js_to_number(&now)
    };
    let mut parts = raw.split('.');
    let is_dec = parts
        .next()
        .is_some_and(|a| !a.is_empty() && a.bytes().all(|b| b.is_ascii_digit()))
        && parts
            .next()
            .is_none_or(|b| !b.is_empty() && b.bytes().all(|c| c.is_ascii_digit()))
        && parts.next().is_none();
    let delay = if is_dec {
        raw.parse::<f64>().unwrap_or(f64::NAN) * 1000.0
    } else {
        date_parse(&raw).unwrap_or(f64::NAN) - now_ms
    };
    Ok(if delay.is_finite() && delay > 0.0 {
        delay.min(30_000.0)
    } else {
        0.0
    })
}
