use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{Value, json};

use crate::compatibility::compatibility_for;
use crate::ledger::read_ledger;
use crate::preflight::check_running_processes;
use crate::sidebar::static_sidebar_report;

fn normalize_for_prefix(path: &Path) -> PathBuf {
    let mut existing = path;
    let mut suffix = Vec::new();
    while !existing.exists() {
        let Some(name) = existing.file_name() else {
            break;
        };
        suffix.push(name.to_os_string());
        let Some(parent) = existing.parent() else {
            break;
        };
        existing = parent;
    }
    let mut resolved = fs::canonicalize(existing).unwrap_or_else(|_| existing.to_path_buf());
    for part in suffix.into_iter().rev() {
        resolved.push(part);
    }
    let text = resolved.to_string_lossy();
    let stripped = text.strip_prefix(r"\\?\").unwrap_or(&text);
    if cfg!(target_os = "windows") {
        PathBuf::from(stripped.to_ascii_lowercase())
    } else {
        PathBuf::from(stripped)
    }
}

fn ensure_outside_app(resources: &Path, state_home: &Path) -> Result<(), String> {
    let app_root = resources.parent().unwrap_or(resources);
    let abs_app = normalize_for_prefix(app_root);
    let abs_state = normalize_for_prefix(state_home);
    if abs_state.starts_with(&abs_app) {
        return Err(format!(
            "UNSAFE_STATE_DIR: state home ({}) must be outside app directory ({}) (safeguard S5)",
            state_home.display(),
            app_root.display()
        ));
    }
    Ok(())
}

fn read_asar_version(resources: &Path) -> String {
    let asar = resources.join("app.asar");
    asar_rs::read_file_bytes(&asar, "package.json")
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .and_then(|v| {
            v.get("version")
                .and_then(|x| x.as_str())
                .map(str::to_string)
        })
        .unwrap_or_else(|| "unknown".into())
}

/// Creates a verified SHA-256 original backup outside the app directory (safeguards S1, S2, S5).
/// Preserves existing per-version backups without overwriting them.
pub fn backup_original_verified(
    resources: &Path,
    state_home: &Path,
    skip_process_check: bool,
) -> Result<(i32, Value), String> {
    ensure_outside_app(resources, state_home)?;
    if !skip_process_check {
        let guard = check_running_processes(resources);
        if guard
            .get("blocked")
            .and_then(|v| v.as_bool())
            .unwrap_or(true)
        {
            return Ok((
                3,
                json!({
                    "ok": false,
                    "code": guard["reason"],
                    "message": "Close Antigravity before backing up or patching (safeguard S1).",
                }),
            ));
        }
    }
    let asar = resources.join("app.asar");
    if !asar.is_file() {
        return Err(format!("app.asar not found at {}", asar.display()));
    }
    let version = read_asar_version(resources);
    let sha = asar_rs::sha256_file(&asar)?;
    let backup_dir = state_home.join("backups").join(&version);
    let backup_asar = backup_dir.join("app.asar");
    let backup_sha = backup_dir.join("sha256.txt");

    if backup_asar.is_file() && backup_sha.is_file() {
        let existing_sha = fs::read_to_string(&backup_sha)
            .map(|s| s.trim().to_string())
            .unwrap_or_default();
        let actual_sha = asar_rs::sha256_file(&backup_asar)?;
        if existing_sha.eq_ignore_ascii_case(&actual_sha) {
            return Ok((
                0,
                json!({
                    "ok": true,
                    "action": "preserved-existing-backup",
                    "version": version,
                    "backupPath": backup_asar.to_string_lossy(),
                    "sha256": actual_sha,
                }),
            ));
        }
        return Err("BACKUP_CORRUPT: existing backup failed SHA-256 verification".into());
    }

    fs::create_dir_all(&backup_dir).map_err(|e| e.to_string())?;
    let tmp = backup_dir.join("app.asar.tmp");
    fs::copy(&asar, &tmp).map_err(|e| e.to_string())?;
    let copied_sha = asar_rs::sha256_file(&tmp)?;
    if !copied_sha.eq_ignore_ascii_case(&sha) {
        let _ = fs::remove_file(&tmp);
        return Err("BACKUP_VERIFY_FAILED: copied backup SHA-256 mismatch".into());
    }
    fs::rename(&tmp, &backup_asar).map_err(|e| e.to_string())?;
    fs::write(&backup_sha, format!("{sha}\n")).map_err(|e| e.to_string())?;

    Ok((
        0,
        json!({
            "ok": true,
            "action": "created-backup",
            "version": version,
            "backupPath": backup_asar.to_string_lossy(),
            "sha256": sha,
        }),
    ))
}

/// Restores `resources/app.asar` atomically from a SHA-256-verified backup (safeguards S1, S2, S5).
pub fn restore_original_verified(
    resources: &Path,
    state_home: &Path,
    version_override: Option<&str>,
    skip_process_check: bool,
) -> Result<(i32, Value), String> {
    ensure_outside_app(resources, state_home)?;
    if !skip_process_check {
        let guard = check_running_processes(resources);
        if guard
            .get("blocked")
            .and_then(|v| v.as_bool())
            .unwrap_or(true)
        {
            return Ok((
                3,
                json!({
                    "ok": false,
                    "code": guard["reason"],
                    "message": "Close Antigravity before restoring (safeguard S1).",
                }),
            ));
        }
    }
    let version = version_override
        .map(str::to_string)
        .unwrap_or_else(|| read_asar_version(resources));
    let backup_dir = state_home.join("backups").join(&version);
    let backup_asar = backup_dir.join("app.asar");
    let backup_sha = backup_dir.join("sha256.txt");
    if !backup_asar.is_file() || !backup_sha.is_file() {
        return Err(format!(
            "No verified backup found for version {version} at {}",
            backup_dir.display()
        ));
    }
    let expected = fs::read_to_string(&backup_sha)
        .map(|s| s.trim().to_string())
        .map_err(|e| e.to_string())?;
    let actual = asar_rs::sha256_file(&backup_asar)?;
    if !expected.eq_ignore_ascii_case(&actual) {
        return Err("RESTORE_REFUSED: backup SHA-256 verification failed".into());
    }

    let target_asar = resources.join("app.asar");
    let tmp = resources.join("app.asar.restore.tmp");
    fs::copy(&backup_asar, &tmp).map_err(|e| e.to_string())?;
    let staged_sha = asar_rs::sha256_file(&tmp)?;
    if !staged_sha.eq_ignore_ascii_case(&expected) {
        let _ = fs::remove_file(&tmp);
        return Err("RESTORE_FAILED: staged restore SHA-256 mismatch".into());
    }
    fs::rename(&tmp, &target_asar).map_err(|e| e.to_string())?;
    Ok((
        0,
        json!({
            "ok": true,
            "action": "restored",
            "version": version,
            "restoredPath": target_asar.to_string_lossy(),
            "sha256": actual,
        }),
    ))
}

/// Read-only repair planner matching `packages/patcher/scripts/repair.mjs` ordering:
/// `reapply` -> `plugin-install` -> `autostart-reinstall`.
pub fn plan_repair(
    resources: &Path,
    state_home: &Path,
    home: &Path,
    enable_autostart: bool,
) -> Value {
    let sidebar = static_sidebar_report(resources, home);
    let version = read_asar_version(resources);
    let asar_hash = asar_rs::sha256_file(&resources.join("app.asar")).ok();
    let (ledger, _, _) = read_ledger(state_home);
    let compat = compatibility_for(&version, Some(&ledger), asar_hash.as_deref());

    let mut steps = Vec::new();
    if !sidebar
        .get("archiveOk")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
    {
        steps.push(
            json!({ "id": "reapply", "reason": "Sidebar guard missing or outdated in app.asar" }),
        );
    }
    if !sidebar
        .get("pluginOk")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
    {
        steps.push(json!({ "id": "plugin-install", "reason": "Agy Kit plugin manifest missing" }));
    }
    let marker = state_home.join("autostart.json");
    if enable_autostart || marker.is_file() {
        steps.push(json!({
            "id": "autostart-reinstall",
            "reason": if enable_autostart {
                "Explicitly requested via --enable-autostart"
            } else {
                "Autostart opt-in marker detected"
            }
        }));
    }

    json!({
        "ok": true,
        "version": version,
        "compatibility": compat,
        "sidebar": sidebar,
        "steps": steps,
    })
}

/// Plans (and on macOS with `--yes` executes) a signed clone copy instead of in-place patching.
pub fn macos_clone_plan(source_app: &Path, dest_app: &Path) -> Result<Value, String> {
    if source_app == dest_app {
        return Err("MACOS_CLONE_REFUSED: destination must differ from source app bundle (never patch /Applications/Antigravity.app in place)".into());
    }
    let commands = vec![
        format!("ditto {} {}", source_app.display(), dest_app.display()),
        format!("codesign --force --deep --sign - {}", dest_app.display()),
    ];
    Ok(json!({
        "ok": true,
        "source": source_app.to_string_lossy(),
        "destination": dest_app.to_string_lossy(),
        "commands": commands,
    }))
}

pub fn find_reapply_script() -> Option<PathBuf> {
    let candidates = [
        PathBuf::from("src/features/patcher/scripts/reapply.mjs"),
        PathBuf::from("../patcher/scripts/reapply.mjs"),
        PathBuf::from("packages/patcher/scripts/reapply.mjs"),
    ];
    candidates.into_iter().find(|p| p.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    #[test]
    fn backup_and_restore_enforce_s2_s5_and_verify_sha256() {
        let base = std::env::temp_dir().join(format!("agy-flows-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let resources = base.join("app").join("resources");
        let src = base.join("fixture_src");
        let state_home = base.join("state");
        fs::create_dir_all(&resources).unwrap();
        fs::create_dir_all(&src).unwrap();
        fs::write(src.join("package.json"), r#"{"version":"2.42.0"}"#).unwrap();
        asar_rs::pack_preserving_unpacked(&src, &resources.join("app.asar"), &BTreeSet::new())
            .unwrap();

        // S5: state dir inside app dir must be refused
        assert!(backup_original_verified(&resources, &resources.join("bad_state"), true).is_err());

        // Create verified backup
        let (code, created) = backup_original_verified(&resources, &state_home, true).unwrap();
        assert_eq!(code, 0);
        assert_eq!(created["action"], "created-backup");
        let orig_sha = created["sha256"].as_str().unwrap().to_string();

        // Second backup preserves existing verified backup
        let (code2, preserved) = backup_original_verified(&resources, &state_home, true).unwrap();
        assert_eq!(code2, 0);
        assert_eq!(preserved["action"], "preserved-existing-backup");

        // Mutate app.asar then restore verified original
        fs::write(resources.join("app.asar"), b"tampered").unwrap();
        let (rcode, restored) =
            restore_original_verified(&resources, &state_home, Some("2.42.0"), true).unwrap();
        assert_eq!(rcode, 0);
        assert_eq!(restored["sha256"], orig_sha);
        assert_eq!(
            asar_rs::sha256_file(&resources.join("app.asar")).unwrap(),
            orig_sha
        );

        // macOS clone refuses in-place path
        let app = Path::new("/Applications/Antigravity.app");
        assert!(macos_clone_plan(app, app).is_err());
        assert!(macos_clone_plan(app, Path::new("/Applications/Antigravity Patched.app")).is_ok());

        let _ = fs::remove_dir_all(&base);
    }
}
