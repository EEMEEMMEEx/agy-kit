use std::fs;
use std::path::Path;
use std::time::Duration;

use serde_json::{Value, json};

use crate::paths::{KitPaths, is_lock_active, read_kit_version};

fn probe_health_endpoint(url: &str) -> Value {
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(2))
        .build();
    match agent.get(url).call() {
        Ok(resp) => {
            let status = resp.status();
            let body = resp.into_json::<Value>().unwrap_or(Value::Null);
            json!({
                "url": url,
                "online": (200..300).contains(&status),
                "status": status,
                "health": body,
            })
        }
        Err(ureq::Error::Status(status, _)) => json!({
            "url": url,
            "online": false,
            "status": status,
        }),
        Err(err) => json!({
            "url": url,
            "online": false,
            "error": err.to_string(),
        }),
    }
}

fn check_addon_settings(paths: &KitPaths) -> Value {
    let file = paths.app_data_dir.join("addon_settings.json");
    if !file.is_file() {
        return json!({
            "present": false,
            "path": file.to_string_lossy(),
            "ok": true,
        });
    }
    let raw = match fs::read_to_string(&file) {
        Ok(r) => r,
        Err(err) => {
            return json!({
                "present": true,
                "path": file.to_string_lossy(),
                "ok": false,
                "error": format!("Failed reading addon_settings.json: {err}"),
            });
        }
    };
    let clean = raw.strip_prefix('\u{feff}').unwrap_or(&raw);
    match serde_json::from_str::<Value>(clean) {
        Ok(val) if val.is_object() => json!({
            "present": true,
            "path": file.to_string_lossy(),
            "ok": true,
            "keys": val.as_object().map(|m| m.len()).unwrap_or(0),
        }),
        Ok(_) => json!({
            "present": true,
            "path": file.to_string_lossy(),
            "ok": false,
            "error": "addon_settings.json root must be a JSON object",
        }),
        Err(err) => json!({
            "present": true,
            "path": file.to_string_lossy(),
            "ok": false,
            "error": format!("Invalid JSON: {err}"),
        }),
    }
}

fn read_ledger_summary(state_home: &Path) -> Value {
    let file = state_home.join("compatibility-ledger.json");
    if !file.is_file() {
        return json!({
            "present": false,
            "path": file.to_string_lossy(),
            "entryCount": 0,
        });
    }
    match fs::read_to_string(&file)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
    {
        Some(val) => {
            let count = val
                .get("entries")
                .and_then(|v| v.as_object())
                .map(|m| m.len())
                .unwrap_or(0);
            json!({
                "present": true,
                "path": file.to_string_lossy(),
                "entryCount": count,
            })
        }
        None => json!({
            "present": true,
            "path": file.to_string_lossy(),
            "warning": "compatibility-ledger.json is unreadable or invalid JSON",
            "entryCount": 0,
        }),
    }
}

pub fn run_doctor(paths: &KitPaths, json_out: bool, check_services: bool) -> (i32, Value) {
    let kit_installed = paths.plugin_dir.join("plugin.json").is_file();
    let legacy_installed = paths.legacy_powertools_dir.join("plugin.json").is_file();
    let active_plugin_id = if kit_installed {
        Some("agy-kit")
    } else if legacy_installed {
        Some("agy-powertools")
    } else {
        None
    };
    let plugin_status = if kit_installed {
        "installed"
    } else if legacy_installed {
        "legacy-installed"
    } else {
        "missing"
    };
    let plugin_note = if plugin_status == "legacy-installed" {
        Some("Active via legacy plugin ID agy-powertools (fully supported; run `agy-kit migrate` only if you want to switch IDs).")
    } else {
        None
    };

    let lock_active = is_lock_active(&paths.patch_lock_file);
    let addon_settings = check_addon_settings(paths);
    let ledger = read_ledger_summary(&paths.patcher_state_home);
    let proxy_port: u16 = std::env::var("PROXY_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(50999);
    let gateway_port: u16 = std::env::var("API_PORT")
        .or_else(|_| std::env::var("AG_GATEWAY_PORT"))
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(51000);

    let proxy = if check_services {
        probe_health_endpoint(&format!("http://127.0.0.1:{proxy_port}/health"))
    } else {
        json!({ "url": format!("http://127.0.0.1:{proxy_port}/health"), "skipped": true })
    };
    let gateway = if check_services {
        probe_health_endpoint(&format!("http://127.0.0.1:{gateway_port}/health"))
    } else {
        json!({ "url": format!("http://127.0.0.1:{gateway_port}/health"), "skipped": true })
    };

    let has_error = !addon_settings["ok"].as_bool().unwrap_or(true);
    let report = json!({
        "ok": !has_error,
        "version": read_kit_version(None),
        "kitPluginInstalled": kit_installed,
        "legacyPowertoolsInstalled": legacy_installed,
        "activePluginId": active_plugin_id,
        "pluginStatus": plugin_status,
        "pluginNote": plugin_note,
        "patcherStateHome": paths.patcher_state_home.to_string_lossy(),
        "gatewayDataDir": paths.gateway_data_dir.to_string_lossy(),
        "patchLockActive": lock_active,
        "addonSettings": addon_settings,
        "compatibilityLedger": ledger,
        "services": {
            "proxy": proxy,
            "gateway": gateway,
        }
    });

    if json_out {
        println!("{}", serde_json::to_string_pretty(&report).unwrap());
    } else {
        println!("agy-kit v{} — Doctor", report["version"].as_str().unwrap_or(""));
        println!("--------------------------------------------------");
        match plugin_status {
            "installed" => println!("[OK] Plugin: agy-kit installed ({})", paths.plugin_dir.display()),
            "legacy-installed" => {
                println!("[OK] Plugin: active via legacy ID agy-powertools ({})", paths.legacy_powertools_dir.display());
                if let Some(note) = plugin_note {
                    println!("[INFO] {note}");
                }
            }
            _ => println!("[WARNING] Plugin: not installed. Run `agy-kit plugin install` to install."),
        }
        if lock_active {
            println!("[WARNING] Patch lock active: {} (wait for active patch/update or remove stale lock).", paths.patch_lock_file.display());
        } else {
            println!("[OK] Patch lock: inactive");
        }
        if addon_settings["ok"].as_bool().unwrap_or(true) {
            if addon_settings["present"].as_bool().unwrap_or(false) {
                println!("[OK] addon_settings.json: valid ({})", addon_settings["path"].as_str().unwrap_or(""));
            } else {
                println!("[INFO] addon_settings.json: not present (using defaults)");
            }
        } else {
            println!("[ERROR] addon_settings.json: {} — fix JSON or restore .bak.", addon_settings["error"].as_str().unwrap_or("invalid"));
        }
        if let Some(warn) = ledger.get("warning").and_then(|v| v.as_str()) {
            println!("[WARNING] Compatibility ledger: {warn}");
        } else {
            println!(
                "[INFO] Compatibility ledger: {} entries ({})",
                ledger["entryCount"].as_u64().unwrap_or(0),
                ledger["path"].as_str().unwrap_or("")
            );
        }
        if check_services {
            let p_online = report["services"]["proxy"]["online"].as_bool().unwrap_or(false);
            let g_online = report["services"]["gateway"]["online"].as_bool().unwrap_or(false);
            println!(
                "[{}] Proxy health (port {proxy_port}): {}",
                if p_online { "OK" } else { "INFO" },
                if p_online { "online" } else { "offline" }
            );
            println!(
                "[{}] Gateway health (port {gateway_port}): {}",
                if g_online { "OK" } else { "INFO" },
                if g_online { "online" } else { "offline" }
            );
        }
    }

    (if has_error { 1 } else { 0 }, report)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn doctor_reports_missing_and_invalid_addon_settings() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = KitPaths::from_home(tmp.path(), Some(&tmp.path().join("state")));
        let (code, rep) = run_doctor(&paths, true, false);
        assert_eq!(code, 0);
        assert_eq!(rep["pluginStatus"], "missing");
        assert_eq!(rep["addonSettings"]["ok"], true);

        fs::create_dir_all(&paths.app_data_dir).unwrap();
        fs::write(paths.app_data_dir.join("addon_settings.json"), "{bad").unwrap();
        let (bad_code, bad_rep) = run_doctor(&paths, true, false);
        assert_eq!(bad_code, 1);
        assert_eq!(bad_rep["addonSettings"]["ok"], false);
    }
}
