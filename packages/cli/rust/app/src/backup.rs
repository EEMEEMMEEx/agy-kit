use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use chrono::Utc;
use regex::Regex;
use serde_json::{Map, Value, json};

use crate::paths::KitPaths;

pub const BACKUP_FORMAT: &str = "agy-kit-backup";
pub const BACKUP_SCHEMA_VERSION: u32 = 1;
pub const REDACTED_PLACEHOLDER: &str = "<REDACTED>";

static SENSITIVE_KEY_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(?:api[_-]?key|token|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret|password|passwd|authorization|x-api-key|x-goog-api-key|private[_-]?key|bearer|cookie|session[_-]?token|gateway[_-]?token)$")
        .expect("valid sensitive key regex")
});

pub fn is_masked_secret(s: &str) -> bool {
    let trimmed = s.trim();
    trimmed == REDACTED_PLACEHOLDER
        || trimmed == "********"
        || trimmed == "***"
        || (trimmed.len() >= 4 && trimmed.chars().all(|c| c == '*'))
}

pub fn resolve_backup_targets(paths: &KitPaths) -> Vec<(&'static str, PathBuf)> {
    vec![
        (
            "kit-config.json",
            paths.plugin_data_dir.join("kit-config.json"),
        ),
        ("settings.json", paths.plugin_data_dir.join("settings.json")),
        (
            "ai-providers.json",
            paths.plugin_data_dir.join("ai-providers.json"),
        ),
        (
            "kit-custom-models.json",
            paths.plugin_data_dir.join("kit-custom-models.json"),
        ),
        ("pricing.json", paths.plugin_data_dir.join("pricing.json")),
        (
            "gateway/models.json",
            paths.gateway_data_dir.join("models.json"),
        ),
        (
            "gateway/pricing.json",
            paths.gateway_data_dir.join("pricing.json"),
        ),
    ]
}

pub fn redact_secrets(value: &Value, redacted_count: &mut usize) -> Value {
    match value {
        Value::Array(arr) => Value::Array(
            arr.iter()
                .map(|item| redact_secrets(item, redacted_count))
                .collect(),
        ),
        Value::Object(map) => {
            let mut out = Map::new();
            for (k, v) in map {
                if SENSITIVE_KEY_RE.is_match(k)
                    && let Some(s) = v.as_str()
                    && !s.trim().is_empty()
                    && !is_masked_secret(s)
                {
                    out.insert(k.clone(), json!(REDACTED_PLACEHOLDER));
                    *redacted_count += 1;
                } else {
                    out.insert(k.clone(), redact_secrets(v, redacted_count));
                }
            }
            Value::Object(out)
        }
        other => other.clone(),
    }
}

pub fn preserve_local_redacted_secrets(incoming: &Value, existing: &Value) -> Value {
    if let (Some(inc_s), Some(ext_s)) = (incoming.as_str(), existing.as_str())
        && is_masked_secret(inc_s)
        && !ext_s.trim().is_empty()
        && !is_masked_secret(ext_s)
    {
        return json!(ext_s);
    }
    if let (Some(inc_arr), Some(ext_arr)) = (incoming.as_array(), existing.as_array()) {
        return Value::Array(
            inc_arr
                .iter()
                .enumerate()
                .map(|(idx, item)| {
                    if let Some(id) = item.get("id").and_then(|v| v.as_str())
                        && let Some(found) = ext_arr
                            .iter()
                            .find(|e| e.get("id").and_then(|v| v.as_str()) == Some(id))
                    {
                        return preserve_local_redacted_secrets(item, found);
                    }
                    ext_arr
                        .get(idx)
                        .map(|e| preserve_local_redacted_secrets(item, e))
                        .unwrap_or_else(|| item.clone())
                })
                .collect(),
        );
    }
    if let (Some(inc_obj), Some(ext_obj)) = (incoming.as_object(), existing.as_object()) {
        let mut out = Map::new();
        for (k, v) in inc_obj {
            if let Some(ext_v) = ext_obj.get(k) {
                out.insert(k.clone(), preserve_local_redacted_secrets(v, ext_v));
            } else {
                out.insert(k.clone(), v.clone());
            }
        }
        return Value::Object(out);
    }
    incoming.clone()
}

pub fn export_backup(
    paths: &KitPaths,
    out_file: &Path,
    include_secrets: bool,
) -> Result<Value, String> {
    let mut files = Map::new();
    let mut redacted_count = 0usize;
    for (key, target) in resolve_backup_targets(paths) {
        if !target.is_file() {
            continue;
        }
        let Ok(raw) = fs::read_to_string(&target) else {
            continue;
        };
        let Ok(parsed) = serde_json::from_str::<Value>(&raw) else {
            continue;
        };
        let processed = if include_secrets {
            parsed
        } else {
            redact_secrets(&parsed, &mut redacted_count)
        };
        files.insert(key.to_string(), processed);
    }
    let payload = json!({
        "format": BACKUP_FORMAT,
        "schemaVersion": BACKUP_SCHEMA_VERSION,
        "kitVersion": env!("CARGO_PKG_VERSION"),
        "exportedAt": Utc::now().to_rfc3339(),
        "secretsIncluded": include_secrets,
        "redactedSecrets": redacted_count,
        "files": Value::Object(files),
    });
    if let Some(parent) = out_file.parent()
        && !parent.as_os_str().is_empty()
    {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(&payload).map_err(|e| e.to_string())?;
    let tmp = out_file.with_extension("json.tmp");
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, out_file).map_err(|e| e.to_string())?;
    Ok(json!({
        "ok": true,
        "output": out_file.to_string_lossy(),
        "fileCount": payload["files"].as_object().map(|m| m.len()).unwrap_or(0),
        "redactedSecrets": redacted_count,
    }))
}

pub fn import_backup(paths: &KitPaths, in_file: &Path, dry_run: bool) -> Result<Value, String> {
    let raw = fs::read_to_string(in_file).map_err(|e| format!("Failed to read backup: {e}"))?;
    let parsed: Value =
        serde_json::from_str(&raw).map_err(|e| format!("Invalid backup JSON: {e}"))?;
    if parsed.get("format").and_then(|v| v.as_str()) != Some(BACKUP_FORMAT) {
        return Err("Unrecognized backup format".into());
    }
    if parsed.get("encryption").is_some() {
        return Err("Encrypted backup requires Node fallback (AGY_USE_NODE_CLI=1)".into());
    }
    let Some(files) = parsed.get("files").and_then(|v| v.as_object()) else {
        return Err("Backup missing files object".into());
    };
    let targets = resolve_backup_targets(paths);
    let mut restored = Vec::new();
    for (key, target) in targets {
        let Some(incoming) = files.get(key) else {
            continue;
        };
        let merged = if target.is_file()
            && let Ok(ext_raw) = fs::read_to_string(&target)
            && let Ok(ext_val) = serde_json::from_str::<Value>(&ext_raw)
        {
            preserve_local_redacted_secrets(incoming, &ext_val)
        } else {
            incoming.clone()
        };
        if !dry_run {
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let text = serde_json::to_string_pretty(&merged).map_err(|e| e.to_string())?;
            let tmp = target.with_extension("json.tmp");
            fs::write(&tmp, text).map_err(|e| e.to_string())?;
            fs::rename(&tmp, &target).map_err(|e| e.to_string())?;
        }
        restored.push(key);
    }
    Ok(json!({
        "ok": true,
        "dryRun": dry_run,
        "restored": restored,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_and_preserves_secrets_across_round_trip() {
        let mut count = 0;
        let orig = json!({
            "providers": [{ "id": "openai", "apiKey": "sk-live-secret", "label": "OpenAI" }],
            "nested": { "token": "tok-123" }
        });
        let redacted = redact_secrets(&orig, &mut count);
        assert_eq!(count, 2);
        assert_eq!(redacted["providers"][0]["apiKey"], REDACTED_PLACEHOLDER);
        assert_eq!(redacted["nested"]["token"], REDACTED_PLACEHOLDER);

        let restored = preserve_local_redacted_secrets(&redacted, &orig);
        assert_eq!(restored["providers"][0]["apiKey"], "sk-live-secret");
        assert_eq!(restored["nested"]["token"], "tok-123");
    }
}
