use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use chrono::{Local, Utc};
use regex::Regex;
use scrypt::{Params as ScryptParams, scrypt};
use serde_json::{Map, Value, json};

use crate::paths::{KitPaths, read_kit_version, write_atomic_restricted};

pub const BACKUP_FORMAT: &str = "agy-kit-backup";
pub const BACKUP_SCHEMA_VERSION: u32 = 1;
pub const REDACTED_PLACEHOLDER: &str = "__REDACTED__";
pub const MASK_PLACEHOLDER: &str = "********";

const SCRYPT_N: u64 = 16384;
const SCRYPT_LOG_N: u8 = 14;
const SCRYPT_R: u32 = 8;
const SCRYPT_P: u32 = 1;
const SCRYPT_KEY_LEN: usize = 32;
const MAX_SCRYPT_N: u64 = 1 << 20;
const MAX_SCRYPT_R: u32 = 64;
const MAX_SCRYPT_P: u32 = 16;

static SENSITIVE_KEY_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(?:api[_-]?key|token|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret|password|passwd|authorization|x-api-key|x-goog-api-key|private[_-]?key|bearer|cookie|session[_-]?token|gateway[_-]?token)$")
        .expect("valid sensitive key regex")
});

/// Matches `packages/shared/src/model-store.mjs:isMaskedSecret` exactly.
pub fn is_masked_secret(s: &str) -> bool {
    let trimmed = s.trim();
    if trimmed.is_empty() {
        return false;
    }
    trimmed == REDACTED_PLACEHOLDER
        || trimmed == "[redacted]"
        || trimmed == MASK_PLACEHOLDER
        || trimmed.starts_with("***")
        || trimmed.contains("...")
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

/// Matches `packages/cli/src/backup.mjs:preserveLocalRedactedSecrets`.
/// Never falls through to positional index matching when an object has a string `id`.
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
                    if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
                        return ext_arr
                            .iter()
                            .find(|e| e.get("id").and_then(|v| v.as_str()) == Some(id))
                            .map(|found| preserve_local_redacted_secrets(item, found))
                            .unwrap_or_else(|| item.clone());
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

pub fn default_backup_file_name() -> String {
    let stamp = Local::now().format("%Y%m%d-%H%M%S");
    format!("agy-kit-backup-{stamp}.json")
}

fn encrypt_payload(plaintext_json: &str, passphrase: &str) -> Result<(Value, String), String> {
    let mut salt = [0u8; 16];
    let mut iv = [0u8; 12];
    getrandom::getrandom(&mut salt).map_err(|e| format!("RNG error (salt): {e}"))?;
    getrandom::getrandom(&mut iv).map_err(|e| format!("RNG error (iv): {e}"))?;

    let params = ScryptParams::new(SCRYPT_LOG_N, SCRYPT_R, SCRYPT_P, SCRYPT_KEY_LEN)
        .map_err(|e| format!("Invalid scrypt parameters: {e}"))?;
    let mut key_bytes = [0u8; SCRYPT_KEY_LEN];
    scrypt(passphrase.as_bytes(), &salt, &params, &mut key_bytes)
        .map_err(|e| format!("scrypt derivation failed: {e}"))?;

    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key_bytes));
    let combined = cipher
        .encrypt(Nonce::from_slice(&iv), plaintext_json.as_bytes())
        .map_err(|_| "AES-256-GCM encryption failed".to_string())?;
    if combined.len() < 16 {
        return Err("Unexpected AES-256-GCM output length".into());
    }
    let split = combined.len() - 16;
    let ciphertext = &combined[..split];
    let auth_tag = &combined[split..];

    let encryption = json!({
        "algorithm": "aes-256-gcm",
        "kdf": "scrypt",
        "kdfParams": {
            "N": SCRYPT_N,
            "r": SCRYPT_R,
            "p": SCRYPT_P,
            "keyLen": SCRYPT_KEY_LEN,
        },
        "salt": BASE64.encode(salt),
        "iv": BASE64.encode(iv),
        "authTag": BASE64.encode(auth_tag),
    });
    Ok((encryption, BASE64.encode(ciphertext)))
}

fn decrypt_payload(envelope: &Value, passphrase: &str) -> Result<Value, String> {
    let enc = envelope
        .get("encryption")
        .and_then(|v| v.as_object())
        .ok_or_else(|| "Unsupported backup encryption format".to_string())?;
    if enc.get("algorithm").and_then(|v| v.as_str()) != Some("aes-256-gcm")
        || enc.get("kdf").and_then(|v| v.as_str()) != Some("scrypt")
    {
        return Err("Unsupported backup encryption format".into());
    }

    let salt_raw = enc.get("salt").and_then(|v| v.as_str()).unwrap_or("");
    let iv_raw = enc.get("iv").and_then(|v| v.as_str()).unwrap_or("");
    let tag_raw = enc.get("authTag").and_then(|v| v.as_str()).unwrap_or("");
    let ct_raw = envelope
        .get("ciphertext")
        .and_then(|v| v.as_str())
        .unwrap_or("");

    let salt = BASE64
        .decode(salt_raw)
        .map_err(|_| "Failed to decrypt backup: invalid passphrase or corrupted archive".to_string())?;
    let iv = BASE64
        .decode(iv_raw)
        .map_err(|_| "Failed to decrypt backup: invalid passphrase or corrupted archive".to_string())?;
    let auth_tag = BASE64
        .decode(tag_raw)
        .map_err(|_| "Failed to decrypt backup: invalid passphrase or corrupted archive".to_string())?;
    let ciphertext = BASE64
        .decode(ct_raw)
        .map_err(|_| "Failed to decrypt backup: invalid passphrase or corrupted archive".to_string())?;

    if iv.len() != 12 || auth_tag.len() != 16 || salt.is_empty() {
        return Err("Failed to decrypt backup: invalid passphrase or corrupted archive".into());
    }

    let kdf_params = enc.get("kdfParams").and_then(|v| v.as_object());
    let n = kdf_params
        .and_then(|m| m.get("N"))
        .and_then(|v| v.as_u64())
        .unwrap_or(SCRYPT_N);
    let r = kdf_params
        .and_then(|m| m.get("r"))
        .and_then(|v| v.as_u64())
        .unwrap_or(SCRYPT_R as u64);
    let p = kdf_params
        .and_then(|m| m.get("p"))
        .and_then(|v| v.as_u64())
        .unwrap_or(SCRYPT_P as u64);
    let key_len = kdf_params
        .and_then(|m| m.get("keyLen"))
        .and_then(|v| v.as_u64())
        .unwrap_or(SCRYPT_KEY_LEN as u64);

    if n < 2 || !n.is_power_of_two() || n > MAX_SCRYPT_N {
        return Err("Unsupported backup scrypt N parameter".into());
    }
    if r == 0 || r > MAX_SCRYPT_R as u64 || p == 0 || p > MAX_SCRYPT_P as u64 {
        return Err("Unsupported backup scrypt r/p parameters".into());
    }
    if key_len != SCRYPT_KEY_LEN as u64 {
        return Err("Unsupported backup encryption key length".into());
    }
    let log_n = n.trailing_zeros() as u8;

    let params = ScryptParams::new(log_n, r as u32, p as u32, SCRYPT_KEY_LEN)
        .map_err(|_| "Unsupported backup scrypt parameters".to_string())?;
    let mut key_bytes = [0u8; SCRYPT_KEY_LEN];
    scrypt(passphrase.as_bytes(), &salt, &params, &mut key_bytes)
        .map_err(|_| "Failed to decrypt backup: invalid passphrase or corrupted archive".to_string())?;

    let mut combined = Vec::with_capacity(ciphertext.len() + auth_tag.len());
    combined.extend_from_slice(&ciphertext);
    combined.extend_from_slice(&auth_tag);

    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key_bytes));
    let plain_bytes = cipher
        .decrypt(Nonce::from_slice(&iv), combined.as_slice())
        .map_err(|_| "Failed to decrypt backup: invalid passphrase or corrupted archive".to_string())?;
    let plain_str = String::from_utf8(plain_bytes)
        .map_err(|_| "Failed to decrypt backup: invalid passphrase or corrupted archive".to_string())?;
    serde_json::from_str(&plain_str)
        .map_err(|_| "Failed to decrypt backup: invalid passphrase or corrupted archive".to_string())
}

#[derive(Debug, Clone, Default)]
pub struct ExportOptions {
    pub redact: bool,
    pub encrypt: bool,
    pub passphrase: String,
}

#[derive(Debug, Clone, Default)]
pub struct ImportOptions {
    pub passphrase: String,
    pub dry_run: bool,
    pub overwrite_redacted: bool,
    pub no_backup: bool,
}

pub fn export_backup(paths: &KitPaths, out_file: &Path, opts: &ExportOptions) -> Result<Value, String> {
    let resolved_passphrase = if !opts.passphrase.is_empty() {
        opts.passphrase.clone()
    } else {
        std::env::var("AGY_KIT_BACKUP_PASSPHRASE").unwrap_or_default()
    };
    if opts.encrypt && resolved_passphrase.is_empty() {
        return Err("Passphrase is required for --encrypt (pass --passphrase <pw> or set AGY_KIT_BACKUP_PASSPHRASE)".into());
    }

    let mut files = Map::new();
    let mut included = Vec::new();
    let mut missing = Vec::new();
    let mut redacted_count = 0usize;

    for (key, target) in resolve_backup_targets(paths) {
        if !target.is_file() {
            missing.push(key);
            continue;
        }
        let raw = fs::read_to_string(&target)
            .map_err(|e| format!("Failed reading {key} ({}): {e}", target.display()))?;
        let parsed: Value = serde_json::from_str(&raw)
            .map_err(|e| format!("Invalid JSON in {key} ({}): {e}", target.display()))?;
        let processed = if opts.redact {
            redact_secrets(&parsed, &mut redacted_count)
        } else {
            parsed
        };
        files.insert(key.to_string(), processed);
        included.push(key);
    }

    let mode = if opts.encrypt {
        "encrypted"
    } else if opts.redact {
        "redacted"
    } else {
        "plain"
    };

    let mut envelope = Map::new();
    envelope.insert("format".into(), json!(BACKUP_FORMAT));
    envelope.insert("schemaVersion".into(), json!(BACKUP_SCHEMA_VERSION));
    envelope.insert("kitVersion".into(), json!(read_kit_version(None)));
    envelope.insert("exportedAt".into(), json!(Utc::now().to_rfc3339()));
    envelope.insert("mode".into(), json!(mode));
    envelope.insert("redacted".into(), json!(opts.redact));
    envelope.insert("fileList".into(), json!(included));

    if opts.encrypt {
        let plain = serde_json::to_string(&Value::Object(files)).map_err(|e| e.to_string())?;
        let (encryption, ciphertext) = encrypt_payload(&plain, &resolved_passphrase)?;
        envelope.insert("encryption".into(), encryption);
        envelope.insert("ciphertext".into(), json!(ciphertext));
    } else {
        envelope.insert("files".into(), Value::Object(files));
    }

    let out_path = if out_file.is_absolute() {
        out_file.to_path_buf()
    } else {
        std::env::current_dir()
            .unwrap_or_else(|_| PathBuf::from("."))
            .join(out_file)
    };
    let text = format!("{}\n", serde_json::to_string_pretty(&Value::Object(envelope)).map_err(|e| e.to_string())?);
    write_atomic_restricted(&out_path, &text)?;

    Ok(json!({
        "ok": true,
        "outputFile": out_path.to_string_lossy(),
        "mode": mode,
        "redacted": opts.redact,
        "redactedCount": redacted_count,
        "included": included,
        "missing": missing,
    }))
}

pub fn import_backup(paths: &KitPaths, in_file: &Path, opts: &ImportOptions) -> Result<Value, String> {
    if in_file.as_os_str().is_empty() {
        return Err("Input backup file path is required".into());
    }
    let in_path = if in_file.is_absolute() {
        in_file.to_path_buf()
    } else {
        std::env::current_dir()
            .unwrap_or_else(|_| PathBuf::from("."))
            .join(in_file)
    };
    if !in_path.is_file() {
        return Err(format!("Backup file not found: {}", in_path.display()));
    }
    let raw = fs::read_to_string(&in_path).map_err(|e| format!("Failed to read backup: {e}"))?;
    let envelope: Value =
        serde_json::from_str(&raw).map_err(|e| format!("Invalid backup JSON: {e}"))?;

    if envelope.get("format").and_then(|v| v.as_str()) != Some(BACKUP_FORMAT)
        || envelope.get("schemaVersion").and_then(|v| v.as_u64()) != Some(BACKUP_SCHEMA_VERSION as u64)
    {
        return Err("Unrecognized or unsupported agy-kit backup format".into());
    }

    let mode = envelope
        .get("mode")
        .and_then(|v| v.as_str())
        .unwrap_or("plain");
    let files_val = if mode == "encrypted" {
        let resolved_passphrase = if !opts.passphrase.is_empty() {
            opts.passphrase.clone()
        } else {
            std::env::var("AGY_KIT_BACKUP_PASSPHRASE").unwrap_or_default()
        };
        if resolved_passphrase.is_empty() {
            return Err("Passphrase is required to import an encrypted backup (pass --passphrase <pw> or set AGY_KIT_BACKUP_PASSPHRASE)".into());
        }
        decrypt_payload(&envelope, &resolved_passphrase)?
    } else {
        envelope
            .get("files")
            .cloned()
            .ok_or_else(|| "Backup archive contains no valid files map".to_string())?
    };

    let Some(files) = files_val.as_object() else {
        return Err("Backup archive contains no valid files map".into());
    };

    let targets = resolve_backup_targets(paths);
    let mut restored = Vec::new();
    let mut skipped = Vec::new();
    let mut backups_created = Vec::new();

    for (key, incoming) in files {
        let Some((_, dest_path)) = targets.iter().find(|(k, _)| k == key) else {
            skipped.push(json!({ "key": key, "reason": "unknown-entry" }));
            continue;
        };
        let existed = dest_path.is_file();
        let merged = if existed && !opts.overwrite_redacted {
            match fs::read_to_string(dest_path)
                .ok()
                .and_then(|r| serde_json::from_str::<Value>(&r).ok())
            {
                Some(ext_val) => preserve_local_redacted_secrets(incoming, &ext_val),
                None => incoming.clone(),
            }
        } else {
            incoming.clone()
        };

        if !opts.dry_run {
            if existed && !opts.no_backup {
                let bak_path = PathBuf::from(format!("{}.bak", dest_path.display()));
                if let Some(parent) = bak_path.parent() {
                    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                fs::copy(dest_path, &bak_path).map_err(|e| format!("Failed creating backup {}: {e}", bak_path.display()))?;
                backups_created.push(bak_path.to_string_lossy().into_owned());
            }
            let text = format!("{}\n", serde_json::to_string_pretty(&merged).map_err(|e| e.to_string())?);
            write_atomic_restricted(dest_path, &text)?;
        }
        restored.push(json!({
            "key": key,
            "path": dest_path.to_string_lossy(),
            "existed": existed,
        }));
    }

    let redacted = envelope
        .get("redacted")
        .and_then(|v| v.as_bool())
        .unwrap_or(mode == "redacted");

    Ok(json!({
        "ok": true,
        "dryRun": opts.dry_run,
        "inputFile": in_path.to_string_lossy(),
        "mode": mode,
        "redacted": redacted,
        "restored": restored,
        "skipped": skipped,
        "backupsCreated": backups_created,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_all_node_masked_secret_forms() {
        assert!(is_masked_secret("__REDACTED__"));
        assert!(is_masked_secret("[redacted]"));
        assert!(is_masked_secret("********"));
        assert!(is_masked_secret("***"));
        assert!(is_masked_secret("***abc"));
        assert!(is_masked_secret("sk-1...2345"));
        assert!(!is_masked_secret("sk-live-secret-9999"));
        assert!(!is_masked_secret(""));
        assert!(!is_masked_secret("<REDACTED>"));
    }

    #[test]
    fn redacts_and_preserves_secrets_without_cross_id_leak() {
        let mut count = 0;
        let orig = json!({
            "providers": [
                { "id": "openai", "apiKey": "sk-live-secret", "label": "OpenAI" },
                { "id": "anthropic", "apiKey": "sk-ant-secret", "label": "Anthropic" }
            ],
            "nested": { "token": "tok-123" }
        });
        let redacted = redact_secrets(&orig, &mut count);
        assert_eq!(count, 3);
        assert_eq!(redacted["providers"][0]["apiKey"], "__REDACTED__");
        assert_eq!(redacted["nested"]["token"], "__REDACTED__");

        let restored = preserve_local_redacted_secrets(&redacted, &orig);
        assert_eq!(restored["providers"][0]["apiKey"], "sk-live-secret");
        assert_eq!(restored["nested"]["token"], "tok-123");

        // Unmatched ID at index 0 MUST NOT inherit existing[0]'s secret!
        let incoming_new = json!({
            "providers": [
                { "id": "brand-new", "apiKey": "__REDACTED__", "label": "New" }
            ]
        });
        let merged = preserve_local_redacted_secrets(&incoming_new, &orig);
        assert_eq!(merged["providers"][0]["apiKey"], "__REDACTED__");
    }

    #[test]
    fn encrypts_decrypts_rejects_wrong_passphrase_and_bounds_kdf() {
        let tmp = tempfile::tempdir().unwrap();
        let src_home = tmp.path().join("src");
        let dst_home = tmp.path().join("dst");
        let src_paths = KitPaths::from_home(&src_home, None);
        let dst_paths = KitPaths::from_home(&dst_home, None);
        fs::create_dir_all(&src_paths.plugin_data_dir).unwrap();
        fs::write(
            src_paths.plugin_data_dir.join("kit-config.json"),
            r#"{"schema":1,"providers":[{"id":"openai","apiKey":"sk-enc-1234"}]}"#,
        )
        .unwrap();

        let archive = tmp.path().join("enc.json");
        let exp = export_backup(
            &src_paths,
            &archive,
            &ExportOptions {
                redact: false,
                encrypt: true,
                passphrase: "correct horse battery staple".into(),
            },
        )
        .unwrap();
        assert_eq!(exp["mode"], "encrypted");

        let raw = fs::read_to_string(&archive).unwrap();
        assert!(!raw.contains("sk-enc-1234"));

        // Wrong passphrase fails closed
        let wrong = import_backup(
            &dst_paths,
            &archive,
            &ImportOptions {
                passphrase: "wrong".into(),
                ..Default::default()
            },
        );
        assert!(wrong.is_err());

        // Extreme KDF N parameter fails closed (DoS guard)
        let mut bad_env: Value = serde_json::from_str(&raw).unwrap();
        bad_env["encryption"]["kdfParams"]["N"] = json!(1u64 << 28);
        let bad_path = tmp.path().join("dos.json");
        fs::write(&bad_path, bad_env.to_string()).unwrap();
        assert!(
            import_backup(
                &dst_paths,
                &bad_path,
                &ImportOptions {
                    passphrase: "correct horse battery staple".into(),
                    ..Default::default()
                },
            )
            .is_err()
        );

        // Tampered ciphertext fails closed
        let mut tampered: Value = serde_json::from_str(&raw).unwrap();
        let ct = tampered["ciphertext"].as_str().unwrap().to_string();
        tampered["ciphertext"] = json!(format!("{}AAAA", &ct[..ct.len() - 4]));
        let tampered_path = tmp.path().join("tampered.json");
        fs::write(&tampered_path, tampered.to_string()).unwrap();
        assert!(
            import_backup(
                &dst_paths,
                &tampered_path,
                &ImportOptions {
                    passphrase: "correct horse battery staple".into(),
                    ..Default::default()
                },
            )
            .is_err()
        );

        // Valid decrypt restores secret
        let imp = import_backup(
            &dst_paths,
            &archive,
            &ImportOptions {
                passphrase: "correct horse battery staple".into(),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(imp["ok"], true);
        let restored: Value = serde_json::from_str(
            &fs::read_to_string(dst_paths.plugin_data_dir.join("kit-config.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(restored["providers"][0]["apiKey"], "sk-enc-1234");
    }

    #[test]
    fn export_rejects_invalid_json_source_file() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = KitPaths::from_home(tmp.path(), None);
        fs::create_dir_all(&paths.plugin_data_dir).unwrap();
        fs::write(paths.plugin_data_dir.join("settings.json"), "{broken json").unwrap();
        let res = export_backup(&paths, &tmp.path().join("out.json"), &ExportOptions::default());
        assert!(res.is_err());
        assert!(res.unwrap_err().contains("Invalid JSON in settings.json"));
    }
}
