use std::path::Path;

use serde_json::{Value, json};

const REQUIRED_FLAGS: &[&str] = &["New Conversation", "Automations", "Plugins"];

pub fn static_sidebar_report(resources: &Path, home: &Path) -> Value {
    let asar_path = resources.join("app.asar");
    let pkg_version = asar_rs::read_file_bytes(&asar_path, "package.json")
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .and_then(|v| {
            v.get("version")
                .and_then(|x| x.as_str())
                .map(str::to_string)
        })
        .unwrap_or_else(|| "unknown".into());

    let preload = asar_rs::read_file_bytes(&asar_path, "dist/customPreload.js")
        .or_else(|_| asar_rs::read_file_bytes(&asar_path, "dist/preload.js"))
        .ok()
        .map(|b| String::from_utf8_lossy(&b).into_owned())
        .unwrap_or_default();

    let mut missing = Vec::new();
    let mut results = Vec::new();
    let mut archive_ok = true;

    for label in REQUIRED_FLAGS {
        let ok = preload.contains(label) || preload.contains("sidebar-menu-guard");
        if !ok {
            archive_ok = false;
            missing.push(*label);
        }
        results.push(json!({ "item": label, "ok": ok }));
    }

    let plugin_manifest = home
        .join(".gemini")
        .join("config")
        .join("plugins")
        .join("agy-kit")
        .join("plugin.json");
    let plugin_ok = plugin_manifest.is_file();
    if !plugin_ok {
        missing.push("Agy Kit");
    }
    results.push(json!({ "item": "Agy Kit", "ok": plugin_ok }));

    json!({
        "ok": archive_ok && plugin_ok,
        "version": pkg_version,
        "resources": resources.to_string_lossy(),
        "archiveOk": archive_ok,
        "pluginOk": plugin_ok,
        "passed": results.iter().filter(|r| r["ok"] == true).count(),
        "total": results.len(),
        "missing": missing,
        "results": results,
    })
}
