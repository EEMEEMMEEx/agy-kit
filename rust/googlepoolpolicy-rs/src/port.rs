//! The Rust port of `packages/patcher/src/googlePoolPolicy.ts`.
//!
//! `now` defaults to the pinned clock the recorder used, as in `fs-resilience-rs`.

#![forbid(unsafe_code)]

mod pinned;

use chrono::{DateTime, Local, NaiveDate, NaiveDateTime};
use regex::Regex;
use serde_json::Value;
use std::time::UNIX_EPOCH;

const MAX_DELAY_MS: f64 = 31.0 * 24.0 * 60.0 * 60.0 * 1000.0;

fn re(pattern: &'static str) -> Result<Regex, String> {
    Regex::new(pattern).map_err(|e| format!("Rust regex error: {e}"))
}

fn bounded_delay(value: f64) -> Option<f64> {
    if value.is_finite() && value >= 0.0 {
        Some(MAX_DELAY_MS.min(value.ceil()))
    } else {
        None
    }
}

fn js_string(value: &Value) -> String {
    match value {
        Value::Null => "null".into(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => crate::js::number_to_string(n.as_f64().unwrap_or(f64::NAN)),
        Value::String(s) => s.clone(),
        Value::Array(items) => items
            .iter()
            .map(|v| {
                if v.is_null() {
                    String::new()
                } else {
                    js_string(v)
                }
            })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

fn js_truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

fn is_object(value: &Value) -> bool {
    value.is_object() && !value.is_null()
}

fn duration(value: &Value) -> Option<f64> {
    if let Value::String(s) = value {
        if !re(r"^(?:\d+(?:\.\d+)?[smhd])+$").ok()?.is_match(s) {
            return None;
        }
        let part = re(r"(\d+(?:\.\d+)?)([smhd])").ok()?;
        let mut total = 0.0;
        for caps in part.captures_iter(s) {
            let amount: f64 = caps.get(1)?.as_str().parse().ok()?;
            let mult = match caps.get(2)?.as_str() {
                "s" => 1000.0,
                "m" => 60_000.0,
                "h" => 3_600_000.0,
                _ => 86_400_000.0,
            };
            total += amount * mult;
        }
        return bounded_delay(total);
    }
    if is_object(value) {
        let object = value.as_object()?;
        let seconds = js_string(object.get("seconds").unwrap_or(&Value::Null));
        if !re(r"^(?:0|[1-9]\d*)$").ok()?.is_match(&seconds) {
            return None;
        }
        let nanos = match object.get("nanos") {
            None => 0.0,
            Some(v) => v.as_f64()?,
        };
        if !nanos.is_finite() || nanos.fract() != 0.0 || !(0.0..1e9).contains(&nanos) {
            return None;
        }
        let secs: f64 = seconds.parse().ok()?;
        return bounded_delay(secs * 1000.0 + nanos / 1e6);
    }
    None
}

/// The subset of `Date.parse` the policy uses: ISO, HTTP dates and plain calendar dates,
/// all interpreted in the UTC time zone the recorder pins.
fn date_parse(text: &str) -> Option<f64> {
    if let Ok(dt) = DateTime::parse_from_rfc3339(text) {
        return Some(dt.timestamp_millis() as f64);
    }
    if let Ok(dt) = DateTime::parse_from_rfc2822(text) {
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
    // V8 also accepts the legacy `Mon Dec 14 2026 00:00:00 (Time Zone Name)` spelling and
    // reads the clock before the parenthetical as local time.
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
    // V8's legacy fallback reads a trailing bare or `-`-prefixed number: one digit is a
    // month of 2001, two digits map 00-49 to 2000-2049 and 50-99 to 1950-1999, and three
    // or more are a literal year. The clock is read as local midnight of that date.
    let digits = if !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit()) {
        Some(text)
    } else {
        text.rsplit_once('-')
            .map(|(_, d)| d)
            .filter(|d| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit()))
    }?;
    let n: i64 = digits.parse().ok()?;
    let (year, month) = match digits.len() {
        1 if n > 0 => (2001, n as u32),
        1 => (2000, 1),
        2 => (if n <= 49 { 2000 + n } else { 1900 + n }, 1),
        _ => (n, 1),
    };
    let year = u32::try_from(year).ok()?.clamp(0, 9999);
    let date = NaiveDate::from_ymd_opt(year as i32, month, 1)?;
    Some(
        date.and_hms_opt(0, 0, 0)?
            .and_local_timezone(Local)
            .earliest()?
            .timestamp_millis() as f64,
    )
}

fn header_value(retry_after: &Option<Value>) -> Result<Option<String>, String> {
    let value = match retry_after {
        None => return Ok(None),
        Some(Value::Array(items)) => match items.first() {
            None => return Ok(None),
            Some(Value::String(s)) => s,
            Some(_) => return Err("TypeError: retryAfter[0].trim is not a function".into()),
        },
        Some(Value::String(s)) => s,
        Some(_) => return Err("TypeError: retryAfter.trim is not a function".into()),
    };
    Ok(Some(value.trim().to_string()))
}

/// The subtraction `Date.parse(header) - now` coerces `now` with ToNumber.
fn js_to_number(value: &Value) -> f64 {
    match value {
        Value::Null => 0.0,
        Value::Bool(b) => f64::from(*b),
        Value::Number(n) => n.as_f64().unwrap_or(f64::NAN),
        Value::String(s) => {
            let text = s.trim();
            if text.is_empty() {
                0.0
            } else {
                text.parse::<f64>().unwrap_or(f64::NAN)
            }
        }
        Value::Array(items) => match items.as_slice() {
            [] => 0.0,
            [one] if !matches!(one, Value::Null | Value::Array(_) | Value::Object(_)) => {
                js_to_number(one)
            }
            _ => f64::NAN,
        },
        Value::Object(_) => f64::NAN,
    }
}

fn default_now(now: &Option<Value>) -> f64 {
    match now {
        None => pinned::now_ms(),
        Some(value) => crate::js::as_number(value).unwrap_or_else(|| js_to_number(value)),
    }
}

fn slice(text: &str, max: usize) -> String {
    let units = crate::utf16::units(text);
    if units.len() <= max {
        text.to_string()
    } else {
        crate::utf16::slice(&units, 0, max)
    }
}

/// Port of `classifyGoogleRateLimit` (`packages/patcher/src/googlePoolPolicy.ts:37`).
pub fn classify_google_rate_limit(
    body: String,
    retry_after: Option<Value>,
    now: Option<Value>,
) -> Result<Value, String> {
    let now = default_now(&now);
    let header = header_value(&retry_after)?;
    let mut retry_after_ms = match header.as_deref() {
        Some(h) if !h.is_empty() => {
            let numeric = re(r"^\d+(?:\.\d+)?$")?.is_match(h);
            let value = if numeric {
                h.parse::<f64>().ok().map(|n| n * 1000.0)
            } else {
                date_parse(h).map(|t| t - now)
            };
            value.and_then(bounded_delay)
        }
        _ => None,
    };

    let mut reason = "rate-limited";
    let text = slice(&body, 16 * 1024);
    if let Ok(data) = serde_json::from_str::<Value>(&text) {
        let error = match data.get("error") {
            Some(err) if js_truthy(err) && is_object(err) => err,
            _ => &data,
        };
        let details: Vec<&Value> = match error.get("details") {
            Some(Value::Array(items)) => items.iter().take(32).collect(),
            _ => Vec::new(),
        };
        let mut descriptions: Vec<String> = Vec::new();
        if let Some(Value::String(msg)) = error.get("message") {
            descriptions.push(slice(msg, 2048));
        }
        let mut hints: Vec<f64> = Vec::new();
        let reset_re = re(
            r"(?i)\b(?:resets?\s+in|reset\s+after)\s+((?:\d+(?:\.\d+)?[smhd]\s*)+)(?:[.,;!)]|$)",
        )?;
        if let Some(caps) = descriptions
            .first()
            .and_then(|first| reset_re.captures(first))
        {
            let compact: String = caps
                .get(1)
                .map_or("", |m| m.as_str())
                .split_whitespace()
                .collect();
            if let Some(delay) = duration(&Value::String(compact.to_lowercase())) {
                hints.push(delay);
            }
        }
        for detail in details {
            if !js_truthy(detail) || !is_object(detail) {
                continue;
            }
            let kind = detail.get("@type").and_then(Value::as_str).unwrap_or("");
            if kind == "type.googleapis.com/google.rpc.RetryInfo"
                && let Some(delay) = detail.get("retryDelay").and_then(duration)
            {
                hints.push(delay);
            }
            if kind == "type.googleapis.com/google.rpc.ErrorInfo" {
                if let Some(Value::String(r)) = detail.get("reason") {
                    descriptions.push(slice(r, 256));
                }
                let metadata = match detail.get("metadata") {
                    Some(m) if js_truthy(m) && is_object(m) => m,
                    _ => continue,
                };
                if let Some(delay) = metadata.get("quotaResetDelay").and_then(duration) {
                    hints.push(delay);
                }
                let reset = metadata
                    .get("quotaResetTimeStamp")
                    .or_else(|| metadata.get("quotaResetTimestamp"));
                if let Some(Value::String(s)) = reset
                    && let Some(until) = date_parse(s).map(|t| t - now).and_then(bounded_delay)
                {
                    hints.push(until);
                }
            }
        }
        let description = descriptions.join(" ").to_lowercase();
        let rate = re(r"per[_ ]minute|\brpm\b|rate[_ ]limit")?.is_match(&description);
        let quota = re(
            r"quota[_ ]exhausted|daily[_ ]limit|weekly[_ ]limit|insufficient[_ ]credits?|individual\s+quota|quota\s+(?:reached|exceeded)",
        )?
        .is_match(&description);
        if !rate && quota {
            reason = "quota-exhausted";
        }
        if retry_after_ms.is_none() && !hints.is_empty() {
            retry_after_ms = Some(hints.iter().copied().fold(f64::NEG_INFINITY, f64::max));
        }
    }
    let mut out = serde_json::Map::new();
    out.insert("reason".into(), Value::String(reason.into()));
    if let Some(ms) = retry_after_ms {
        out.insert("retryAfterMs".into(), crate::js::number(ms));
    }
    Ok(Value::Object(out))
}
