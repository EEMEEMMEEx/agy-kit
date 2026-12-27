//! The Rust port of `packages/patcher/src/modelStore.ts`.

#![forbid(unsafe_code)]

use crate::js::{self, is_undefined};
use serde_json::{Map, Value};

const MASK_PLACEHOLDER: &str = "********";
const MAX_IMPORT_CHARS: usize = 4 * 1024 * 1024;
const MAX_MODELS: usize = 5000;
const REDACTED_U16: &[u16] = &[
    b'_' as u16,
    b'_' as u16,
    b'R' as u16,
    b'E' as u16,
    b'D' as u16,
    b'A' as u16,
    b'C' as u16,
    b'T' as u16,
    b'E' as u16,
    b'D' as u16,
    b'_' as u16,
    b'_' as u16,
];
const REDACTED_LO_U16: &[u16] = &[
    b'[' as u16,
    b'r' as u16,
    b'e' as u16,
    b'd' as u16,
    b'a' as u16,
    b'c' as u16,
    b't' as u16,
    b'e' as u16,
    b'd' as u16,
    b']' as u16,
];
const MASK_U16: &[u16] = &[b'*' as u16; 8];
const STARS3_U16: &[u16] = &[b'*' as u16; 3];
const DOTS3_U16: &[u16] = &[b'.' as u16; 3];
const MODELS_PREFIX_U16: &[u16] = &[
    b'm' as u16,
    b'o' as u16,
    b'd' as u16,
    b'e' as u16,
    b'l' as u16,
    b's' as u16,
    b'/' as u16,
];
const NONE_U16: &[u16] = &[b'n' as u16, b'o' as u16, b'n' as u16, b'e' as u16];

fn is_primitive_marker(v: &Value) -> bool {
    v.as_object().is_some_and(|o| {
        o.len() == 1
            && ["$undefined", "$utf16", "$num", "$bigint"]
                .iter()
                .any(|k| o.contains_key(*k))
    })
}

fn is_any_marker(v: &Value) -> bool {
    v.as_object().is_some_and(|o| {
        o.len() == 1
            && [
                "$undefined",
                "$utf16",
                "$num",
                "$bigint",
                "$date",
                "$regexp",
                "$bytes",
                "$buffer",
                "$map",
                "$set",
                "$object",
            ]
            .iter()
            .any(|k| o.contains_key(*k))
    })
}

fn is_plain_object(v: &Value) -> bool {
    v.is_object() && !is_any_marker(v)
}

fn is_js_object(v: &Value) -> bool {
    v.is_array() || (v.is_object() && !is_primitive_marker(v))
}

fn is_js_string(v: &Value) -> bool {
    js::string_units(v).is_some()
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

fn is_js_ws(u: u16) -> bool {
    matches!(
        u,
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

fn trim_units(mut s: &[u16]) -> &[u16] {
    while let Some(&first) = s.first() {
        if is_js_ws(first) {
            s = &s[1..];
        } else {
            break;
        }
    }
    while let Some(&last) = s.last() {
        if is_js_ws(last) {
            s = &s[..s.len() - 1];
        } else {
            break;
        }
    }
    s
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
            if let Some(u) = js::string_units(v) {
                return String::from_utf16_lossy(&u);
            }
            if let Some(s) = o.get("$bigint").and_then(Value::as_str) {
                return s.to_string();
            }
            "[object Object]".into()
        }
    }
}

fn js_to_string_units(v: &Value) -> Vec<u16> {
    js::string_units(v).unwrap_or_else(|| js_string(v).encode_utf16().collect())
}

fn get_prop<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    if is_plain_object(v) {
        v.as_object()?.get(key).filter(|x| !is_undefined(x))
    } else {
        None
    }
}

fn spread_into(dst: &mut Map<String, Value>, src: &Value) {
    if is_plain_object(src) {
        if let Some(o) = src.as_object() {
            for (k, v) in o {
                dst.insert(k.clone(), v.clone());
            }
        }
    } else if let Some(a) = src.as_array() {
        for (i, v) in a.iter().enumerate() {
            dst.insert(i.to_string(), v.clone());
        }
    }
}

fn spread_new(src: &Value) -> Map<String, Value> {
    let mut m = Map::new();
    spread_into(&mut m, src);
    m
}

fn expect_object(value: &Value) -> Result<Map<String, Value>, String> {
    if !is_js_object(value) || value.is_array() {
        return Err("Error: Expected an object".into());
    }
    Ok(spread_new(value))
}

fn decode_base64_lenient(units: &[u16]) -> Vec<u8> {
    let mut sextets = Vec::with_capacity(units.len());
    for &u in units {
        if u == b'=' as u16 {
            break;
        }
        let val = match u {
            0x41..=0x5A => (u - 0x41) as u8,
            0x61..=0x7A => (u - 0x61 + 26) as u8,
            0x30..=0x39 => (u - 0x30 + 52) as u8,
            0x2B | 0x2D => 62,
            0x2F | 0x5F => 63,
            _ => continue,
        };
        sextets.push(val);
    }
    let mut out = Vec::with_capacity((sextets.len() * 3) / 4);
    let mut chunks = sextets.chunks_exact(4);
    for c in &mut chunks {
        out.push((c[0] << 2) | (c[1] >> 4));
        out.push((c[1] << 4) | (c[2] >> 2));
        out.push((c[2] << 6) | c[3]);
    }
    let rem = chunks.remainder();
    if rem.len() >= 2 {
        out.push((rem[0] << 2) | (rem[1] >> 4));
    }
    if rem.len() == 3 {
        out.push((rem[1] << 4) | (rem[2] >> 2));
    }
    out
}

fn parse_json_payload(units: &[u16]) -> Result<Value, String> {
    let trimmed = trim_units(units);
    if trimmed.len() > MAX_IMPORT_CHARS {
        return Err("Error: Model import exceeds 4 MB".into());
    }
    if let Ok(s) = String::from_utf16(trimmed)
        && let Ok(parsed) = serde_json::from_str::<Value>(&s)
    {
        return Ok(parsed);
    }
    let decoded_bytes = decode_base64_lenient(trimmed);
    let decoded = String::from_utf8_lossy(&decoded_bytes);
    serde_json::from_str::<Value>(&decoded).map_err(|e| format!("SyntaxError: {e}"))
}

fn first_truthy<'a>(obj: &'a Map<String, Value>, keys: &[&str]) -> Option<&'a Value> {
    keys.iter()
        .find_map(|k| obj.get(*k).filter(|v| js_truthy(v)))
}

fn is_masked_units(trimmed: &[u16]) -> bool {
    !trimmed.is_empty()
        && (trimmed == REDACTED_U16
            || trimmed == REDACTED_LO_U16
            || trimmed == MASK_U16
            || trimmed.starts_with(STARS3_U16)
            || trimmed.windows(3).any(|w| w == DOTS3_U16))
}

fn mask_accounts(arr: &[Value], mask_value: &Value) -> Value {
    Value::Array(
        arr.iter()
            .map(|account| {
                if !is_js_object(account) {
                    return account.clone();
                }
                let mut masked = spread_new(account);
                for field in ["accessToken", "refreshToken", "clientSecret"] {
                    if masked.get(field).is_some_and(js_truthy) {
                        masked.insert(field.into(), mask_value.clone());
                    }
                }
                Value::Object(masked)
            })
            .collect(),
    )
}

/// Port of `normalizeModelConfig` (`packages/patcher/src/modelStore.ts:75`).
pub fn normalize_model_config(payload: Value) -> Result<Vec<Value>, String> {
    let value = if let Some(units) = js::string_units(&payload) {
        parse_json_payload(&units)?
    } else {
        payload
    };

    let entries: Vec<Value> = if let Value::Array(arr) = value {
        arr
    } else {
        let root = expect_object(&value)?;
        if let Some(Value::Array(models)) = root.get("models") {
            models.clone()
        } else if let Some(Value::Array(providers)) = root.get("providers") {
            let mut flattened = Vec::new();
            for entry in providers {
                let provider = expect_object(entry)?;
                let Some(Value::Array(prov_models)) = provider.get("models") else {
                    return Err("Error: Provider models must be an array".into());
                };
                let mut defaults = provider.clone();
                defaults.shift_remove("models");
                defaults.shift_remove("id");
                defaults.shift_remove("name");
                let prov_enabled = provider.get("enabled") != Some(&Value::Bool(false));
                let prov_id_units = first_truthy(&provider, &["id", "provider"])
                    .map(js_to_string_units)
                    .unwrap_or_else(|| "custom".encode_utf16().collect());
                let prov_name = provider.get("provider").filter(|v| js_truthy(v));

                for item in prov_models {
                    let model = if is_js_string(item) {
                        let mut m = Map::new();
                        m.insert("id".into(), item.clone());
                        m
                    } else {
                        expect_object(item)?
                    };
                    let external_units = first_truthy(&model, &["externalModelName", "id", "name"])
                        .map(js_to_string_units)
                        .unwrap_or_default();
                    let external_val = js::utf16_string(&external_units);

                    let name_val = if let Some(n) = model.get("name").filter(|v| js_truthy(v)) {
                        n.clone()
                    } else {
                        let mut u = Vec::with_capacity(
                            MODELS_PREFIX_U16.len()
                                + prov_id_units.len()
                                + 1
                                + external_units.len(),
                        );
                        u.extend_from_slice(MODELS_PREFIX_U16);
                        u.extend_from_slice(&prov_id_units);
                        u.push(b'-' as u16);
                        u.extend_from_slice(&external_units);
                        js::utf16_string(&u)
                    };

                    let provider_val = model
                        .get("provider")
                        .filter(|v| js_truthy(v))
                        .or(prov_name)
                        .cloned()
                        .unwrap_or_else(|| Value::String("custom".into()));

                    let enabled = prov_enabled && model.get("enabled") != Some(&Value::Bool(false));

                    let mut merged = defaults.clone();
                    for (k, v) in &model {
                        merged.insert(k.clone(), v.clone());
                    }
                    merged.insert("name".into(), name_val);
                    merged.insert("provider".into(), provider_val);
                    merged.insert("externalModelName".into(), external_val);
                    merged.insert("enabled".into(), Value::Bool(enabled));
                    flattened.push(Value::Object(merged));
                }
            }
            flattened
        } else {
            return Err("Error: Configuration must contain a models or providers array".into());
        }
    };

    if entries.len() > MAX_MODELS {
        return Err("Error: Too many models (maximum 5000)".into());
    }

    let mut out = Vec::with_capacity(entries.len());
    for entry in &entries {
        let mut model = expect_object(entry)?;
        if let Some(extra) = model.get("extraHeaders").filter(|v| js_truthy(v)).cloned()
            && !model.get("customHeaders").is_some_and(js_truthy)
        {
            model.insert("customHeaders".into(), extra);
        }
        if let Some(use_raw) = model
            .get("useRawBaseUrl")
            .filter(|v| !is_undefined(v))
            .cloned()
            && model.get("rawUrl").is_none_or(is_undefined)
        {
            model.insert("rawUrl".into(), use_raw);
        }
        if let Some(supports_img) = model
            .get("supportsImages")
            .filter(|v| !is_undefined(v))
            .cloned()
            && model.get("supportsVision").is_none_or(is_undefined)
        {
            model.insert("supportsVision".into(), supports_img);
        }
        if let Some(fb) = model
            .get("fallbackModel")
            .filter(|v| is_js_string(v))
            .cloned()
            && !model.get("fallbackModels").is_some_and(js_truthy)
        {
            model.insert("fallbackModels".into(), Value::Array(vec![fb]));
        }
        model.shift_remove("extraHeaders");
        model.shift_remove("useRawBaseUrl");
        model.shift_remove("supportsImages");
        if !model.get("externalModelName").is_some_and(js_truthy) {
            let ext = model
                .get("name")
                .and_then(js::string_units)
                .map(|u| {
                    let stripped = u.strip_prefix(MODELS_PREFIX_U16).unwrap_or(&u);
                    js::utf16_string(stripped)
                })
                .unwrap_or_else(|| Value::String(String::new()));
            model.insert("externalModelName".into(), ext);
        }
        out.push(Value::Object(model));
    }
    Ok(out)
}

fn is_node_enoent(e: &std::io::Error) -> bool {
    if e.kind() == std::io::ErrorKind::NotFound {
        return true;
    }
    #[cfg(windows)]
    {
        // libuv maps these Win32 error codes to ENOENT
        if matches!(
            e.raw_os_error(),
            Some(2 | 3 | 15 | 53 | 67 | 123 | 126 | 161)
        ) {
            return true;
        }
    }
    false
}

/// Port of `readModelConfig` (`packages/patcher/src/modelStore.ts:130`).
pub fn read_model_config(filename: String) -> Result<Vec<Value>, String> {
    if std::fs::metadata(&filename).is_ok_and(|m| m.is_dir()) {
        return Err("Error: EISDIR: illegal operation on a directory, read".into());
    }
    let bytes = match std::fs::read(&filename) {
        Ok(b) => b,
        Err(e) if is_node_enoent(&e) => return Ok(Vec::new()),
        Err(e) => return Err(format!("Error: {e}")),
    };
    let text = String::from_utf8_lossy(&bytes);
    let parsed: Value = serde_json::from_str(&text).map_err(|e| format!("SyntaxError: {e}"))?;
    normalize_model_config(parsed)
}

/// Port of `isMaskedSecret` (`packages/patcher/src/modelStore.ts:144`).
pub fn is_masked_secret(value: Value) -> Result<bool, String> {
    Ok(js::string_units(&value).is_some_and(|u| is_masked_units(trim_units(&u))))
}

/// Port of `redactModel` (`packages/patcher/src/modelStore.ts:156`).
pub fn redact_model(model: Value) -> Result<Value, String> {
    if !is_js_object(&model) {
        return Ok(model);
    }
    let mut result = spread_new(&model);
    let has_real_key = get_prop(&model, "apiKey")
        .and_then(js::string_units)
        .is_some_and(|u| !u.is_empty() && u != NONE_U16);
    let mask_value = Value::String(MASK_PLACEHOLDER.into());
    result.insert(
        "apiKey".into(),
        if has_real_key {
            mask_value.clone()
        } else {
            Value::String(String::new())
        },
    );
    if let Some(h) = get_prop(&model, "customHeaders").filter(|v| is_plain_object(v))
        && let Some(ho) = h.as_object()
    {
        let masked: Map<String, Value> =
            ho.keys().map(|k| (k.clone(), mask_value.clone())).collect();
        result.insert("customHeaders".into(), Value::Object(masked));
    }
    if let Some(Value::Array(arr)) = get_prop(&model, "googleAccounts") {
        result.insert("googleAccounts".into(), mask_accounts(arr, &mask_value));
    }
    if let Some(ext) = get_prop(&model, "extensions").filter(|v| is_js_object(v))
        && let Some(Value::Array(arr)) = get_prop(ext, "googleAccounts")
    {
        let mut ext_out = spread_new(ext);
        ext_out.insert("googleAccounts".into(), mask_accounts(arr, &mask_value));
        result.insert("extensions".into(), Value::Object(ext_out));
    }
    Ok(Value::Object(result))
}
