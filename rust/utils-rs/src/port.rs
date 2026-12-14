//! Port of `packages/gateway/src/utils/parse-tool-args.ts`.

#![forbid(unsafe_code)]

use serde_json::{Map, Value};

/// Port of `parseToolArgs` (`packages/gateway/src/utils/parse-tool-args.ts:1`).
pub fn parse_tool_args(raw: Value) -> Result<Value, String> {
    let is_undef = matches!(&raw, Value::Object(m) if m.len() == 1 && m.get("$undefined") == Some(&Value::Bool(true)));
    if raw.is_null() || is_undef {
        return Ok(Value::Object(Map::new()));
    }
    let is_prim_marker = matches!(&raw, Value::Object(m) if m.len() == 1 && (m.contains_key("$num") || m.contains_key("$bigint") || m.contains_key("$utf16")));
    if matches!(raw, Value::Array(_) | Value::Object(_)) && !is_prim_marker {
        return Ok(raw);
    }
    let s = match &raw {
        Value::String(s) => s.as_str(),
        Value::Bool(true) => "true",
        Value::Bool(false) => "false",
        Value::Number(_) => return Ok(raw),
        Value::Object(m) if m.len() == 1 && m.contains_key("$utf16") => {
            let u16s: Vec<u16> = m["$utf16"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|u| u.as_u64().and_then(|x| u16::try_from(x).ok()))
                .collect();
            let decoded = String::from_utf16_lossy(&u16s);
            return Ok(serde_json::from_str(&decoded).unwrap_or_else(|_| Value::Object(Map::new())));
        }
        _ => return Ok(Value::Object(Map::new())),
    };
    if s.trim() == "-0" {
        return Ok(Value::Object(Map::from_iter([(
            "$num".into(),
            Value::String("-0".into()),
        )])));
    }
    Ok(serde_json::from_str(s).unwrap_or_else(|_| Value::Object(Map::new())))
}
