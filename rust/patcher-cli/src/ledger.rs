use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

pub const LEDGER_FILE: &str = "compatibility-ledger.json";
pub const LEDGER_SCHEMA: u32 = 1;
pub const MAX_LEDGER_ENTRIES: usize = 50;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Ledger {
    pub schema: u32,
    pub entries: Map<String, Value>,
}

impl Default for Ledger {
    fn default() -> Self {
        Self {
            schema: LEDGER_SCHEMA,
            entries: Map::new(),
        }
    }
}

pub fn ledger_path(state_root: &Path) -> PathBuf {
    state_root.join(LEDGER_FILE)
}

pub fn read_ledger(state_root: &Path) -> (Ledger, PathBuf, Option<String>) {
    let file = ledger_path(state_root);
    if !file.exists() {
        return (Ledger::default(), file, None);
    }
    let meta = match fs::symlink_metadata(&file) {
        Ok(m) => m,
        Err(e) => {
            return (
                Ledger::default(),
                file.clone(),
                Some(format!("Could not stat ledger {}: {e}", file.display())),
            );
        }
    };
    if meta.file_type().is_symlink() || !meta.is_file() {
        return (
            Ledger::default(),
            file.clone(),
            Some(format!(
                "Ignoring non-regular compatibility ledger at {}",
                file.display()
            )),
        );
    }
    let Ok(raw) = fs::read_to_string(&file) else {
        return (
            Ledger::default(),
            file.clone(),
            Some(format!(
                "Could not read compatibility ledger at {}",
                file.display()
            )),
        );
    };
    let clean = raw.strip_prefix('\u{feff}').unwrap_or(&raw);
    match serde_json::from_str::<Ledger>(clean) {
        Ok(ledger) if ledger.schema == LEDGER_SCHEMA => (ledger, file, None),
        _ => (
            Ledger::default(),
            file.clone(),
            Some(format!(
                "Unrecognized compatibility ledger schema at {}",
                file.display()
            )),
        ),
    }
}

pub fn lookup_verdict<'a>(
    ledger: &'a Ledger,
    version: &str,
    archive_hash: Option<&str>,
) -> Option<(&'a Value, bool)> {
    let entry = ledger.entries.get(version)?;
    let recorded_hash = entry.get("archiveSha256").and_then(|v| v.as_str());
    let stale = match (archive_hash, recorded_hash) {
        (Some(cur), Some(rec)) => !cur.eq_ignore_ascii_case(rec),
        _ => false,
    };
    Some((entry, stale))
}

pub fn record_verdict(state_root: &Path, version: &str, entry: Value) -> Result<PathBuf, String> {
    let (mut ledger, file, _) = read_ledger(state_root);
    ledger.entries.insert(version.to_string(), entry);
    if ledger.entries.len() > MAX_LEDGER_ENTRIES {
        let mut keys: Vec<(String, String)> = ledger
            .entries
            .iter()
            .map(|(k, v)| {
                let ts = v
                    .get("lastChecked")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string();
                (k.clone(), ts)
            })
            .collect();
        keys.sort_by(|a, b| b.1.cmp(&a.1));
        let mut kept = Map::new();
        for (k, _) in keys.into_iter().take(MAX_LEDGER_ENTRIES) {
            if let Some(v) = ledger.entries.remove(&k) {
                kept.insert(k, v);
            }
        }
        ledger.entries = kept;
    }
    fs::create_dir_all(state_root).map_err(|e| e.to_string())?;
    let tmp = state_root.join(format!(".{LEDGER_FILE}.{}.tmp", std::process::id()));
    let body = serde_json::to_string_pretty(&json!(ledger)).map_err(|e| e.to_string())? + "\n";
    fs::write(&tmp, body).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &file).map_err(|e| e.to_string())?;
    Ok(file)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_looks_up_and_flags_hash_drift_as_stale() {
        let dir = std::env::temp_dir().join(format!("agy-ledger-rs-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        record_verdict(
            &dir,
            "2.43.0",
            json!({
                "version": "2.43.0",
                "verdict": "verified-local",
                "archiveSha256": "abc123",
                "lastChecked": "2026-12-21T00:00:00Z"
            }),
        )
        .unwrap();
        let (ledger, _, warn) = read_ledger(&dir);
        assert!(warn.is_none());
        let (_, stale_same) = lookup_verdict(&ledger, "2.43.0", Some("abc123")).unwrap();
        assert!(!stale_same);
        let (_, stale_diff) = lookup_verdict(&ledger, "2.43.0", Some("def456")).unwrap();
        assert!(stale_diff);
        let _ = fs::remove_dir_all(&dir);
    }
}
