use std::collections::BTreeMap;
use std::env;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::LazyLock;

use regex::Regex;
use url::Url;
use uuid::Uuid;

use crate::data_paths::{DataPaths, set_private_file_mode};

pub const COMPACTION_EFFORTS: &[&str] = &[
    "inherit", "none", "minimal", "low", "medium", "high", "xhigh",
];

static UPPER_KEY_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Z][A-Z0-9_]*$").expect("valid key regex"));
static VERSION_SEG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"/v\d+(?:beta)?(?:/|$)").expect("valid version regex"));
static WORKERS_PATH_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^/client/v4/accounts/[a-f0-9]{32}/ai/v1$").expect("valid workers path regex")
});
static TRAILING_ENDPOINT_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"/(?:chat/completions|models)$").expect("valid endpoint regex"));
static TRAILING_CHAT_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"/chat/completions$").expect("valid chat suffix regex"));

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SettingsError {
    Validation(String),
    Io(String),
}

impl std::fmt::Display for SettingsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Validation(msg) | Self::Io(msg) => write!(f, "{msg}"),
        }
    }
}

impl std::error::Error for SettingsError {}

pub fn validate_compaction_effort(value: &str) -> Result<&str, SettingsError> {
    if COMPACTION_EFFORTS.contains(&value) {
        Ok(value)
    } else {
        Err(SettingsError::Validation(
            "Invalid compaction reasoning effort".into(),
        ))
    }
}

pub fn provider_url(value: &str) -> Result<Url, SettingsError> {
    let mut url =
        Url::parse(value).map_err(|_| SettingsError::Validation("Invalid provider URL".into()))?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(SettingsError::Validation(
            "Provider URL must use HTTP(S) without embedded credentials".into(),
        ));
    }
    url.set_fragment(None);
    Ok(url)
}

pub fn openai_endpoint(base_url: &str, endpoint: &str) -> Result<String, SettingsError> {
    let mut url = provider_url(base_url)?;
    let trimmed = url.path().trim_end_matches('/');
    let mut path = TRAILING_ENDPOINT_RE.replace(trimmed, "").into_owned();
    if !VERSION_SEG_RE.is_match(&path) {
        path.push_str("/v1");
    }
    url.set_path(&format!("{path}/{endpoint}"));
    Ok(url.to_string())
}

pub fn workers_ai_base_url(base_url: &str) -> Result<Url, SettingsError> {
    let mut url = provider_url(base_url)?;
    let trimmed = url.path().trim_end_matches('/');
    let path = TRAILING_CHAT_RE.replace(trimmed, "").into_owned();
    if !WORKERS_PATH_RE.is_match(&path) {
        return Err(SettingsError::Validation(
            "Set WORKERS_AI_BASE_URL to https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID/ai/v1 with your actual 32-character account ID.".into(),
        ));
    }
    url.set_path(&path);
    Ok(url)
}

pub fn initialize_config(paths: &DataPaths) -> Result<PathBuf, SettingsError> {
    paths
        .ensure_dirs()
        .map_err(|e| SettingsError::Io(e.to_string()))?;
    for name in [
        "models.json",
        "pricing.json",
        "blocklist.json",
        "reasoning-effort.json",
    ] {
        paths
            .data_file(name)
            .map_err(|e| SettingsError::Io(e.to_string()))?;
    }
    if !paths.env_path.exists() {
        let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        let password =
            format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())[..32].to_string();
        let defaults = [
            ("PROVIDER_PRIORITY", "openai"),
            ("PROXY_PORT", "51000"),
            ("API_PORT", "51001"),
            ("AG_GATEWAY_HOST", "127.0.0.1"),
            ("AG_GATEWAY_REMOTE", "false"),
            ("AG_GATEWAY_TOKEN", token.as_str()),
            ("DASHBOARD_USER", "admin"),
            ("DASHBOARD_PASSWORD", password.as_str()),
            ("CONTEXT_STRIP_MODE", "passthrough"),
            ("COMPACTION_ENABLED", "true"),
            ("PROXY_RETRIES", "2"),
            ("PROXY_BACKOFF_MS", "500"),
            ("LOG_LEVEL", "info"),
            ("RATE_LIMIT_GLOBAL", "0"),
            ("RATE_LIMIT_PROVIDER", "0"),
            ("RATE_LIMIT_WINDOW_MS", "60000"),
        ];
        let body = defaults
            .iter()
            .map(|(k, v)| format!("{k}={v}"))
            .collect::<Vec<_>>()
            .join("\n")
            + "\n";
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&paths.env_path)
        {
            Ok(mut file) => {
                file.write_all(body.as_bytes())
                    .map_err(|e| SettingsError::Io(e.to_string()))?;
                set_private_file_mode(&paths.env_path);
            }
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(err) => return Err(SettingsError::Io(err.to_string())),
        }
    }
    Ok(paths.env_path.clone())
}

pub fn read_settings(paths: &DataPaths) -> Result<BTreeMap<String, String>, SettingsError> {
    let env_path = initialize_config(paths)?;
    let mut out = BTreeMap::new();
    let iter = dotenvy::from_path_iter(&env_path).map_err(|e| SettingsError::Io(e.to_string()))?;
    for item in iter {
        let (k, v) = item.map_err(|e| SettingsError::Io(e.to_string()))?;
        out.insert(k, v);
    }
    Ok(out)
}

pub fn write_settings(
    paths: &DataPaths,
    updates: &BTreeMap<String, String>,
) -> Result<(), SettingsError> {
    let mut current = read_settings(paths)?;
    for (key, value) in updates {
        if !UPPER_KEY_RE.is_match(key) || value.contains(['\r', '\n', '\0']) {
            return Err(SettingsError::Validation(
                "Settings must contain uppercase keys and single-line string values".into(),
            ));
        }
        if (key == "AG_GATEWAY_TOKEN" || key == "DASHBOARD_PASSWORD") && value.len() < 16 {
            return Err(SettingsError::Validation(format!(
                "{key} must contain at least 16 characters"
            )));
        }
        if key == "DASHBOARD_USER" && value.trim().is_empty() {
            return Err(SettingsError::Validation(
                "Dashboard username cannot be empty".into(),
            ));
        }
        if key == "COMPACTION_REASONING_EFFORT" {
            validate_compaction_effort(value)?;
        }
        current.insert(key.clone(), value.clone());
    }

    let effective_priority = current
        .get("PROVIDER_PRIORITY")
        .cloned()
        .or_else(|| env::var("PROVIDER_PRIORITY").ok())
        .unwrap_or_default();
    let workers_selected = effective_priority
        .split(',')
        .any(|id| id.trim().eq_ignore_ascii_case("workers-ai"));
    if workers_selected || updates.contains_key("WORKERS_AI_BASE_URL") {
        let candidate = current
            .get("WORKERS_AI_BASE_URL")
            .cloned()
            .or_else(|| env::var("WORKERS_AI_BASE_URL").ok())
            .unwrap_or_else(|| {
                "https://api.cloudflare.com/client/v4/accounts/ACCOUNT_ID/ai/v1".into()
            });
        workers_ai_base_url(&candidate)?;
    }

    let mut lines = Vec::with_capacity(current.len());
    for (k, v) in &current {
        let escaped = serde_json::to_string(v).map_err(|e| SettingsError::Io(e.to_string()))?;
        lines.push(format!("{k}={escaped}"));
    }
    let body = lines.join("\n") + "\n";
    let tmp = paths.env_path.with_extension("env.tmp");
    fs::write(&tmp, body.as_bytes()).map_err(|e| SettingsError::Io(e.to_string()))?;
    set_private_file_mode(&tmp);
    fs::rename(&tmp, &paths.env_path).map_err(|e| SettingsError::Io(e.to_string()))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_settings_endpoints_and_round_trips_env() {
        let dir = std::env::temp_dir().join(format!("agy-gw-settings-{}", Uuid::new_v4()));
        let paths = DataPaths::from_root(&dir);
        let initial = read_settings(&paths).unwrap();
        assert!(initial.get("AG_GATEWAY_TOKEN").unwrap().len() >= 16);
        assert!(initial.get("DASHBOARD_PASSWORD").unwrap().len() >= 16);

        let mut bad = BTreeMap::new();
        bad.insert("AG_GATEWAY_TOKEN".into(), "short".into());
        assert!(write_settings(&paths, &bad).is_err());

        let mut bad_workers = BTreeMap::new();
        bad_workers.insert(
            "WORKERS_AI_BASE_URL".into(),
            "https://api.cloudflare.com/client/v4/accounts/ACCOUNT_ID/ai/v1".into(),
        );
        assert!(write_settings(&paths, &bad_workers).is_err());

        let mut good = BTreeMap::new();
        good.insert("LOG_LEVEL".into(), "debug".into());
        write_settings(&paths, &good).unwrap();
        assert_eq!(
            read_settings(&paths)
                .unwrap()
                .get("LOG_LEVEL")
                .map(String::as_str),
            Some("debug")
        );

        assert_eq!(
            openai_endpoint("https://api.groq.com/openai/v1", "chat/completions").unwrap(),
            "https://api.groq.com/openai/v1/chat/completions"
        );
        assert_eq!(
            openai_endpoint("http://127.0.0.1:11434", "models").unwrap(),
            "http://127.0.0.1:11434/v1/models"
        );
        let _ = fs::remove_dir_all(&dir);
    }
}
