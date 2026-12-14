//! Port of `packages/gateway/src/compaction.ts`.
//!
//! `compactIfNeeded` and `getCompactionConfig` stay in TypeScript.

#![forbid(unsafe_code)]

use serde_json::{Map, Value};

const SUMMARIZATION_TEMPLATE: &str = "You are a conversation summarizer. Summarize the following conversation history into a structured format. Preserve all important context, decisions, and current state.\n\nOutput format:\n## Objective\n- [what the user is trying to accomplish]\n\n## Important Details\n- [constraints, decisions, facts, assumptions]\n\n## Work State\n- Completed: [finished work, verified facts]\n- Active: [current work, partial changes]\n- Blocked: [blockers, failing commands]\n\n## Next Move\n1. [immediate concrete action]\n2. [next action if known]\n\nConversation to summarize:\n";

fn mk<'a>(v: &'a Value, k: &str) -> Option<&'a Value> {
    match v {
        Value::Object(m) if m.len() == 1 => m.get(k),
        _ => None,
    }
}

fn truthy(v: &Value) -> bool {
    match v {
        Value::Null | Value::Bool(false) => false,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()),
        Value::String(s) => !s.is_empty(),
        Value::Object(m) if m.len() == 1 => match m.iter().next() {
            Some((k, x)) if k == "$undefined" => x != &Value::Bool(true),
            Some((k, x)) if k == "$num" => x != "NaN" && x != "-0",
            Some((k, x)) if k == "$bigint" => x != "0",
            Some((k, x)) if k == "$utf16" => x.as_array().is_some_and(|a| !a.is_empty()),
            _ => true,
        },
        _ => true,
    }
}

fn ceil4(len: usize) -> f64 {
    if len == 0 {
        0.0
    } else {
        (len as f64 / 4.0).ceil()
    }
}

fn clean(v: &Value) -> Result<Option<Value>, String> {
    if mk(v, "$undefined") == Some(&Value::Bool(true)) {
        return Ok(None);
    }
    if let Value::Array(a) = v {
        let mut out = Vec::with_capacity(a.len());
        for x in a {
            out.push(clean(x)?.unwrap_or(Value::Null));
        }
        return Ok(Some(Value::Array(out)));
    }
    let Some(m) = v.as_object() else {
        return Ok(Some(v.clone()));
    };
    if m.len() == 1 {
        let (k, x) = m.iter().next().ok_or("unreachable")?;
        return Ok(Some(match k.as_str() {
            "$bigint" => return Err("TypeError: serialize BigInt".into()),
            "$num" => {
                if x == "-0" {
                    Value::from(0)
                } else {
                    Value::Null
                }
            }
            "$date" => match x.as_str() {
                Some(d) if d != "Invalid" => Value::String(d.into()),
                _ => Value::Null,
            },
            "$regexp" | "$map" | "$set" => Value::Object(Map::new()),
            "$utf16" => {
                let it = x.as_array().into_iter().flatten();
                let u16s: Vec<u16> = it.filter_map(|u| u16::try_from(u.as_u64()?).ok()).collect();
                Value::String(String::from_utf16_lossy(&u16s))
            }
            "$bytes" | "$buffer" => {
                let it = x.as_array().into_iter().flatten().enumerate();
                Value::Object(it.map(|(i, b)| (i.to_string(), b.clone())).collect())
            }
            "$object" if x.is_object() => clean(x)?.unwrap_or(Value::Null),
            _ => clean_map(m)?,
        }));
    }
    Ok(Some(clean_map(m)?))
}

fn clean_map(m: &Map<String, Value>) -> Result<Value, String> {
    let mut out = Map::new();
    for (k, v) in m {
        if let Some(c) = clean(v)? {
            out.insert(k.clone(), c);
        }
    }
    Ok(Value::Object(out))
}

fn js_stringify(v: &Value) -> Result<Option<String>, String> {
    let Some(c) = clean(v)? else { return Ok(None) };
    Ok(Some(serde_json::to_string(&c).map_err(|e| e.to_string())?))
}

fn json_tok(v: &Value) -> Result<f64, String> {
    Ok(js_stringify(v)?.map_or(0.0, |s| ceil4(s.encode_utf16().count())))
}

fn str_tok(v: &Value) -> f64 {
    if let Some(s) = v.as_str() {
        return ceil4(s.encode_utf16().count());
    }
    mk(v, "$utf16")
        .and_then(Value::as_array)
        .map_or(f64::NAN, |a| ceil4(a.len()))
}

fn msg_obj(msg: &Value) -> Option<&Map<String, Value>> {
    mk(msg, "$object").and_then(Value::as_object).or_else(|| {
        msg.as_object().filter(|_| {
            mk(msg, "$num").is_none() && mk(msg, "$bigint").is_none() && mk(msg, "$utf16").is_none()
        })
    })
}

fn estimate_messages(messages: Value) -> Result<f64, String> {
    let items = match messages {
        Value::Array(a) => a,
        Value::String(s) => s.chars().map(|c| Value::String(c.into())).collect(),
        Value::Object(m) if m.len() == 1 => m
            .get("$set")
            .or_else(|| m.get("$map"))
            .and_then(Value::as_array)
            .cloned()
            .ok_or("TypeError: messages is not iterable")?,
        _ => return Err("TypeError: messages is not iterable".into()),
    };
    let mut total = 0.0;
    for msg in items {
        if msg.is_null() {
            return Err("TypeError: null.content".into());
        }
        if mk(&msg, "$undefined").is_some() {
            return Err("TypeError: undefined.content".into());
        }
        total += 4.0;
        let obj = msg_obj(&msg);
        if let Some(c) = obj.and_then(|m| m.get("content")) {
            if c.is_string() || mk(c, "$utf16").is_some() {
                total += str_tok(c);
            } else if let Some(parts) = c.as_array() {
                for p in parts {
                    if p.is_string() || mk(p, "$utf16").is_some() {
                        total += str_tok(p);
                    } else if matches!(p, Value::Object(_) | Value::Array(_))
                        && !matches!(p, Value::Object(m) if m.len() == 1 && matches!(m.keys().next().map(String::as_str), Some("$undefined" | "$num" | "$bigint")))
                    {
                        total += json_tok(p)?;
                    }
                }
            }
        }
        if let Some(r) = obj.and_then(|m| m.get("reasoning_content"))
            && truthy(r)
        {
            total += str_tok(r);
        }
        if let Some(Value::Array(tcs)) = obj.and_then(|m| m.get("tool_calls")) {
            for tc in tcs {
                total += json_tok(tc)?;
            }
        }
    }
    Ok(total)
}

/// Port of `needsCompaction` (`packages/gateway/src/compaction.ts:35`).
pub fn needs_compaction(
    system: Value,
    messages: Value,
    tools: Option<Value>,
    context_window: Option<f64>,
    threshold: Option<f64>,
) -> Result<bool, String> {
    let thr = threshold.unwrap_or(0.8);
    if thr <= 0.0 || thr >= 1.0 {
        return Ok(false);
    }
    let window = context_window
        .filter(|w| !w.is_nan() && *w != 0.0)
        .unwrap_or(128000.0);
    let max_tokens = (window * thr).floor();
    let sys_tok = if !truthy(&system) {
        0.0
    } else {
        str_tok(&system)
    };
    let msg_tok = estimate_messages(messages)?;
    let tool_tok = match tools.filter(truthy) {
        Some(t) => json_tok(&t)?,
        None => 0.0,
    };
    Ok(sys_tok + msg_tok + tool_tok > max_tokens)
}

fn slice_idx(i: f64, len: usize) -> usize {
    if i.is_nan() {
        0
    } else if i < 0.0 {
        ((len as f64) + i).max(0.0) as usize
    } else {
        i.min(len as f64) as usize
    }
}

/// Port of `selectMessagesToCompact` (`packages/gateway/src/compaction.ts:52`).
pub fn select_messages_to_compact(
    messages: Value,
    tail_turns: Option<f64>,
) -> Result<Value, String> {
    if messages.is_null() {
        return Err("TypeError: Cannot read properties of null (reading 'length')".into());
    }
    if mk(&messages, "$undefined").is_some() {
        return Err("TypeError: Cannot read properties of undefined (reading 'length')".into());
    }
    let preserve = tail_turns.unwrap_or(2.0) * 2.0;
    if let Value::String(s) = &messages {
        let units: Vec<u16> = s.encode_utf16().collect();
        if (units.len() as f64) <= preserve {
            return Ok(Value::Object(Map::from_iter([
                ("toCompact".into(), Value::Array(Vec::new())),
                ("toPreserve".into(), messages),
            ])));
        }
        let b = slice_idx((units.len() as f64) - preserve, units.len());
        return Ok(Value::Object(Map::from_iter([
            (
                "toCompact".into(),
                Value::String(String::from_utf16_lossy(&units[..b])),
            ),
            (
                "toPreserve".into(),
                Value::String(String::from_utf16_lossy(&units[b..])),
            ),
        ])));
    }
    let Some(arr) = messages.as_array() else {
        return Err("TypeError: messages.slice is not a function".into());
    };
    if (arr.len() as f64) <= preserve {
        return Ok(Value::Object(Map::from_iter([
            ("toCompact".into(), Value::Array(Vec::new())),
            ("toPreserve".into(), Value::Array(arr.clone())),
        ])));
    }
    let mut b = slice_idx((arr.len() as f64) - preserve, arr.len());
    while b > 0
        && arr
            .get(b)
            .and_then(msg_obj)
            .and_then(|m| m.get("role"))
            .and_then(Value::as_str)
            == Some("tool")
    {
        b -= 1;
    }
    Ok(Value::Object(Map::from_iter([
        ("toCompact".into(), Value::Array(arr[..b].to_vec())),
        ("toPreserve".into(), Value::Array(arr[b..].to_vec())),
    ])))
}

/// Port of `buildSummarizationPrompt` (`packages/gateway/src/compaction.ts:69`).
pub fn build_summarization_prompt(messages: Value) -> Result<String, String> {
    if messages.is_null() {
        return Err("TypeError: Cannot read properties of null (reading 'map')".into());
    }
    if mk(&messages, "$undefined").is_some() {
        return Err("TypeError: Cannot read properties of undefined (reading 'map')".into());
    }
    let Some(arr) = messages.as_array() else {
        return Err("TypeError: messages.map is not a function".into());
    };
    let mut parts = Vec::with_capacity(arr.len());
    for msg in arr {
        if msg.is_null() {
            return Err("TypeError: Cannot read properties of null (reading 'role')".into());
        }
        if mk(msg, "$undefined").is_some() {
            return Err("TypeError: Cannot read properties of undefined (reading 'role')".into());
        }
        let obj = msg_obj(msg);
        let role = if obj.and_then(|m| m.get("role")).and_then(Value::as_str) == Some("user") {
            "[User]"
        } else {
            "[Assistant]"
        };
        let content = match obj.and_then(|m| m.get("content")) {
            Some(Value::String(s)) => s.clone(),
            Some(c) if mk(c, "$utf16").is_some() => {
                let it = mk(c, "$utf16")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten();
                let u16s: Vec<u16> = it.filter_map(|u| u16::try_from(u.as_u64()?).ok()).collect();
                String::from_utf16_lossy(&u16s)
            }
            Some(c) => js_stringify(c)?.unwrap_or_else(|| "undefined".into()),
            None => "undefined".into(),
        };
        let tc = match obj.and_then(|m| m.get("tool_calls")).filter(|v| truthy(v)) {
            Some(t) => format!(
                "\nTool calls: {}",
                js_stringify(t)?.unwrap_or_else(|| "undefined".into())
            ),
            None => String::new(),
        };
        parts.push(format!("{role}: {content}{tc}"));
    }
    Ok(format!("{SUMMARIZATION_TEMPLATE}{}", parts.join("\n\n")))
}
