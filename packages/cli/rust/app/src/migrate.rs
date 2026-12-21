use std::fs;
use std::path::Path;

use serde_json::{Value, json};

use crate::paths::KitPaths;

fn count_files_recursive(dir: &Path) -> usize {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    let mut total = 0;
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_symlink() {
            continue;
        }
        if ft.is_dir() {
            total += count_files_recursive(&entry.path());
        } else if ft.is_file() {
            total += 1;
        }
    }
    total
}

pub fn detect_legacy_installations(paths: &KitPaths) -> Value {
    let plugin_installed = paths.legacy_powertools_dir.join("plugin.json").is_file();
    let legacy_data_count = count_files_recursive(&paths.legacy_powertools_data_dir);
    let has_config_entry = fs::read_to_string(&paths.config_file)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| {
            v.get("plugins")
                .and_then(|p| p.get("agy-powertools"))
                .cloned()
        })
        .is_some();

    let deployments_dir = paths.patcher_state_home.join("deployments");
    let deployment_count = fs::read_dir(&deployments_dir)
        .map(|it| {
            it.flatten()
                .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
                .count()
        })
        .unwrap_or(0);
    let gateway_files = count_files_recursive(&paths.gateway_data_dir);

    json!({
        "powertools": {
            "detected": plugin_installed || has_config_entry || legacy_data_count > 0,
            "pluginInstalled": plugin_installed,
            "dataFileCount": legacy_data_count,
        },
        "addModel": {
            "detected": deployment_count > 0 || gateway_files > 0,
            "patcherStateHome": paths.patcher_state_home.to_string_lossy(),
            "deploymentCount": deployment_count,
            "gatewayDataDir": paths.gateway_data_dir.to_string_lossy(),
            "gatewayFileCount": gateway_files,
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_clean_home_as_not_detected() {
        let dir = std::env::temp_dir().join(format!("agy-cli-mig-{}", std::process::id()));
        let paths = KitPaths {
            app_data_dir: dir.join("app"),
            plugin_dir: dir.join("cfg/plugins/agy-kit"),
            plugin_data_dir: dir.join("app/plugin_data/agy-kit"),
            config_file: dir.join("cfg/config.json"),
            patch_lock_file: dir.join("app/agy-kit-patch.lock"),
            gateway_data_dir: dir.join("app/gateway"),
            patcher_state_home: dir.join("state"),
            legacy_powertools_dir: dir.join("cfg/plugins/agy-powertools"),
            legacy_powertools_data_dir: dir.join("app/plugin_data/agy-powertools"),
        };
        let res = detect_legacy_installations(&paths);
        assert_eq!(res["powertools"]["detected"], false);
        assert_eq!(res["addModel"]["detected"], false);
    }
}
