//! Port of `packages/gateway/src/token-estimator.ts`.

#![forbid(unsafe_code)]

use serde_json::{Map, Value};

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
            "$utf16" => Value::String(utf16_decode(x)),
            "$bytes" | "$buffer" => bytes_obj(x),
            "$object" if x.is_object() => clean(x)?.unwrap_or(Value::Null),
            _ => clean_map(m)?,
        }));
    }
    Ok(Some(clean_map(m)?))
}

fn utf16_decode(x: &Value) -> String {
    let it = x.as_array().into_iter().flatten();
    let u16s: Vec<u16> = it.filter_map(|u| u16::try_from(u.as_u64()?).ok()).collect();
    String::from_utf16_lossy(&u16s)
}

fn bytes_obj(x: &Value) -> Value {
    let it = x.as_array().into_iter().flatten().enumerate();
    Value::Object(it.map(|(i, b)| (i.to_string(), b.clone())).collect())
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

fn json_tok(v: &Value) -> Result<f64, String> {
    let Some(c) = clean(v)? else { return Ok(0.0) };
    let s = serde_json::to_string(&c).map_err(|e| e.to_string())?;
    Ok(ceil4(s.encode_utf16().count()))
}

fn str_tok(v: &Value) -> f64 {
    if let Some(s) = v.as_str() {
        return ceil4(s.encode_utf16().count());
    }
    mk(v, "$utf16")
        .and_then(Value::as_array)
        .map_or(f64::NAN, |a| ceil4(a.len()))
}

pub fn estimate_tokens(text: Value) -> Result<f64, String> {
    Ok(if !truthy(&text) { 0.0 } else { str_tok(&text) })
}

pub fn estimate_system_tokens(system: Value) -> Result<f64, String> {
    estimate_tokens(system)
}

pub fn estimate_message_tokens(messages: Value) -> Result<f64, String> {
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
        let obj = mk(&msg, "$object").and_then(Value::as_object).or_else(|| {
            msg.as_object().filter(|_| {
                mk(&msg, "$num").is_none()
                    && mk(&msg, "$bigint").is_none()
                    && mk(&msg, "$utf16").is_none()
            })
        });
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

pub fn estimate_tool_tokens(tools: Option<Value>) -> Result<f64, String> {
    match tools.filter(truthy) {
        Some(v) => json_tok(&v),
        None => Ok(0.0),
    }
}
