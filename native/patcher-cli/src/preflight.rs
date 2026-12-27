use std::path::Path;
use std::sync::LazyLock;

use regex::Regex;
use serde_json::{Value, json};

static CANDIDATE_NAME_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(?:antigravity(?: ide)?|language_server(?:_[a-z0-9_]+)?)(?:\.exe)?$")
        .expect("valid process candidate regex")
});

/// Classify process names/command lines under the installation root.
/// Fails closed if `ps` / inspection output is unavailable (safeguard S1).
pub fn is_antigravity_process_name(name: &str) -> bool {
    let base = Path::new(name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(name);
    CANDIDATE_NAME_RE.is_match(base)
}

pub fn check_running_processes(resources: &Path) -> Value {
    let install_root = resources
        .parent()
        .unwrap_or(resources)
        .to_string_lossy()
        .to_ascii_lowercase();

    #[cfg(target_os = "windows")]
    let output = std::process::Command::new("tasklist")
        .args(["/FO", "CSV", "/NH"])
        .output();

    #[cfg(not(target_os = "windows"))]
    let output = std::process::Command::new("ps")
        .args(["-axo", "pid=,comm=,args="])
        .output();

    let Ok(out) = output else {
        // Fail closed on inspection error (S1).
        return json!({
            "blocked": true,
            "reason": "PROCESS_INSPECTION_FAILED",
            "matches": []
        });
    };
    if !out.status.success() {
        return json!({
            "blocked": true,
            "reason": "PROCESS_INSPECTION_FAILED",
            "matches": []
        });
    }

    let text = String::from_utf8_lossy(&out.stdout);
    let mut matches = Vec::new();
    for line in text.lines() {
        let lower = line.to_ascii_lowercase();
        let trimmed = line.trim();
        let name_token = if cfg!(target_os = "windows") {
            trimmed
                .split(',')
                .next()
                .map(|s| s.trim_matches('"'))
                .unwrap_or("")
        } else {
            trimmed.split_whitespace().nth(1).unwrap_or("")
        };
        if is_antigravity_process_name(name_token)
            || (!install_root.is_empty() && lower.contains(&install_root))
        {
            matches.push(trimmed.to_string());
        }
    }

    json!({
        "blocked": !matches.is_empty(),
        "reason": if matches.is_empty() { Value::Null } else { json!("APP_RUNNING_OR_LOCKED") },
        "matches": matches,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_antigravity_and_language_server_names() {
        assert!(is_antigravity_process_name("Antigravity.exe"));
        assert!(is_antigravity_process_name(
            "language_server_windows_x64.exe"
        ));
        assert!(is_antigravity_process_name("/opt/antigravity/antigravity"));
        assert!(!is_antigravity_process_name("node.exe"));
    }
}
