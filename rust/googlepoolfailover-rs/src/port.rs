//! The Rust port of `packages/patcher/src/proxy/googlePoolFailover.ts`.
//!
//! `resolveGoogleFailoverPool` stays in TypeScript: callers assert exact model object identity,
//! which cannot survive the JSON bridge. `attemptGooglePoolFailover` drives Node HTTP handles.

#![forbid(unsafe_code)]

use regex::Regex;
use serde_json::Value;
use std::sync::OnceLock;

fn reason() -> Result<&'static Regex, String> {
    static R: OnceLock<Result<Regex, String>> = OnceLock::new();
    R.get_or_init(|| {
        Regex::new(
            r"^(?:RATE_LIMIT_EXCEEDED|QUOTA_EXCEEDED|QUOTA_EXHAUSTED|DAILY_LIMIT_EXCEEDED|WEEKLY_LIMIT_EXCEEDED)$",
        )
        .map_err(|e| e.to_string())
    })
    .as_ref()
    .map_err(|e| e.clone())
}

fn is_undefined(value: &Value) -> bool {
    value
        .as_object()
        .is_some_and(|o| o.len() == 1 && o.get("$undefined") == Some(&Value::Bool(true)))
}

fn as_number(value: &Value) -> Option<f64> {
    match value {
        Value::Number(n) => n.as_f64(),
        Value::Object(o) if o.len() == 1 => match o.get("$num").and_then(Value::as_str) {
            Some("NaN") => Some(f64::NAN),
            Some("Infinity") => Some(f64::INFINITY),
            Some("-Infinity") => Some(f64::NEG_INFINITY),
            Some("-0") => Some(-0.0),
            _ => None,
        },
        _ => None,
    }
}

/// Property access on a primitive (other than null/undefined) yields `undefined` in JS.
fn get<'a>(value: &'a Value, key: &str) -> Option<&'a Value> {
    value
        .as_object()
        .and_then(|o| o.get(key))
        .filter(|v| !is_undefined(v))
}

fn truthy(value: &Value) -> bool {
    if is_undefined(value) {
        return false;
    }
    match value {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) => true,
        Value::Object(_) => as_number(value).is_none_or(|x| x != 0.0 && !x.is_nan()),
    }
}

/// Port of `isGoogleQuotaFailure` (`packages/patcher/src/proxy/googlePoolFailover.ts:55`).
pub fn is_google_quota_failure(status: f64, body: String) -> Result<bool, String> {
    if status == f64::from(429) {
        return Ok(true);
    }
    if status != f64::from(400) && status != f64::from(403) {
        return Ok(false);
    }
    let Ok(value) = serde_json::from_str::<Value>(&body) else {
        return Ok(false);
    };
    let error = get(&value, "error").filter(|v| truthy(v)).unwrap_or(&value);
    if get(error, "status").and_then(Value::as_str) == Some("RESOURCE_EXHAUSTED") {
        return Ok(true);
    }
    if let Some(Value::Array(details)) = get(error, "details") {
        for detail in details {
            if get(detail, "@type").and_then(Value::as_str)
                == Some("type.googleapis.com/google.rpc.ErrorInfo")
                && get(detail, "reason")
                    .and_then(Value::as_str)
                    .is_some_and(|r| reason().is_ok_and(|re| re.is_match(r)))
            {
                return Ok(true);
            }
        }
    }
    Ok(false)
}
