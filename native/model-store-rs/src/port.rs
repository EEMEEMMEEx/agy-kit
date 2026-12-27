//! The Rust port of `packages/shared/src/model-store.mjs`.
#![forbid(unsafe_code)]

mod pinned;

use crate::js::{self, is_undefined, undefined};
use serde_json::{Map, Value, json};
use url::Url;

const CUSTOM_MODEL_SCHEMA: i64 = 2;
const MASK_PLACEHOLDER: &str = "********";
const SHORT_MASK: &str = "****";
const UNSAFE_KEYS: [&str; 3] = ["__proto__", "constructor", "prototype"];
const PATCHER_KNOWN_KEYS: [&str; 14] = [
    "id",
    "name",
    "externalModelName",
    "displayName",
    "description",
    "provider",
    "apiFormat",
    "apiUrl",
    "apiKey",
    "enabled",
    "customHeaders",
    "nativeRoles",
    "googleAccounts",
    "updatedAt",
];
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

fn is_js_string(v: &Value) -> bool {
    js::string_units(v).is_some()
}

fn is_plain_object(v: &Value) -> bool {
    v.is_object() && !is_any_marker(v)
}

fn is_js_object(v: &Value) -> bool {
    v.is_array() || (v.is_object() && !is_primitive_marker(v))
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

fn js_or(a: Value, b: Value) -> Value {
    if js_truthy(&a) { a } else { b }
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

fn strip_models_prefix(u: &[u16]) -> &[u16] {
    u.strip_prefix(MODELS_PREFIX_U16).unwrap_or(u)
}

fn prefix_models(u: &[u16]) -> Value {
    let mut out = Vec::with_capacity(MODELS_PREFIX_U16.len() + u.len());
    out.extend_from_slice(MODELS_PREFIX_U16);
    out.extend_from_slice(u);
    js::utf16_string(&out)
}

fn get_prop<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    if is_plain_object(v) {
        v.as_object()?.get(key).filter(|x| !is_undefined(x))
    } else {
        None
    }
}

fn get_prop_or_undef(v: &Value, key: &str) -> Value {
    get_prop(v, key).cloned().unwrap_or_else(undefined)
}

fn check_not_nullish(v: &Value, prop_name: &str) -> Result<(), String> {
    if v.is_null() {
        Err(format!(
            "TypeError: Cannot read properties of null (reading '{prop_name}')"
        ))
    } else if is_undefined(v) {
        Err(format!(
            "TypeError: Cannot read properties of undefined (reading '{prop_name}')"
        ))
    } else {
        Ok(())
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

fn now_iso() -> String {
    let ms = pinned::now_ms() as i64;
    let secs = ms.div_euclid(1000);
    let millis = ms.rem_euclid(1000);
    let days = secs.div_euclid(86_400);
    let sod = secs.rem_euclid(86_400);
    let (h, m, s) = (sod / 3600, (sod % 3600) / 60, sod % 60);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let mo = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if mo <= 2 { y + 1 } else { y };
    format!("{y:04}-{mo:02}-{d:02}T{h:02}:{m:02}:{s:02}.{millis:03}Z")
}

fn is_safe_key(k: &str) -> bool {
    !k.is_empty() && !UNSAFE_KEYS.contains(&k)
}

fn has_unsafe_key(v: &Value) -> bool {
    v.as_object()
        .filter(|_| is_plain_object(v))
        .is_some_and(|o| o.keys().any(|k| UNSAFE_KEYS.contains(&k.as_str())))
}

fn validate_http_url(v: &Value) -> Result<String, &'static str> {
    let text = match v {
        Value::String(s) if !s.trim().is_empty() => s.trim(),
        _ => return Err("URL is required"),
    };
    let url = Url::parse(text).map_err(|_| "Invalid URL: Invalid URL")?; // recorded-literal: V8's URL parse error message
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err("URL must use http or https");
    }
    if !url.username().is_empty() || url.password().is_some_and(|p| !p.is_empty()) {
        return Err("URL must not embed credentials");
    }
    Ok(url.to_string())
}

fn is_masked_units(trimmed: &[u16]) -> bool {
    !trimmed.is_empty()
        && (trimmed == REDACTED_U16
            || trimmed == REDACTED_LO_U16
            || trimmed == MASK_U16
            || trimmed.starts_with(STARS3_U16)
            || trimmed.windows(3).any(|w| w == DOTS3_U16))
}

fn mask_api_key_inner(v: &Value) -> Value {
    let Some(units) = js::string_units(v) else {
        return Value::String(String::new());
    };
    let s = trim_units(&units);
    if s.is_empty() {
        return Value::String(String::new());
    }
    if is_masked_units(s) {
        return js::utf16_string(s);
    }
    if s.len() <= 8 {
        return Value::String(SHORT_MASK.into());
    }
    let mut out = Vec::with_capacity(11);
    out.extend_from_slice(&s[..4]);
    out.extend_from_slice(DOTS3_U16);
    out.extend_from_slice(&s[s.len() - 4..]);
    js::utf16_string(&out)
}

/// Port of `isMaskedSecret` (`packages/shared/src/model-store.mjs:25`).
pub fn is_masked_secret(value: Value) -> Result<Value, String> {
    Ok(Value::Bool(
        js::string_units(&value).is_some_and(|u| is_masked_units(trim_units(&u))),
    ))
}

/// Port of `maskApiKey` (`packages/shared/src/model-store.mjs:38`).
pub fn mask_api_key(api_key: Value) -> Result<Value, String> {
    Ok(mask_api_key_inner(&api_key))
}

fn or_prop(o: &Map<String, Value>, keys: &[&str], fallback: Value) -> Value {
    keys.iter()
        .find_map(|k| o.get(*k).filter(|v| !is_undefined(v) && js_truthy(v)))
        .cloned()
        .unwrap_or(fallback)
}

/// Port of `createCustomModelRecord` (`packages/shared/src/model-store.mjs:47`).
pub fn create_custom_model_record(input: Value) -> Result<Value, String> {
    let Some(o) = input.as_object().filter(|_| is_plain_object(&input)) else {
        return Err("Error: Invalid custom model record: Model record must be an object".into());
    };
    let mut errors = Vec::new();
    if has_unsafe_key(&input) {
        errors.push("Model record contains unsafe keys".to_string());
    }
    let id = js_string(&or_prop(o, &["id"], Value::String(String::new())))
        .trim()
        .to_string();
    let provider = js_string(&or_prop(o, &["provider"], Value::String(String::new())))
        .trim()
        .to_string();
    let model_id = js_string(&or_prop(
        o,
        &["modelId", "externalModelName"],
        Value::String(String::new()),
    ))
    .trim()
    .to_string();
    if !is_safe_key(&id) {
        errors.push("id is required".to_string());
    }
    if !is_safe_key(&provider) {
        errors.push("provider is required".to_string());
    }
    if model_id.is_empty() {
        errors.push("modelId is required".to_string());
    }
    let api_url_in = or_prop(o, &["apiUrl", "baseUrl"], Value::Null);
    let api_url = match validate_http_url(&api_url_in) {
        Ok(u) => u,
        Err(e) => {
            errors.push(format!("apiUrl: {e}"));
            String::new()
        }
    };
    let raw_headers = o.get("customHeaders").filter(|v| !is_undefined(v));
    if let Some(h) = raw_headers {
        if !is_plain_object(h) {
            errors.push("customHeaders must be an object".to_string());
        }
        if js_truthy(h) && has_unsafe_key(h) {
            errors.push("customHeaders contains unsafe keys".to_string());
        }
    }
    if !errors.is_empty() {
        return Err(format!(
            "Error: Invalid custom model record: {}",
            errors.join("; ")
        ));
    }
    let name = js_string(&or_prop(o, &["name"], Value::String(model_id.clone())));
    let api_format = js_string(&or_prop(o, &["apiFormat"], Value::String("openai".into())));
    let enabled = o.get("enabled") != Some(&Value::Bool(false));
    let mut custom_headers = Map::new();
    if let Some(h) = raw_headers.filter(|v| js_truthy(v)) {
        spread_into(&mut custom_headers, h);
    }
    let mut capabilities = Map::new();
    capabilities.insert("roles".into(), Value::Array(Vec::new()));
    if let Some(c) = o
        .get("capabilities")
        .filter(|v| !is_undefined(v) && is_js_object(v))
    {
        spread_into(&mut capabilities, c);
    }
    let mut extensions = Map::new();
    if let Some(e) = o
        .get("extensions")
        .filter(|v| !is_undefined(v) && is_js_object(v))
    {
        spread_into(&mut extensions, e);
    }
    let mut out = Map::new();
    out.insert("schema".into(), json!(CUSTOM_MODEL_SCHEMA));
    out.insert("id".into(), Value::String(id));
    out.insert("name".into(), Value::String(name.clone()));
    out.insert("provider".into(), Value::String(provider));
    out.insert("apiFormat".into(), Value::String(api_format));
    out.insert("apiUrl".into(), Value::String(api_url));
    out.insert("modelId".into(), Value::String(model_id));
    out.insert(
        "displayName".into(),
        or_prop(o, &["displayName"], Value::String(name)),
    );
    if let Some(desc) = o.get("description").filter(|v| is_js_string(v)) {
        out.insert("description".into(), desc.clone());
    }
    let api_key = o
        .get("apiKey")
        .filter(|v| is_js_string(v))
        .cloned()
        .unwrap_or_else(|| Value::String(String::new()));
    out.insert("apiKey".into(), api_key);
    out.insert("enabled".into(), Value::Bool(enabled));
    out.insert("customHeaders".into(), Value::Object(custom_headers));
    out.insert("capabilities".into(), Value::Object(capabilities));
    out.insert("extensions".into(), Value::Object(extensions));
    let updated_at = or_prop(o, &["updatedAt"], Value::String(now_iso()));
    out.insert("updatedAt".into(), updated_at);
    Ok(Value::Object(out))
}

fn mask_accounts(items: &[Value], mask_value: &Value) -> Value {
    Value::Array(
        items
            .iter()
            .map(|acc| {
                if !is_js_object(acc) {
                    return acc.clone();
                }
                let mut m = spread_new(acc);
                for field in ["accessToken", "refreshToken", "clientSecret"] {
                    if m.get(field).is_some_and(js_truthy) {
                        m.insert(field.into(), mask_value.clone());
                    }
                }
                Value::Object(m)
            })
            .collect(),
    )
}

/// Port of `redactModelRecord` (`packages/shared/src/model-store.mjs:70`).
pub fn redact_model_record(record: Value, arg1: Value) -> Result<Value, String> {
    if arg1.is_null() {
        return Err("TypeError: Cannot read properties of null (reading 'placeholder')".into());
    }
    let placeholder = get_prop(&arg1, "placeholder")
        .cloned()
        .unwrap_or_else(|| Value::String(String::new()));
    let redact_headers = get_prop(&arg1, "redactHeaders").is_none_or(js_truthy);
    let redact_google = get_prop(&arg1, "redactGoogleAccounts").is_none_or(js_truthy);
    if !is_js_object(&record) {
        return Ok(record);
    }
    let mut result = spread_new(&record);
    let api_key_prop = get_prop(&record, "apiKey");
    let has_real_key = api_key_prop.and_then(js::string_units).is_some_and(|u| {
        !u.is_empty() && u != [b'n' as u16, b'o' as u16, b'n' as u16, b'e' as u16]
    });
    let masked_key = if has_real_key {
        if js_truthy(&placeholder) {
            placeholder.clone()
        } else {
            mask_api_key_inner(api_key_prop.unwrap_or(&Value::Null))
        }
    } else {
        Value::String(String::new())
    };
    result.insert("apiKey".into(), masked_key);
    let mask_value = if js_truthy(&placeholder) {
        placeholder
    } else {
        Value::String(MASK_PLACEHOLDER.into())
    };
    if redact_headers
        && let Some(h) = get_prop(&record, "customHeaders").filter(|v| is_plain_object(v))
        && let Some(ho) = h.as_object()
    {
        let masked: Map<String, Value> =
            ho.keys().map(|k| (k.clone(), mask_value.clone())).collect();
        result.insert("customHeaders".into(), Value::Object(masked));
    }
    if redact_google {
        if let Some(Value::Array(arr)) = get_prop(&record, "googleAccounts") {
            result.insert("googleAccounts".into(), mask_accounts(arr, &mask_value));
        }
        if let Some(ext) = get_prop(&record, "extensions").filter(|v| is_js_object(v))
            && let Some(Value::Array(arr)) = get_prop(ext, "googleAccounts")
        {
            let mut ext_out = spread_new(ext);
            ext_out.insert("googleAccounts".into(), mask_accounts(arr, &mask_value));
            result.insert("extensions".into(), Value::Object(ext_out));
        }
    }
    Ok(Value::Object(result))
}

/// Port of `toPatcherModelEntry` (`packages/shared/src/model-store.mjs:108`).
pub fn to_patcher_model_entry(record: Value) -> Result<Value, String> {
    check_not_nullish(&record, "modelId")?;
    let raw_id = get_prop(&record, "modelId")
        .filter(|v| js_truthy(v))
        .or_else(|| get_prop(&record, "externalModelName").filter(|v| js_truthy(v)))
        .or_else(|| get_prop(&record, "name").filter(|v| js_truthy(v)));
    let raw_id_u = raw_id.map(js_to_string_units).unwrap_or_default();
    let model_id_u = strip_models_prefix(&raw_id_u);
    let model_id_val = js::utf16_string(model_id_u);
    let ext = get_prop(&record, "extensions");
    let patcher_name = if let Some(pn) = ext
        .and_then(|e| get_prop(e, "patcherName"))
        .filter(|v| is_js_string(v) && js_truthy(v))
    {
        pn.clone()
    } else {
        let name_prop = get_prop(&record, "name");
        let name_u = name_prop
            .filter(|v| js_truthy(v))
            .map(js_to_string_units)
            .unwrap_or_default();
        if name_u.starts_with(MODELS_PREFIX_U16) {
            name_prop.cloned().unwrap_or_else(undefined)
        } else {
            prefix_models(model_id_u)
        }
    };
    let mut entry = Map::new();
    if let Some(pf) = ext
        .and_then(|e| get_prop(e, "patcherFields"))
        .filter(|v| is_js_object(v))
    {
        spread_into(&mut entry, pf);
    }
    entry.insert("name".into(), patcher_name);
    entry.insert("externalModelName".into(), model_id_val);
    entry.insert("provider".into(), get_prop_or_undef(&record, "provider"));
    entry.insert(
        "apiFormat".into(),
        js_or(
            get_prop_or_undef(&record, "apiFormat"),
            Value::String("openai".into()),
        ),
    );
    entry.insert("apiUrl".into(), get_prop_or_undef(&record, "apiUrl"));
    entry.insert(
        "apiKey".into(),
        js_or(
            get_prop_or_undef(&record, "apiKey"),
            Value::String(String::new()),
        ),
    );
    entry.insert(
        "enabled".into(),
        Value::Bool(get_prop(&record, "enabled") != Some(&Value::Bool(false))),
    );
    entry.insert(
        "customHeaders".into(),
        js_or(get_prop_or_undef(&record, "customHeaders"), json!({})),
    );
    let roles = get_prop(&record, "capabilities")
        .and_then(|c| get_prop(c, "roles"))
        .filter(|v| js_truthy(v))
        .cloned()
        .unwrap_or_else(|| json!([]));
    entry.insert("nativeRoles".into(), roles);
    let g_acc = ext
        .and_then(|e| get_prop(e, "googleAccounts"))
        .filter(|v| js_truthy(v))
        .cloned()
        .unwrap_or_else(|| json!([]));
    entry.insert("googleAccounts".into(), g_acc);
    let updated_at = get_prop(&record, "updatedAt")
        .filter(|v| js_truthy(v))
        .cloned()
        .unwrap_or_else(|| Value::String(now_iso()));
    entry.insert("updatedAt".into(), updated_at);
    if let Some(dn) = get_prop(&record, "displayName").filter(|v| js_truthy(v)) {
        entry.insert("displayName".into(), dn.clone());
    }
    if let Some(desc) = get_prop(&record, "description").filter(|v| is_js_string(v)) {
        entry.insert("description".into(), desc.clone());
    }
    Ok(Value::Object(entry))
}

/// Port of `fromPatcherModelEntry` (`packages/shared/src/model-store.mjs:139`).
pub fn from_patcher_model_entry(entry: Value) -> Result<Value, String> {
    if !is_js_object(&entry) {
        return Ok(Value::Null);
    }
    let raw_id = get_prop(&entry, "externalModelName")
        .filter(|v| js_truthy(v))
        .or_else(|| get_prop(&entry, "name").filter(|v| js_truthy(v)));
    let raw_id_u = raw_id.map(js_to_string_units).unwrap_or_default();
    let model_id_u = strip_models_prefix(&raw_id_u);
    let model_id_val = js::utf16_string(model_id_u);
    let mut patcher_fields = Map::new();
    for (k, v) in spread_new(&entry) {
        if !PATCHER_KNOWN_KEYS.contains(&k.as_str()) {
            patcher_fields.insert(k, v);
        }
    }
    let patcher_name = get_prop(&entry, "name")
        .filter(|v| is_js_string(v) && js_truthy(v))
        .cloned()
        .unwrap_or_else(|| prefix_models(model_id_u));
    let provider = js_or(
        get_prop_or_undef(&entry, "provider"),
        Value::String("custom".into()),
    );
    let id = match get_prop(&entry, "id").filter(|v| js_truthy(v)) {
        Some(v) => v.clone(),
        None => {
            let mut u = js_to_string_units(&provider);
            u.extend_from_slice(&[b':' as u16, b':' as u16]);
            u.extend_from_slice(model_id_u);
            js::utf16_string(&u)
        }
    };
    let mut ext = Map::new();
    ext.insert("patcherName".into(), patcher_name);
    let g_acc = match get_prop(&entry, "googleAccounts") {
        Some(Value::Array(a)) => Value::Array(a.clone()),
        _ => Value::Array(Vec::new()),
    };
    ext.insert("googleAccounts".into(), g_acc);
    if !patcher_fields.is_empty() {
        ext.insert("patcherFields".into(), Value::Object(patcher_fields));
    }
    let roles = match get_prop(&entry, "nativeRoles") {
        Some(Value::Array(a)) => Value::Array(a.clone()),
        _ => Value::Array(Vec::new()),
    };
    let mut input = Map::new();
    input.insert("id".into(), id);
    input.insert("name".into(), model_id_val.clone());
    input.insert(
        "displayName".into(),
        js_or(
            get_prop_or_undef(&entry, "displayName"),
            model_id_val.clone(),
        ),
    );
    if let Some(desc) = get_prop(&entry, "description").filter(|v| is_js_string(v)) {
        input.insert("description".into(), desc.clone());
    }
    input.insert("provider".into(), provider);
    input.insert(
        "apiFormat".into(),
        js_or(
            get_prop_or_undef(&entry, "apiFormat"),
            Value::String("openai".into()),
        ),
    );
    input.insert(
        "apiUrl".into(),
        js_or(
            get_prop_or_undef(&entry, "apiUrl"),
            Value::String(String::new()),
        ),
    );
    input.insert("modelId".into(), model_id_val);
    input.insert(
        "apiKey".into(),
        js_or(
            get_prop_or_undef(&entry, "apiKey"),
            Value::String(String::new()),
        ),
    );
    input.insert(
        "enabled".into(),
        Value::Bool(get_prop(&entry, "enabled") != Some(&Value::Bool(false))),
    );
    input.insert(
        "customHeaders".into(),
        js_or(get_prop_or_undef(&entry, "customHeaders"), json!({})),
    );
    input.insert("capabilities".into(), json!({ "roles": roles }));
    input.insert("extensions".into(), Value::Object(ext));
    input.insert("updatedAt".into(), get_prop_or_undef(&entry, "updatedAt"));
    create_custom_model_record(Value::Object(input))
}

/// Port of `toPluginModelRecord` (`packages/shared/src/model-store.mjs:171`).
pub fn to_plugin_model_record(record: Value) -> Result<Value, String> {
    check_not_nullish(&record, "id")?;
    let name = get_prop_or_undef(&record, "name");
    let display_name = js_or(get_prop_or_undef(&record, "displayName"), name.clone());
    let mut out = Map::new();
    out.insert("id".into(), get_prop_or_undef(&record, "id"));
    out.insert("name".into(), name);
    out.insert("provider".into(), get_prop_or_undef(&record, "provider"));
    out.insert(
        "protocol".into(),
        js_or(
            get_prop_or_undef(&record, "apiFormat"),
            Value::String("openai".into()),
        ),
    );
    out.insert("baseUrl".into(), get_prop_or_undef(&record, "apiUrl"));
    out.insert(
        "apiKey".into(),
        js_or(
            get_prop_or_undef(&record, "apiKey"),
            Value::String(String::new()),
        ),
    );
    out.insert(
        "models".into(),
        Value::Array(vec![get_prop_or_undef(&record, "modelId")]),
    );
    let mut meta = Map::new();
    meta.insert("displayName".into(), display_name);
    meta.insert(
        "capabilities".into(),
        js_or(get_prop_or_undef(&record, "capabilities"), json!({})),
    );
    out.insert("modelMeta".into(), Value::Object(meta));
    Ok(Value::Object(out))
}

/// Port of `toPluginPublicModel` (`packages/shared/src/model-store.mjs:184`).
pub fn to_plugin_public_model(record: Value) -> Result<Value, String> {
    check_not_nullish(&record, "id")?;
    let api_key = get_prop_or_undef(&record, "apiKey");
    let mut out = Map::new();
    out.insert("id".into(), get_prop_or_undef(&record, "id"));
    out.insert("name".into(), get_prop_or_undef(&record, "name"));
    out.insert("provider".into(), get_prop_or_undef(&record, "provider"));
    out.insert(
        "apiFormat".into(),
        js_or(
            get_prop_or_undef(&record, "apiFormat"),
            Value::String("openai".into()),
        ),
    );
    out.insert("apiUrl".into(), get_prop_or_undef(&record, "apiUrl"));
    out.insert("modelId".into(), get_prop_or_undef(&record, "modelId"));
    out.insert("hasApiKey".into(), Value::Bool(js_truthy(&api_key)));
    out.insert(
        "apiKeyPreview".into(),
        mask_api_key_inner(&js_or(api_key, Value::String(String::new()))),
    );
    out.insert(
        "enabled".into(),
        Value::Bool(get_prop(&record, "enabled") != Some(&Value::Bool(false))),
    );
    out.insert(
        "updatedAt".into(),
        js_or(get_prop_or_undef(&record, "updatedAt"), Value::Null),
    );
    Ok(Value::Object(out))
}

/// Port of `toGatewayProviderRoute` (`packages/shared/src/model-store.mjs:199`).
pub fn to_gateway_provider_route(record: Value, arg1: Value) -> Result<Value, String> {
    if arg1.is_null() {
        return Err("TypeError: Cannot read properties of null (reading 'includeApiKey')".into());
    }
    let include_api_key = get_prop(&arg1, "includeApiKey").is_some_and(js_truthy);
    check_not_nullish(&record, "provider")?;
    let provider = get_prop_or_undef(&record, "provider");
    let model_id = get_prop_or_undef(&record, "modelId");
    let mut route = Map::new();
    route.insert("provider".into(), provider.clone());
    route.insert("model".into(), model_id.clone());
    route.insert(
        "apiFormat".into(),
        js_or(
            get_prop_or_undef(&record, "apiFormat"),
            Value::String("openai".into()),
        ),
    );
    route.insert("baseUrl".into(), get_prop_or_undef(&record, "apiUrl"));
    if include_api_key && let Some(k) = get_prop(&record, "apiKey").filter(|v| js_truthy(v)) {
        route.insert("apiKey".into(), k.clone());
    }
    let key = format!("{}::{}", js_string(&provider), js_string(&model_id));
    let mut out = Map::new();
    out.insert(key, Value::Object(route));
    Ok(Value::Object(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_and_detects_secrets() {
        assert_eq!(
            mask_api_key(json!("sk-1234567890abcd")).unwrap(),
            json!("sk-1...abcd")
        );
        assert_eq!(mask_api_key(json!("short123")).unwrap(), json!("****"));
        assert_eq!(
            is_masked_secret(json!("__REDACTED__")).unwrap(),
            json!(true)
        );
        assert_eq!(is_masked_secret(json!("sk-real")).unwrap(), json!(false));
    }

    #[test]
    fn round_trips_patcher_entry() {
        let entry = json!({
            "name": "models/custom-gpt4o",
            "externalModelName": "gpt-4o",
            "displayName": "GPT-4o Custom",
            "description": "Primary",
            "provider": "openai",
            "apiFormat": "openai",
            "apiUrl": "https://api.openai.com/v1/chat/completions",
            "apiKey": "sk-test-1234567890",
            "enabled": true,
            "customHeaders": { "X-Org": "acme" },
            "nativeRoles": ["orchestrator"],
            "googleAccounts": [],
            "supportsVision": true,
            "updatedAt": "2026-12-09T00:00:00.000Z"
        });
        let rec = from_patcher_model_entry(entry).unwrap();
        assert_eq!(rec["modelId"], json!("gpt-4o"));
        let back = to_patcher_model_entry(rec.clone()).unwrap();
        assert_eq!(back["name"], json!("models/custom-gpt4o"));
        assert_eq!(back["supportsVision"], json!(true));
        let route = to_gateway_provider_route(rec, undefined()).unwrap();
        assert_eq!(route["openai::gpt-4o"]["model"], json!("gpt-4o"));
    }
}
