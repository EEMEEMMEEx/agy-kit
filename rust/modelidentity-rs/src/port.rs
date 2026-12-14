//! The Rust port of `packages/patcher/src/modelIdentity.ts`.
//!
//! Replace each `unimplemented!` with the port of the source function. Return `Err` where
//! the source throws or raises: the caller gets an error there too. After changing a
//! signature, run `rust-anything refresh` to regenerate the bindings. `rust-anything diff` checks
//! behavior against what the source recorded.

#![forbid(unsafe_code)]

const CAPACITY: f64 = 651.0;
const PREFIX: &str = "MODEL_PLACEHOLDER_M";

fn hash(value: &str) -> i64 {
    let mut result: i32 = 5381;
    for unit in value.encode_utf16() {
        result = (result << 5)
            .wrapping_add(result)
            .wrapping_add(i32::from(unit));
    }
    i64::from(result).abs()
}

fn text(model: &serde_json::Value, key: &str) -> Option<String> {
    model
        .get(key)
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

/// Port of `legacyPlaceholderId` (`packages/patcher/src/modelIdentity.ts:30`).
pub fn legacy_placeholder_id(model: serde_json::Value) -> Result<String, String> {
    if model.is_null() {
        return Err("TypeError: Cannot read properties of null (reading 'displayName')".into());
    }
    let key = text(&model, "displayName")
        .or_else(|| text(&model, "name"))
        .unwrap_or_else(|| "custom-model".into());
    Ok(format!("{PREFIX}{}", 400 + hash(&key.to_lowercase()) % 200))
}

/// Port of `placeholderIndex` (`packages/patcher/src/modelIdentity.ts:33`).
pub fn placeholder_index(value: serde_json::Value) -> Result<Option<f64>, String> {
    let index = if let Some(n) = value.as_f64() {
        n - 1000.0
    } else if let Some(rest) = value.as_str().and_then(|s| s.strip_prefix(PREFIX)) {
        if rest.is_empty() || !rest.bytes().all(|b| b.is_ascii_digit()) {
            return Ok(None);
        }
        rest.parse::<f64>().map_err(|e| e.to_string())?
    } else {
        return Ok(None);
    };
    Ok((index.fract() == 0.0 && (0.0..CAPACITY).contains(&index)).then_some(index))
}
