use std::fs;
use std::path::Path;

use chrono::Utc;
use serde_json::{Map, Value, json};

use crate::paths::{KitPaths, read_kit_version, write_atomic_restricted};

fn list_files_recursive(root_dir: &Path, rel: &Path, out: &mut Vec<String>) {
    let current = if rel.as_os_str().is_empty() {
        root_dir.to_path_buf()
    } else {
        root_dir.join(rel)
    };
    let Ok(entries) = fs::read_dir(&current) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_symlink() {
            continue;
        }
        let child_rel = if rel.as_os_str().is_empty() {
            Path::new(&entry.file_name()).to_path_buf()
        } else {
            rel.join(entry.file_name())
        };
        if ft.is_dir() {
            list_files_recursive(root_dir, &child_rel, out);
        } else if ft.is_file() {
            out.push(child_rel.to_string_lossy().into_owned());
        }
    }
}

pub fn detect_legacy_installations(paths: &KitPaths) -> Value {
    let plugin_installed = paths.legacy_powertools_dir.join("plugin.json").is_file();
    let mut legacy_data_files = Vec::new();
    list_files_recursive(&paths.legacy_powertools_data_dir, Path::new(""), &mut legacy_data_files);

    let legacy_plugin_config = fs::read_to_string(&paths.config_file)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| {
            v.get("plugins")
                .and_then(|p| p.get("agy-powertools"))
                .cloned()
        })
        .unwrap_or(Value::Null);

    let deployments_dir = paths.patcher_state_home.join("deployments");
    let mut deployments = Vec::new();
    if let Ok(entries) = fs::read_dir(&deployments_dir) {
        for entry in entries.flatten() {
            // Use fs::metadata so symlinked deployment directories are detected (matches fs.statSync).
            if fs::metadata(entry.path()).map(|m| m.is_dir()).unwrap_or(false) {
                deployments.push(entry.file_name().to_string_lossy().into_owned());
            }
        }
    }
    let mut gateway_files = Vec::new();
    list_files_recursive(&paths.gateway_data_dir, Path::new(""), &mut gateway_files);

    let has_config_entry = !legacy_plugin_config.is_null();
    json!({
        "kit": {
            "pluginDir": paths.plugin_dir.to_string_lossy(),
            "pluginDataDir": paths.plugin_data_dir.to_string_lossy(),
            "configFile": paths.config_file.to_string_lossy(),
        },
        "legacy": {
            "pluginDir": paths.legacy_powertools_dir.to_string_lossy(),
            "pluginDataDir": paths.legacy_powertools_data_dir.to_string_lossy(),
        },
        "powertools": {
            "detected": plugin_installed || has_config_entry || !legacy_data_files.is_empty(),
            "pluginInstalled": plugin_installed,
            "pluginConfigEntry": legacy_plugin_config,
            "dataFileCount": legacy_data_files.len(),
            "dataFiles": legacy_data_files,
        },
        "addModel": {
            "detected": !deployments.is_empty() || !gateway_files.is_empty(),
            "patcherStateHome": paths.patcher_state_home.to_string_lossy(),
            "deploymentCount": deployments.len(),
            "deployments": deployments,
            "gatewayDataDir": paths.gateway_data_dir.to_string_lossy(),
            "gatewayFileCount": gateway_files.len(),
        }
    })
}

pub fn migrate_installation(paths: &KitPaths, dry_run: bool, force: bool) -> Result<Value, String> {
    let detected = detect_legacy_installations(paths);
    let version = read_kit_version(None);
    let pt_detected = detected["powertools"]["detected"].as_bool().unwrap_or(false);
    let am_detected = detected["addModel"]["detected"].as_bool().unwrap_or(false);
    let mut actions = Vec::new();

    if !pt_detected && !am_detected {
        return Ok(json!({
            "ok": true,
            "dryRun": dry_run,
            "version": version,
            "nothingToMigrate": true,
            "powertools": { "detected": false, "copied": 0, "skipped": 0, "configUpdated": false },
            "addModel": { "detected": false, "preservedInPlace": false, "deploymentCount": 0, "gatewayFileCount": 0 },
            "actions": actions,
        }));
    }

    let mut copied_files = 0usize;
    let mut skipped_files = 0usize;
    if let Some(data_files) = detected["powertools"]["dataFiles"].as_array() {
        for item in data_files {
            let Some(rel) = item.as_str() else { continue };
            let src = paths.legacy_powertools_data_dir.join(rel);
            let dst = paths.plugin_data_dir.join(rel);
            if dst.exists() && !force {
                skipped_files += 1;
                continue;
            }
            actions.push(json!({
                "type": "copy-plugin-data",
                "src": src.to_string_lossy(),
                "dst": dst.to_string_lossy(),
            }));
            copied_files += 1;
            if !dry_run {
                if let Some(parent) = dst.parent() {
                    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                fs::copy(&src, &dst).map_err(|e| format!("Failed copying {}: {e}", src.display()))?;
            }
        }
    }

    let mut config_updated = false;
    if pt_detected
        && paths.config_file.is_file()
        && let Ok(raw) = fs::read_to_string(&paths.config_file)
        && let Ok(mut config) = serde_json::from_str::<Value>(&raw)
        && let Some(cfg_obj) = config.as_object_mut()
    {
        let mut plugins = cfg_obj
            .get("plugins")
            .and_then(|p| p.as_object())
            .cloned()
            .unwrap_or_default();
        let legacy_entry = plugins.get("agy-powertools").cloned();
        let kit_entry = plugins.get("agy-kit").cloned();
        let needs_disable_legacy = legacy_entry
            .as_ref()
            .and_then(|e| e.get("enabled"))
            .and_then(|v| v.as_bool())
            .unwrap_or(legacy_entry.is_some());
        let needs_register_kit = kit_entry.is_none();

        if needs_disable_legacy || needs_register_kit {
            config_updated = true;
            actions.push(json!({
                "type": "update-config-json",
                "configFile": paths.config_file.to_string_lossy(),
                "disableLegacy": needs_disable_legacy,
                "registerKit": needs_register_kit,
            }));
            if !dry_run {
                let backup_path = paths.plugin_data_dir.join("backups").join("config.pre-migrate.json");
                if !backup_path.exists() {
                    write_atomic_restricted(&backup_path, &raw)?;
                }
                if needs_register_kit {
                    let mut entry = legacy_entry
                        .as_ref()
                        .and_then(|e| e.as_object())
                        .cloned()
                        .unwrap_or_else(Map::new);
                    let enabled = entry
                        .get("enabled")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(true);
                    entry.insert("enabled".into(), json!(enabled));
                    entry.insert("migratedFrom".into(), json!("agy-powertools"));
                    plugins.insert("agy-kit".into(), Value::Object(entry));
                }
                if needs_disable_legacy
                    && let Some(mut leg) = legacy_entry.and_then(|e| e.as_object().cloned())
                {
                    leg.insert("enabled".into(), json!(false));
                    leg.insert("migratedTo".into(), json!("agy-kit"));
                    plugins.insert("agy-powertools".into(), Value::Object(leg));
                }
                cfg_obj.insert("plugins".into(), Value::Object(plugins));
                let text = format!("{}\n", serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?);
                write_atomic_restricted(&paths.config_file, &text)?;
            }
        }
    }

    let dep_count = detected["addModel"]["deploymentCount"].as_u64().unwrap_or(0);
    let gw_count = detected["addModel"]["gatewayFileCount"].as_u64().unwrap_or(0);
    if am_detected {
        actions.push(json!({
            "type": "preserve-add-model-in-place",
            "patcherStateHome": paths.patcher_state_home.to_string_lossy(),
            "deploymentCount": dep_count,
            "gatewayDataDir": paths.gateway_data_dir.to_string_lossy(),
            "gatewayFileCount": gw_count,
        }));
    }

    if !dry_run {
        let receipt_path = paths.plugin_data_dir.join("migration-receipt.json");
        let receipt = json!({
            "schema": 1,
            "migratedAt": Utc::now().to_rfc3339(),
            "kitVersion": version,
            "powertools": {
                "detected": pt_detected,
                "legacyPluginDir": paths.legacy_powertools_dir.to_string_lossy(),
                "legacyDataDir": paths.legacy_powertools_data_dir.to_string_lossy(),
                "copiedFiles": copied_files,
                "skippedFiles": skipped_files,
                "configUpdated": config_updated,
            },
            "addModel": {
                "detected": am_detected,
                "preservedInPlace": am_detected,
                "deploymentCount": dep_count,
                "gatewayFileCount": gw_count,
            }
        });
        let text = format!("{}\n", serde_json::to_string_pretty(&receipt).map_err(|e| e.to_string())?);
        write_atomic_restricted(&receipt_path, &text)?;
    }

    Ok(json!({
        "ok": true,
        "dryRun": dry_run,
        "version": version,
        "nothingToMigrate": false,
        "powertools": {
            "detected": pt_detected,
            "copied": copied_files,
            "skipped": skipped_files,
            "configUpdated": config_updated,
        },
        "addModel": {
            "detected": am_detected,
            "preservedInPlace": am_detected,
            "deploymentCount": dep_count,
            "gatewayFileCount": gw_count,
        },
        "actions": actions,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_clean_home_as_not_detected() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = KitPaths::from_home(tmp.path(), Some(&tmp.path().join("state")));
        let res = migrate_installation(&paths, true, false).unwrap();
        assert_eq!(res["ok"], true);
        assert_eq!(res["nothingToMigrate"], true);
    }

    #[test]
    fn migrates_legacy_powertools_idempotently() {
        let tmp = tempfile::tempdir().unwrap();
        let state = tmp.path().join("state");
        let paths = KitPaths::from_home(tmp.path(), Some(&state));
        fs::create_dir_all(paths.config_file.parent().unwrap()).unwrap();
        fs::create_dir_all(&paths.legacy_powertools_data_dir).unwrap();
        fs::write(
            &paths.config_file,
            r#"{"plugins":{"agy-powertools":{"enabled":true}}}"#,
        )
        .unwrap();
        fs::write(
            paths.legacy_powertools_data_dir.join("settings.json"),
            r#"{"language":"th"}"#,
        )
        .unwrap();

        let dry = migrate_installation(&paths, true, false).unwrap();
        assert_eq!(dry["powertools"]["copied"], 1);
        assert_eq!(dry["powertools"]["configUpdated"], true);
        assert!(!paths.plugin_data_dir.exists());

        let real = migrate_installation(&paths, false, false).unwrap();
        assert_eq!(real["powertools"]["copied"], 1);
        let cfg: Value = serde_json::from_str(&fs::read_to_string(&paths.config_file).unwrap()).unwrap();
        assert_eq!(cfg["plugins"]["agy-powertools"]["enabled"], false);
        assert_eq!(cfg["plugins"]["agy-kit"]["enabled"], true);

        let second = migrate_installation(&paths, false, false).unwrap();
        assert_eq!(second["powertools"]["copied"], 0);
        assert_eq!(second["powertools"]["skipped"], 1);
        assert_eq!(second["powertools"]["configUpdated"], false);
    }
}
