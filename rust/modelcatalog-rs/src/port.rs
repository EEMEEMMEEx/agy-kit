//! The Rust port of `packages/patcher/src/proxy/modelCatalog.ts`.
//!
//! `mergeOrchestratorModelRoles` stays in TypeScript to preserve exact upstream
//! object identity (`payload === upstream`) when unchanged.

#![forbid(unsafe_code)]

use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

const MARKERS: &[&str] = &[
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
];

fn js_undefined() -> Value {
    Value::Object(Map::from_iter([("$undefined".into(), Value::Bool(true))]))
}

fn is_js_undefined(v: &Value) -> bool {
    matches!(v, Value::Object(m) if m.len() == 1 && m.get("$undefined") == Some(&Value::Bool(true)))
}

fn is_js_nullish(v: &Value) -> bool {
    v.is_null() || is_js_undefined(v)
}

fn is_marker_map(m: &Map<String, Value>) -> bool {
    m.len() == 1
        && m.keys()
            .next()
            .is_some_and(|k| MARKERS.contains(&k.as_str()))
}

fn wrap_if_marker(v: Value) -> Value {
    match v {
        Value::Object(m) if is_marker_map(&m) => {
            Value::Object(Map::from_iter([("$object".into(), Value::Object(m))]))
        }
        other => other,
    }
}

fn as_plain_object(v: &Value) -> Option<&Map<String, Value>> {
    match v {
        Value::Object(m) => {
            if m.len() == 1
                && let Some(Value::Object(inner)) = m.get("$object")
            {
                return Some(inner);
            }
            (!is_marker_map(m)).then_some(m)
        }
        _ => None,
    }
}

fn is_js_object_non_array(v: &Value) -> bool {
    match v {
        Value::Object(m) => {
            !(m.len() == 1
                && m.keys().next().is_some_and(|k| {
                    matches!(k.as_str(), "$undefined" | "$utf16" | "$num" | "$bigint")
                }))
        }
        _ => false,
    }
}

fn js_get_prop<'a>(v: &'a Value, key: &str) -> Result<Option<&'a Value>, String> {
    if v.is_null() {
        return Err(format!(
            "TypeError: Cannot read properties of null (reading '{key}')"
        ));
    }
    if is_js_undefined(v) {
        return Err(format!(
            "TypeError: Cannot read properties of undefined (reading '{key}')"
        ));
    }
    Ok(as_plain_object(v).and_then(|map| map.get(key)))
}

fn is_js_truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) => true,
        Value::Object(m) if m.len() == 1 => {
            if m.get("$undefined") == Some(&Value::Bool(true)) {
                false
            } else if let Some(Value::String(num)) = m.get("$num") {
                num != "NaN" && num != "-0"
            } else if let Some(Value::String(bi)) = m.get("$bigint") {
                bi != "0"
            } else if let Some(Value::Array(units)) = m.get("$utf16") {
                !units.is_empty()
            } else {
                true
            }
        }
        Value::Object(_) => true,
    }
}

fn utf16_array_to_string(arr: &[Value]) -> String {
    let units: Vec<u16> = arr
        .iter()
        .filter_map(|u| u.as_u64().and_then(|x| u16::try_from(x).ok()))
        .collect();
    String::from_utf16_lossy(&units)
}

fn js_to_string(v: &Value) -> String {
    match v {
        Value::Null => "null".into(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                i.to_string()
            } else if let Some(u) = n.as_u64() {
                u.to_string()
            } else if let Some(f) = n.as_f64() {
                if f == 0.0 {
                    "0".into()
                } else if f.fract() == 0.0 && f.abs() < 1e21 {
                    format!("{f:.0}")
                } else {
                    f.to_string()
                }
            } else {
                n.to_string()
            }
        }
        Value::String(s) => s.clone(),
        Value::Array(arr) => arr
            .iter()
            .map(|item| {
                if is_js_nullish(item) {
                    String::new()
                } else {
                    js_to_string(item)
                }
            })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(m) if m.len() == 1 => {
            if m.get("$undefined") == Some(&Value::Bool(true)) {
                "undefined".into()
            } else if let Some(Value::String(num)) = m.get("$num") {
                if num == "-0" { "0".into() } else { num.clone() }
            } else if let Some(Value::String(bi)) = m.get("$bigint") {
                bi.clone()
            } else if let Some(Value::Array(units)) = m.get("$utf16") {
                utf16_array_to_string(units)
            } else {
                "[object Object]".into()
            }
        }
        Value::Object(_) => "[object Object]".into(),
    }
}

fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{FEFF}')
}

fn js_as_string(v: Option<&Value>, method: &str) -> Result<String, String> {
    match v {
        Some(Value::String(s)) => Ok(s.clone()),
        Some(Value::Object(m)) if m.len() == 1 && m.contains_key("$utf16") => Ok(m["$utf16"]
            .as_array()
            .map(|arr| utf16_array_to_string(arr))
            .unwrap_or_default()),
        Some(v) if !is_js_nullish(v) => Err(format!("TypeError: {method} is not a function")),
        _ => Err(format!(
            "TypeError: Cannot read properties of undefined (reading '{method}')"
        )),
    }
}

fn as_js_f64(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::Object(m) if m.len() == 1 => match m.get("$num").and_then(Value::as_str) {
            Some("NaN") => Some(f64::NAN),
            Some("Infinity") => Some(f64::INFINITY),
            Some("-Infinity") => Some(f64::NEG_INFINITY),
            Some("-0") => Some(-0.0),
            _ => None,
        },
        _ => None,
    }
}

fn js_same_value_zero(a: &Value, b: &Value) -> bool {
    if is_js_undefined(a) && is_js_undefined(b) {
        return true;
    }
    if let (Some(fa), Some(fb)) = (as_js_f64(a), as_js_f64(b)) {
        return (fa.is_nan() && fb.is_nan()) || fa == fb;
    }
    a == b
}

fn js_strict_equal(a: &Value, b: &Value) -> bool {
    if is_js_undefined(a) && is_js_undefined(b) {
        return true;
    }
    if let (Some(fa), Some(fb)) = (as_js_f64(a), as_js_f64(b)) {
        return fa == fb;
    }
    a == b
}

fn js_compare_name(a: Option<&Value>, b: Option<&Value>) -> Ordering {
    let a = a.filter(|v| !is_js_undefined(v));
    let b = b.filter(|v| !is_js_undefined(v));
    match (a, b) {
        (Some(Value::String(sa)), Some(Value::String(sb))) => {
            sa.encode_utf16().cmp(sb.encode_utf16())
        }
        (Some(va), Some(vb)) => {
            if let (Some(fa), Some(fb)) = (as_js_f64(va), as_js_f64(vb)) {
                return fa.partial_cmp(&fb).unwrap_or(Ordering::Equal);
            }
            if va.is_null() && vb.is_null() {
                return Ordering::Equal;
            }
            js_to_string(va)
                .encode_utf16()
                .cmp(js_to_string(vb).encode_utf16())
        }
        _ => Ordering::Equal,
    }
}

fn sha256_hex_12(input: &str) -> String {
    let digest = Sha256::digest(input.as_bytes());
    format!(
        "{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        digest[0], digest[1], digest[2], digest[3], digest[4], digest[5]
    )
}

fn slug_part(value: &str) -> String {
    let stripped = value.strip_prefix("models/").unwrap_or(value);
    let mut out = String::with_capacity(stripped.len());
    let mut in_sep = false;
    for ch in stripped.chars() {
        if ch.is_ascii_alphanumeric() {
            if in_sep && !out.is_empty() {
                out.push('-');
            }
            in_sep = false;
            out.push(ch.to_ascii_lowercase());
        } else {
            in_sep = true;
        }
    }
    out
}

fn legacy_model_slug_ref(model: &Value) -> Result<String, String> {
    let ext = js_get_prop(model, "externalModelName")?;
    let chosen = match ext {
        Some(v) if is_js_truthy(v) => Some(v),
        _ => js_get_prop(model, "name")?,
    };
    Ok(format!(
        "custom-{}",
        slug_part(&js_as_string(chosen, "replace")?)
    ))
}

fn local_model_slug_ref(model: &Value) -> Result<String, String> {
    let text = js_as_string(js_get_prop(model, "name")?, "replace")?;
    Ok(format!(
        "custom-{}-{}",
        slug_part(&text),
        sha256_hex_12(&text)
    ))
}

fn catalog_model_slug_ref(model: &Value, models: &[Value]) -> Result<String, String> {
    let legacy = legacy_model_slug_ref(model)?;
    let mut match_count = 0usize;
    for item in models {
        if legacy_model_slug_ref(item)? == legacy {
            match_count += 1;
        }
    }
    if match_count == 1 {
        let model_name = js_get_prop(model, "name")?;
        let mut shadowed = false;
        for item in models {
            let item_name = js_get_prop(item, "name")?;
            let same_name = match (item_name, model_name) {
                (Some(a), Some(b)) => js_strict_equal(a, b),
                (None, None) => true,
                (Some(a), None) => is_js_undefined(a),
                (None, Some(b)) => is_js_undefined(b),
            };
            if !same_name && local_model_slug_ref(item)? == legacy {
                shadowed = true;
                break;
            }
        }
        if !shadowed {
            return Ok(legacy);
        }
    }
    local_model_slug_ref(model)
}

fn fallback_model_display_name_ref(model: &Value) -> Result<String, String> {
    for key in ["displayName", "externalModelName"] {
        if let Some(Value::String(s)) = js_get_prop(model, key)? {
            let trimmed = js_trim(s);
            if !trimmed.is_empty() {
                return Ok(trimmed.to_string());
            }
        }
    }
    let raw = match js_get_prop(model, "name")? {
        Some(v) if is_js_truthy(v) => js_to_string(v),
        _ => String::new(),
    };
    let trimmed = js_trim(raw.strip_prefix("models/").unwrap_or(&raw));
    Ok(if trimmed.is_empty() {
        raw
    } else {
        trimmed.to_string()
    })
}

fn spread_object(v: &Value) -> Map<String, Value> {
    if let Some(obj) = as_plain_object(v) {
        return obj.clone();
    }
    let mut out = Map::new();
    match v {
        Value::Array(arr) => {
            for (i, item) in arr.iter().enumerate() {
                out.insert(i.to_string(), item.clone());
            }
        }
        Value::String(s) => {
            for (i, unit) in s.encode_utf16().enumerate() {
                if let Some(ch) = char::from_u32(u32::from(unit)) {
                    out.insert(i.to_string(), Value::String(ch.to_string()));
                }
            }
        }
        _ => {}
    }
    out
}

fn insert_map_entries(target: &mut Map<String, Value>, entries: &[Value]) -> Result<(), String> {
    for entry in entries {
        let slug = js_get_prop(entry, "slug")?
            .map(js_to_string)
            .unwrap_or_else(|| "undefined".into());
        let map_entry = js_get_prop(entry, "mapEntry")?
            .map(spread_object)
            .unwrap_or_default();
        target.insert(slug, wrap_if_marker(Value::Object(map_entry)));
    }
    Ok(())
}

/// Port of `legacyModelSlug` (`packages/patcher/src/proxy/modelCatalog.ts:14`).
pub fn legacy_model_slug(model: Value) -> Result<String, String> {
    legacy_model_slug_ref(&model)
}

/// Port of `localModelSlug` (`packages/patcher/src/proxy/modelCatalog.ts:18`).
pub fn local_model_slug(model: Value) -> Result<String, String> {
    local_model_slug_ref(&model)
}

/// Port of `catalogModelSlug` (`packages/patcher/src/proxy/modelCatalog.ts:21`).
pub fn catalog_model_slug(model: Value, models: Vec<Value>) -> Result<String, String> {
    catalog_model_slug_ref(&model, &models)
}

/// Port of `matchesModelSlug` (`packages/patcher/src/proxy/modelCatalog.ts:28`).
pub fn matches_model_slug(model: Value, value: String, models: Vec<Value>) -> Result<bool, String> {
    let id = value.strip_prefix("models/").unwrap_or(&value);
    Ok(id == local_model_slug_ref(&model)? || id == catalog_model_slug_ref(&model, &models)?)
}

/// Port of `fallbackModelDisplayName` (`packages/patcher/src/proxy/modelCatalog.ts:33`).
pub fn fallback_model_display_name(model: Value) -> Result<String, String> {
    fallback_model_display_name_ref(&model)
}

/// Port of `catalogDisplayNames` (`packages/patcher/src/proxy/modelCatalog.ts:46`).
pub fn catalog_display_names(models: Value, upstream: Option<Value>) -> Result<Value, String> {
    let models: Vec<Value> = match models {
        Value::Array(arr) => arr,
        Value::String(s) => s.chars().map(|c| Value::String(c.to_string())).collect(),
        Value::Object(m) if m.len() == 1 && m.get("$set").is_some_and(Value::is_array) => {
            m["$set"].as_array().cloned().unwrap_or_default()
        }
        Value::Object(m) if m.len() == 1 && m.get("$map").is_some_and(Value::is_array) => {
            m["$map"].as_array().cloned().unwrap_or_default()
        }
        _ => return Err("TypeError: models is not iterable".into()),
    };

    let mut used = HashSet::new();
    if let Some(ref up) = upstream
        && let Some(up_obj) = as_plain_object(up)
    {
        for key in ["models", "availableModels", "available_models"] {
            let entries: Vec<&Value> = match up_obj.get(key) {
                Some(col) if as_plain_object(col).is_some() => as_plain_object(col)
                    .map(|m| m.values().collect())
                    .unwrap_or_default(),
                Some(Value::Array(arr)) => arr.iter().collect(),
                _ => continue,
            };
            for entry in entries {
                if let Ok(Some(Value::String(dn))) = js_get_prop(entry, "displayName") {
                    used.insert(dn.clone());
                }
            }
        }
    }

    let mut counts: HashMap<String, usize> = HashMap::new();
    for model in &models {
        *counts
            .entry(fallback_model_display_name_ref(model)?)
            .or_insert(0) += 1;
    }

    let mut sorted: Vec<&Value> = models.iter().collect();
    let mut sort_err: Option<String> = None;
    sorted.sort_by(|a, b| {
        if sort_err.is_some() {
            return Ordering::Equal;
        }
        match (js_get_prop(a, "name"), js_get_prop(b, "name")) {
            (Ok(na), Ok(nb)) => js_compare_name(na, nb),
            (Err(e), _) | (_, Err(e)) => {
                sort_err = Some(e);
                Ordering::Equal
            }
        }
    });
    if let Some(e) = sort_err {
        return Err(e);
    }

    let mut label_entries: Vec<(Value, Value)> = Vec::with_capacity(sorted.len());
    for model in sorted {
        let base = fallback_model_display_name_ref(model)?;
        let mut label = base.clone();
        if counts.get(&base).copied().unwrap_or(0) > 1 || used.contains(&label) {
            let name_str = js_as_string(js_get_prop(model, "name")?, "replace")?;
            let short = name_str.strip_prefix("models/").unwrap_or(&name_str);
            label = format!("{base} ({short})");
            let mut suffix = 2usize;
            while used.contains(&label) {
                label = format!("{base} ({short} #{suffix})");
                suffix += 1;
            }
        }
        used.insert(label.clone());
        let key_val = js_get_prop(model, "name")?
            .cloned()
            .unwrap_or_else(js_undefined);
        let val = Value::String(label);
        if let Some(existing) = label_entries
            .iter_mut()
            .find(|(k, _)| js_same_value_zero(k, &key_val))
        {
            existing.1 = val;
        } else {
            label_entries.push((key_val, val));
        }
    }

    let pairs = label_entries
        .into_iter()
        .map(|(k, v)| Value::Array(vec![k, v]))
        .collect();
    Ok(Value::Object(Map::from_iter([(
        "$map".into(),
        Value::Array(pairs),
    )])))
}

/// Port of `mergeCloudCodeCatalog` (`packages/patcher/src/proxy/modelCatalog.ts:170`).
pub fn merge_cloud_code_catalog(upstream: Value, entries: Vec<Value>) -> Result<Value, String> {
    let mut result = as_plain_object(&upstream).cloned().unwrap_or_default();
    let mut merged = false;

    for key in ["models", "availableModels", "available_models"] {
        let Some(existing) = result.get(key).cloned() else {
            continue;
        };
        if let Value::Array(arr) = existing {
            let mut custom_names = Vec::with_capacity(entries.len());
            let mut combined = Vec::with_capacity(entries.len() + arr.len());
            for entry in &entries {
                let list_entry = js_get_prop(entry, "listEntry")?;
                let list_val = match list_entry {
                    Some(v) if !is_js_nullish(v) => v,
                    Some(v) if v.is_null() => {
                        return Err(
                            "TypeError: Cannot read properties of null (reading 'name')".into()
                        );
                    }
                    _ => {
                        return Err(
                            "TypeError: Cannot read properties of undefined (reading 'name')"
                                .into(),
                        );
                    }
                };
                custom_names.push(
                    js_get_prop(list_val, "name")?
                        .cloned()
                        .unwrap_or_else(js_undefined),
                );
                combined.push(wrap_if_marker(Value::Object(spread_object(list_val))));
            }
            for item in arr {
                let item_name = if is_js_nullish(&item) {
                    js_undefined()
                } else {
                    js_get_prop(&item, "name")?
                        .cloned()
                        .unwrap_or_else(js_undefined)
                };
                if !custom_names
                    .iter()
                    .any(|cn| js_same_value_zero(cn, &item_name))
                {
                    combined.push(item);
                }
            }
            result.insert(key.into(), Value::Array(combined));
            merged = true;
        } else if is_js_object_non_array(&existing) {
            let mut obj = spread_object(&existing);
            insert_map_entries(&mut obj, &entries)?;
            result.insert(key.into(), wrap_if_marker(Value::Object(obj)));
            merged = true;
        }
    }

    if !merged {
        let mut obj = Map::new();
        insert_map_entries(&mut obj, &entries)?;
        result.insert("models".into(), wrap_if_marker(Value::Object(obj)));
    }
    if entries.is_empty() {
        return Ok(wrap_if_marker(Value::Object(result)));
    }

    let mut ids = Vec::new();
    for entry in &entries {
        let slug = js_get_prop(entry, "slug")?
            .cloned()
            .unwrap_or_else(js_undefined);
        if !ids
            .iter()
            .any(|existing| js_same_value_zero(existing, &slug))
        {
            ids.push(slug);
        }
    }

    let sorts = match result.get("agentModelSorts") {
        Some(Value::Array(arr)) => arr.clone(),
        _ => Vec::new(),
    };
    let mut attached = false;
    let mut mapped_sorts = Vec::with_capacity(sorts.len() + 1);
    for sort in sorts {
        let Some(sort_obj) = as_plain_object(&sort) else {
            mapped_sorts.push(sort);
            continue;
        };
        let Some(Value::Array(groups)) = sort_obj.get("groups") else {
            mapped_sorts.push(sort);
            continue;
        };
        let mut new_groups = Vec::with_capacity(groups.len());
        for group in groups {
            let Some(group_obj) = as_plain_object(group) else {
                new_groups.push(group.clone());
                continue;
            };
            let Some(Value::Array(model_ids)) = group_obj.get("modelIds") else {
                new_groups.push(group.clone());
                continue;
            };
            attached = true;
            let mut merged_ids = Vec::with_capacity(model_ids.len() + ids.len());
            for id in model_ids.iter().chain(ids.iter()) {
                if !merged_ids
                    .iter()
                    .any(|existing| js_same_value_zero(existing, id))
                {
                    merged_ids.push(id.clone());
                }
            }
            let mut new_group = group_obj.clone();
            new_group.insert("modelIds".into(), Value::Array(merged_ids));
            new_groups.push(wrap_if_marker(Value::Object(new_group)));
        }
        let mut new_sort = sort_obj.clone();
        new_sort.insert("groups".into(), Value::Array(new_groups));
        mapped_sorts.push(wrap_if_marker(Value::Object(new_sort)));
    }

    if !attached {
        mapped_sorts.push(Value::Object(Map::from_iter([
            ("displayName".into(), Value::String("Custom models".into())),
            (
                "groups".into(),
                Value::Array(vec![Value::Object(Map::from_iter([(
                    "modelIds".into(),
                    Value::Array(ids),
                )]))]),
            ),
        ])));
    }

    result.insert("agentModelSorts".into(), Value::Array(mapped_sorts));
    Ok(wrap_if_marker(Value::Object(result)))
}
