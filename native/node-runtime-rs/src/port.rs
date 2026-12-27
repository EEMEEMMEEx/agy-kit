//! The Rust port of `packages/shared/src/node-runtime.mjs`.
#![forbid(unsafe_code)]

use crate::js::{self, is_undefined};
use serde_json::{Value, json};
use std::path::Path;

const MIN_NODE_MAJOR: f64 = 22.0;
const MIN_NODE_MINOR: f64 = 13.0;
const MAX_SAFE_INT: u64 = 9_007_199_254_740_991;

type VersionPart = (f64, Value);
type VersionParts = (VersionPart, VersionPart, VersionPart);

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
    if let Some(n) = js::as_number(v) {
        return n != 0.0 && !n.is_nan();
    }
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::String(s) => !s.is_empty(),
        Value::Number(_) => false,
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
    match v {
        Value::String(s) => s.clone(),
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
            if let Some(u) = js::string_units(v) {
                return String::from_utf16_lossy(&u);
            }
            if let Some(s) = o.get("$bigint").and_then(Value::as_str) {
                return s.to_string();
            }
            "[object Object]".into()
        }
        Value::Number(_) => String::new(),
    }
}

fn parse_digits_num(s: &str) -> (f64, Value) {
    if let Ok(u) = s.parse::<u64>()
        && u <= MAX_SAFE_INT
    {
        return (u as f64, Value::Number(u.into()));
    }
    let f = s.parse::<f64>().unwrap_or(f64::INFINITY);
    (f, js::number(f))
}

fn parse_version_parts(version_string: &Value) -> Option<VersionParts> {
    let raw = if js_truthy(version_string) {
        js_string(version_string)
    } else {
        String::new()
    };
    let trimmed = raw.trim_matches(is_js_ws);
    let rest = trimmed.strip_prefix('v').unwrap_or(trimmed);
    let b = rest.as_bytes();
    let take_digits = |start: usize| -> Option<(&str, usize)> {
        let mut i = start;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        (i > start).then(|| (&rest[start..i], i))
    };
    let (d1, i) = take_digits(0)?;
    if b.get(i) != Some(&b'.') {
        return None;
    }
    let (d2, i) = take_digits(i + 1)?;
    if b.get(i) != Some(&b'.') {
        return None;
    }
    let (d3, _) = take_digits(i + 1)?;
    Some((
        parse_digits_num(d1),
        parse_digits_num(d2),
        parse_digits_num(d3),
    ))
}

/// Port of `parseNodeVersion` (`packages/shared/src/node-runtime.mjs:8`).
pub fn parse_node_version(version_string: Value) -> Result<Value, String> {
    match parse_version_parts(&version_string) {
        Some(((_, maj), (_, min), (_, pat))) => Ok(json!({
            "major": maj,
            "minor": min,
            "patch": pat,
        })),
        None => Ok(Value::Null),
    }
}

/// Port of `isSupportedNodeVersion` (`packages/shared/src/node-runtime.mjs:14`).
pub fn is_supported_node_version(version_string: Value) -> Result<Value, String> {
    let ok = parse_version_parts(&version_string).is_some_and(|((maj, _), (min, _), _)| {
        maj > MIN_NODE_MAJOR || (maj == MIN_NODE_MAJOR && min >= MIN_NODE_MINOR)
    });
    Ok(Value::Bool(ok))
}

fn host_platform() -> &'static str {
    if cfg!(windows) {
        "win32"
    } else if cfg!(target_os = "macos") {
        "darwin"
    } else {
        std::env::consts::OS
    }
}

fn host_homedir() -> String {
    if cfg!(windows) {
        if let Ok(p) = std::env::var("USERPROFILE")
            && !p.is_empty()
        {
            return p;
        }
        let drive = std::env::var("HOMEDRIVE").unwrap_or_default();
        let path = std::env::var("HOMEPATH").unwrap_or_default();
        if !drive.is_empty() || !path.is_empty() {
            return format!("{drive}{path}");
        }
    }
    std::env::var("HOME").unwrap_or_default()
}

fn normalize_segments(rest: &str, sep: char, is_abs: bool) -> String {
    let mut stack: Vec<&str> = Vec::new();
    for seg in rest.split(sep) {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            if stack.last().is_some_and(|&s| s != "..") {
                stack.pop();
            } else if !is_abs {
                stack.push("..");
            }
        } else {
            stack.push(seg);
        }
    }
    stack.join(&sep.to_string())
}

fn posix_normalize(p: &str) -> String {
    if p.is_empty() {
        return ".".into();
    }
    let is_abs = p.starts_with('/');
    let trailing = p.ends_with('/');
    let mut out = normalize_segments(p, '/', is_abs);
    if out.is_empty() && !is_abs {
        out = ".".into();
    }
    if !out.is_empty() && trailing {
        out.push('/');
    }
    if is_abs { format!("/{out}") } else { out }
}

fn posix_join(parts: &[&str]) -> String {
    let joined: Vec<&str> = parts.iter().copied().filter(|s| !s.is_empty()).collect();
    if joined.is_empty() {
        return ".".into();
    }
    posix_normalize(&joined.join("/"))
}

fn win32_is_abs(p: &str) -> bool {
    let b = p.as_bytes();
    if b.is_empty() {
        return false;
    }
    if b[0] == b'/' || b[0] == b'\\' {
        return true;
    }
    b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'/' || b[2] == b'\\')
}

fn win32_normalize(p: &str) -> String {
    if p.is_empty() {
        return ".".into();
    }
    let s = p.replace('/', "\\");
    let trailing = s.ends_with('\\');
    let b = s.as_bytes();
    let (device, is_abs, rest) = if s.starts_with("\\\\") {
        let trimmed = s.trim_start_matches('\\');
        let mut iter = trimmed.splitn(3, '\\');
        let host = iter.next().unwrap_or("");
        let share = iter.next().unwrap_or("");
        let tail = iter.next().unwrap_or("");
        if !host.is_empty() && !share.is_empty() {
            (format!("\\\\{host}\\{share}\\"), true, tail)
        } else {
            ("\\".into(), true, trimmed)
        }
    } else if s.starts_with('\\') {
        ("\\".into(), true, s.trim_start_matches('\\'))
    } else if b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':' {
        if b.get(2) == Some(&b'\\') {
            (format!("{}:\\", b[0] as char), true, &s[3..])
        } else {
            (format!("{}:", b[0] as char), false, &s[2..])
        }
    } else {
        (String::new(), false, s.as_str())
    };
    let mut tail = normalize_segments(rest, '\\', is_abs);
    if tail.is_empty() && !is_abs {
        tail = ".".into();
    }
    if !tail.is_empty() && trailing {
        tail.push('\\');
    }
    format!("{device}{tail}")
}

fn win32_join(parts: &[&str]) -> String {
    let joined: Vec<&str> = parts.iter().copied().filter(|s| !s.is_empty()).collect();
    if joined.is_empty() {
        return ".".into();
    }
    win32_normalize(&joined.join("\\"))
}

fn resolve_abs_env(raw: Option<&Value>, fallback: String, platform: &str) -> String {
    if let Some(Value::String(s)) = raw {
        let trimmed = s.trim_matches(is_js_ws);
        if !trimmed.is_empty() {
            if platform == "win32" && win32_is_abs(trimmed) {
                return win32_normalize(trimmed);
            }
            if platform != "win32" && trimmed.starts_with('/') {
                return posix_normalize(trimmed);
            }
        }
    }
    fallback
}

fn read_env_opt(
    opts_obj: Option<&serde_json::Map<String, Value>>,
    key: &str,
) -> Result<Option<Value>, String> {
    let Some(env_val) = opts_obj
        .and_then(|o| o.get("env"))
        .filter(|v| !is_undefined(v))
    else {
        return Ok(std::env::var(key).ok().map(Value::String));
    };
    if env_val.is_null() {
        return Err(format!(
            "TypeError: Cannot read properties of null (reading '{key}')"
        ));
    }
    Ok(env_val
        .as_object()
        .and_then(|o| o.get(key))
        .filter(|v| !is_undefined(v))
        .cloned())
}

fn read_home_opt(opts_obj: Option<&serde_json::Map<String, Value>>) -> Result<String, String> {
    let Some(home_val) = opts_obj
        .and_then(|o| o.get("home"))
        .filter(|v| !is_undefined(v))
    else {
        return Ok(host_homedir());
    };
    match home_val {
        Value::String(s) => Ok(s.clone()),
        _ => Err("TypeError: The \"path\" argument must be of type string".into()),
    }
}

fn antigravity_user_data_dir(opts: &Value) -> Result<String, String> {
    let obj = opts.as_object();
    let platform = match obj
        .and_then(|o| o.get("platform"))
        .filter(|v| !is_undefined(v))
    {
        Some(Value::String(s)) => s.as_str(),
        Some(_) => "",
        None => host_platform(),
    };
    if platform == "win32" {
        let env_val = read_env_opt(obj, "APPDATA")?;
        let home = read_home_opt(obj)?;
        let fallback = win32_join(&[&home, "AppData", "Roaming"]);
        let app_data = resolve_abs_env(env_val.as_ref(), fallback, platform);
        return Ok(win32_join(&[&app_data, "Antigravity"]));
    }
    if platform == "darwin" {
        let home = read_home_opt(obj)?;
        return Ok(posix_join(&[
            &home,
            "Library",
            "Application Support",
            "Antigravity",
        ]));
    }
    let env_val = read_env_opt(obj, "XDG_CONFIG_HOME")?;
    let home = read_home_opt(obj)?;
    let fallback = posix_join(&[&home, ".config"]);
    let xdg = resolve_abs_env(env_val.as_ref(), fallback, platform);
    Ok(posix_join(&[&xdg, "Antigravity"]))
}

fn candidates_vec(options: &Value) -> Result<Vec<String>, String> {
    if options.is_null() {
        return Err("TypeError: Cannot read properties of null (reading 'platform')".into());
    }
    let opts = if is_undefined(options) {
        Value::Object(Default::default())
    } else {
        options.clone()
    };
    let platform_val = opts
        .as_object()
        .and_then(|o| o.get("platform"))
        .filter(|v| js_truthy(v));
    let is_win = match platform_val {
        Some(Value::String(s)) => s == "win32",
        Some(_) => false,
        None => host_platform() == "win32",
    };
    let user_data = antigravity_user_data_dir(&opts)?;
    if is_win {
        Ok(vec![
            win32_join(&[&user_data, "bin", "agy-node.exe"]),
            win32_join(&[&user_data, "bin", "agy-node.cmd"]),
        ])
    } else {
        Ok(vec![posix_join(&[&user_data, "bin", "agy-node"])])
    }
}

/// Port of `bundledAgyNodeCandidates` (`packages/shared/src/node-runtime.mjs:30`).
pub fn bundled_agy_node_candidates(options: Value) -> Result<Value, String> {
    Ok(Value::Array(
        candidates_vec(&options)?
            .into_iter()
            .map(Value::String)
            .collect(),
    ))
}

/// Port of `findBundledAgyNode` (`packages/shared/src/node-runtime.mjs:43`).
pub fn find_bundled_agy_node(options: Value) -> Result<Value, String> {
    for candidate in candidates_vec(&options)? {
        if !candidate.contains('\0') && Path::new(&candidate).exists() {
            return Ok(Value::String(candidate));
        }
    }
    Ok(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_validates_node_versions() {
        assert_eq!(
            parse_node_version(json!("v22.13.0")).unwrap(),
            json!({ "major": 22, "minor": 13, "patch": 0 })
        );
        assert_eq!(parse_node_version(json!("bad")).unwrap(), Value::Null);
        assert_eq!(
            is_supported_node_version(json!("22.13.0")).unwrap(),
            json!(true)
        );
        assert_eq!(
            is_supported_node_version(json!("22.12.9")).unwrap(),
            json!(false)
        );
        assert_eq!(
            is_supported_node_version(json!("v24.0.0")).unwrap(),
            json!(true)
        );
    }

    #[test]
    fn computes_platform_candidates() {
        let win = bundled_agy_node_candidates(json!({
            "platform": "win32",
            "home": "C:\\Users\\demo",
            "env": { "APPDATA": "C:\\Users\\demo\\AppData\\Roaming" }
        }))
        .unwrap();
        assert_eq!(
            win,
            json!([
                "C:\\Users\\demo\\AppData\\Roaming\\Antigravity\\bin\\agy-node.exe",
                "C:\\Users\\demo\\AppData\\Roaming\\Antigravity\\bin\\agy-node.cmd"
            ])
        );
        let mac = bundled_agy_node_candidates(json!({
            "platform": "darwin",
            "home": "/Users/demo",
            "env": {}
        }))
        .unwrap();
        assert_eq!(
            mac,
            json!(["/Users/demo/Library/Application Support/Antigravity/bin/agy-node"])
        );
    }
}
