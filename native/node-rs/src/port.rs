//! The Rust port of `packages/shared/src/node/`.
#![forbid(unsafe_code)]

use crate::js::{self, is_undefined};
use serde_json::{Map, Value, json};
use std::path::Path;

const APP_DATA_ENV: &str = "AGY_KIT_APP_DATA_DIR";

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

fn is_win(platform: &str) -> bool {
    platform == "win32"
}

fn path_join(platform: &str, parts: &[&str]) -> String {
    if is_win(platform) {
        win32_join(parts)
    } else {
        posix_join(parts)
    }
}

fn path_normalize(platform: &str, p: &str) -> String {
    if is_win(platform) {
        win32_normalize(p)
    } else {
        posix_normalize(p)
    }
}

fn path_is_absolute(platform: &str, p: &str) -> bool {
    if is_win(platform) {
        win32_is_abs(p)
    } else {
        p.starts_with('/')
    }
}

fn options_obj(opt: &Value, first_prop: &str) -> Result<Map<String, Value>, String> {
    match opt {
        Value::Null => Err(format!(
            "TypeError: Cannot read properties of null (reading '{first_prop}')"
        )),
        v if is_undefined(v) => Ok(Map::new()),
        Value::Object(o) => Ok(o.clone()),
        _ => Ok(Map::new()),
    }
}

fn prop<'a>(obj: &'a Map<String, Value>, key: &str) -> Option<&'a Value> {
    obj.get(key).filter(|v| !is_undefined(v))
}

fn option_platform(obj: &Map<String, Value>) -> String {
    match prop(obj, "platform") {
        Some(Value::String(s)) => s.clone(),
        _ => host_platform().into(),
    }
}

fn option_home(obj: &Map<String, Value>) -> String {
    match prop(obj, "home") {
        Some(Value::String(s)) => s.clone(),
        _ => host_homedir(),
    }
}

fn env_value(obj: &Map<String, Value>, key: &str) -> Result<Option<Value>, String> {
    let Some(env) = prop(obj, "env") else {
        return Ok(std::env::var(key).ok().map(Value::String));
    };
    if env.is_null() {
        return Err(format!(
            "TypeError: Cannot read properties of null (reading '{key}')"
        ));
    }
    Ok(env
        .as_object()
        .and_then(|o| o.get(key))
        .filter(|v| !is_undefined(v))
        .cloned())
}

fn resolve_abs_env(raw: Option<&Value>, fallback: String, platform: &str) -> String {
    if let Some(Value::String(s)) = raw {
        let trimmed = s.trim_matches(is_js_ws);
        if !trimmed.is_empty() && path_is_absolute(platform, trimmed) {
            return path_normalize(platform, trimmed);
        }
    }
    fallback
}

fn gemini_root(obj: &Map<String, Value>, platform: &str) -> String {
    path_join(platform, &[&option_home(obj), ".gemini"])
}

fn antigravity_data_dir(obj: &Map<String, Value>, platform: &str) -> Result<String, String> {
    let home = option_home(obj);
    if is_win(platform) {
        let appdata = env_value(obj, "APPDATA")?;
        let fallback = path_join(platform, &[&home, "AppData", "Roaming"]);
        let resolved = resolve_abs_env(appdata.as_ref(), fallback, platform);
        Ok(path_join(platform, &[&resolved, "Antigravity"]))
    } else if platform == "darwin" {
        Ok(path_join(
            platform,
            &[&home, "Library", "Application Support", "Antigravity"],
        ))
    } else {
        let xdg = env_value(obj, "XDG_CONFIG_HOME")?;
        let fallback = path_join(platform, &[&home, ".config"]);
        let resolved = resolve_abs_env(xdg.as_ref(), fallback, platform);
        Ok(path_join(platform, &[&resolved, "Antigravity"]))
    }
}

fn app_data_dir(obj: &Map<String, Value>, platform: &str) -> Result<String, String> {
    let gemini = gemini_root(obj, platform);
    let fallback = path_join(platform, &[&gemini, "antigravity"]);
    let raw = env_value(obj, APP_DATA_ENV)?;
    Ok(resolve_abs_env(raw.as_ref(), fallback, platform))
}

fn kit_paths_obj(obj: &Map<String, Value>) -> Result<Map<String, Value>, String> {
    let platform = option_platform(obj);
    let gemini = gemini_root(obj, &platform);
    let agy_data = app_data_dir(obj, &platform)?;
    let mut out = Map::new();
    out.insert("gemini".into(), Value::String(gemini.clone()));
    out.insert(
        "configFile".into(),
        Value::String(path_join(&platform, &[&gemini, "config", "config.json"])),
    );
    out.insert(
        "pluginDir".into(),
        Value::String(path_join(
            &platform,
            &[&gemini, "config", "plugins", "agy-kit"],
        )),
    );
    out.insert(
        "pluginDataDir".into(),
        Value::String(path_join(&platform, &[&agy_data, "plugin_data", "agy-kit"])),
    );
    out.insert(
        "sidecarDataDir".into(),
        Value::String(path_join(
            &platform,
            &[&agy_data, "sidecar_data", "agy-kit"],
        )),
    );
    out.insert(
        "patchLockFile".into(),
        Value::String(path_join(&platform, &[&agy_data, "agy-kit-patch.lock"])),
    );
    Ok(out)
}

fn legacy_paths_obj(obj: &Map<String, Value>) -> Result<Map<String, Value>, String> {
    let platform = option_platform(obj);
    let gemini = gemini_root(obj, &platform);
    let agy_data = app_data_dir(obj, &platform)?;
    let mut out = Map::new();
    out.insert(
        "pluginDir".into(),
        Value::String(path_join(
            &platform,
            &[&gemini, "config", "plugins", "agy-powertools"],
        )),
    );
    out.insert(
        "pluginDataDir".into(),
        Value::String(path_join(
            &platform,
            &[&agy_data, "plugin_data", "agy-powertools"],
        )),
    );
    out.insert(
        "sidecarDataDir".into(),
        Value::String(path_join(
            &platform,
            &[&agy_data, "sidecar_data", "agy-powertools"],
        )),
    );
    Ok(out)
}

fn config_file_path(opt: &Value) -> Result<String, String> {
    let obj = options_obj(opt, "platform")?;
    let paths = kit_paths_obj(&obj)?;
    let plugin_dir = paths
        .get("pluginDataDir")
        .and_then(Value::as_str)
        .unwrap_or(".");
    Ok(path_join(host_platform(), &[plugin_dir, "kit-config.json"]))
}

fn normalize_config(raw: Option<&Value>) -> Value {
    let mut out = Map::new();
    out.insert("schema".into(), json!(1));
    let providers = raw
        .and_then(Value::as_object)
        .and_then(|o| o.get("providers"))
        .filter(|v| v.is_array())
        .cloned()
        .unwrap_or_else(|| Value::Array(Vec::new()));
    out.insert("providers".into(), providers);
    let pricing = raw
        .and_then(Value::as_object)
        .and_then(|o| o.get("pricingOverrides"))
        .filter(|v| js_truthy(v) && (v.is_object() || v.is_array()))
        .cloned()
        .unwrap_or_else(|| Value::Object(Map::new()));
    out.insert("pricingOverrides".into(), pricing);
    Value::Object(out)
}

fn read_json_safe(path: &str) -> Option<Value> {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
}

fn atomic_write(path: &str, content: &str) -> Result<(), String> {
    let target = Path::new(path);
    let dir = target.parent().filter(|d| !d.as_os_str().is_empty());
    if let Some(d) = dir {
        std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
    }
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("kit-config.json");
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp_name = format!(".{file_name}.{}.{nanos}.tmp", std::process::id());
    let tmp_path = match dir {
        Some(d) => d.join(tmp_name),
        None => std::path::PathBuf::from(tmp_name),
    };
    if let Err(e) = std::fs::write(&tmp_path, content) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(e.to_string());
    }
    if let Err(e) = std::fs::rename(&tmp_path, target) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(e.to_string());
    }
    Ok(())
}

/// Port of `kitConfigPath` (`packages/shared/src/node/config-sync.mjs:24`).
pub fn kit_config_path(options: Value) -> Result<Value, String> {
    Ok(Value::String(config_file_path(&options)?))
}

/// Port of `readKitConfig` (`packages/shared/src/node/config-sync.mjs:28`).
pub fn read_kit_config(options: Value) -> Result<Value, String> {
    let path = config_file_path(&options)?;
    let raw = read_json_safe(&path);
    Ok(normalize_config(raw.as_ref()))
}

/// Port of `writeKitConfig` (`packages/shared/src/node/config-sync.mjs:38`).
pub fn write_kit_config(config: Value, options: Value) -> Result<Value, String> {
    let path = config_file_path(&options)?;
    let normalized = normalize_config(Some(&config));
    let content = format!(
        "{}\n",
        serde_json::to_string_pretty(&normalized).map_err(|e| e.to_string())?
    );
    atomic_write(&path, &content)?;
    let mut out = Map::new();
    out.insert("filePath".into(), Value::String(path));
    out.insert("config".into(), normalized);
    Ok(Value::Object(out))
}

/// Port of `resolveAbsoluteEnvPath` (`packages/shared/src/node/paths.mjs:12`).
pub fn resolve_absolute_env_path(
    raw_value: Value,
    fallback: Value,
    platform: Value,
) -> Result<Value, String> {
    let platform = match &platform {
        v if is_undefined(v) => host_platform().to_string(),
        Value::String(s) => s.clone(),
        _ => "posix".to_string(),
    };
    let trimmed = match &raw_value {
        Value::String(s) => s.trim_matches(is_js_ws),
        _ => "",
    };
    if !trimmed.is_empty() && path_is_absolute(&platform, trimmed) {
        return Ok(Value::String(path_normalize(&platform, trimmed)));
    }
    Ok(fallback)
}

/// Port of `devToolsPortFile` (`packages/shared/src/node/paths.mjs:36`).
pub fn dev_tools_port_file(options: Value) -> Result<Value, String> {
    let obj = options_obj(&options, "platform")?;
    let platform = option_platform(&obj);
    let dir = antigravity_data_dir(&obj, &platform)?;
    Ok(Value::String(path_join(
        &platform,
        &[&dir, "DevToolsActivePort"],
    )))
}

/// Port of `kitPaths` (`packages/shared/src/node/paths.mjs:50`).
pub fn kit_paths(options: Value) -> Result<Value, String> {
    let obj = options_obj(&options, "platform")?;
    Ok(Value::Object(kit_paths_obj(&obj)?))
}

/// Port of `legacyPowertoolsPaths` (`packages/shared/src/node/paths.mjs:65`).
pub fn legacy_powertools_paths(options: Value) -> Result<Value, String> {
    let obj = options_obj(&options, "platform")?;
    Ok(Value::Object(legacy_paths_obj(&obj)?))
}

/// Port of `normalizeNativePath` (`packages/shared/src/node/paths.mjs:111`).
pub fn normalize_native_path(p: Value) -> Result<Value, String> {
    match p {
        Value::String(s) => Ok(Value::String(path_normalize(host_platform(), &s))),
        Value::Null => Err("TypeError: The \"path\" argument must be of type string. Received null".into()),
        Value::Bool(b) => Err(format!(
            "TypeError: The \"path\" argument must be of type string. Received type boolean ({b})"
        )),
        Value::Number(n) => Err(format!(
            "TypeError: The \"path\" argument must be of type string. Received type number ({})",
            js_string(&Value::Number(n))
        )),
        Value::Array(_) => Err("TypeError: The \"path\" argument must be of type string. Received an instance of Array".into()),
        Value::Object(_) => Err("TypeError: The \"path\" argument must be of type string. Received an instance of Object".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_absolute_paths() {
        assert_eq!(
            resolve_absolute_env_path(json!("/a/b/../c"), json!("fallback"), json!("linux"))
                .unwrap(),
            json!("/a/c")
        );
        assert_eq!(
            resolve_absolute_env_path(json!("C:\\a\\..\\b"), json!("fallback"), json!("win32"))
                .unwrap(),
            json!("C:\\b")
        );
        assert_eq!(
            resolve_absolute_env_path(json!("rel"), json!("fallback"), json!("linux")).unwrap(),
            json!("fallback")
        );
    }

    #[test]
    fn builds_kit_paths() {
        let opts = json!({
            "platform": "linux",
            "home": "/home/demo",
            "env": { "AGY_KIT_APP_DATA_DIR": "/tmp/agydata" }
        });
        let obj = options_obj(&opts, "platform").unwrap();
        let paths = kit_paths_obj(&obj).unwrap();
        assert_eq!(
            paths["pluginDataDir"],
            json!("/tmp/agydata/plugin_data/agy-kit")
        );
        assert_eq!(
            paths["configFile"],
            json!("/home/demo/.gemini/config/config.json")
        );
    }

    #[test]
    fn builds_legacy_powertools_paths() {
        let opts = json!({
            "platform": "win32",
            "home": "C:\\Users\\demo",
            "env": {}
        });
        let obj = options_obj(&opts, "platform").unwrap();
        let legacy = legacy_paths_obj(&obj).unwrap();
        assert_eq!(
            legacy["pluginDir"],
            json!("C:\\Users\\demo\\.gemini\\config\\plugins\\agy-powertools")
        );
        assert_eq!(
            legacy["pluginDataDir"],
            json!("C:\\Users\\demo\\.gemini\\antigravity\\plugin_data\\agy-powertools")
        );
        assert_eq!(
            legacy["sidecarDataDir"],
            json!("C:\\Users\\demo\\.gemini\\antigravity\\sidecar_data\\agy-powertools")
        );
    }
}
