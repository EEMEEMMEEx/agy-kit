use std::collections::BTreeMap;
use std::env;
use std::fs::{self, OpenOptions};
use std::io::{self, BufRead, IsTerminal, Write};
use std::process::{Command, Stdio};
use std::time::Duration;

use serde_json::{Map, Value, json};

use crate::data_paths::DataPaths;
use crate::engine::default_base_url_for_provider;
use crate::settings::{read_settings, write_settings};

const BUILTIN_PROVIDER_IDS: &[&str] = &[
    "openai",
    "anthropic",
    "google",
    "openrouter",
    "together",
    "huggingface",
    "sambanova",
    "siliconflow",
    "novita",
    "dashscope",
    "deepseek",
    "kimi",
    "fireworks",
    "groq",
    "mistral",
    "codestral",
    "cerebras",
    "nvidia",
    "ollama",
    "vllm",
    "lmstudio",
    "opencode-go",
    "zen",
    "workers-ai",
];

pub fn builtin_provider_env_keys(id: &str) -> Option<(String, String)> {
    if !BUILTIN_PROVIDER_IDS.contains(&id) {
        return None;
    }
    let is_local = matches!(id, "ollama" | "vllm" | "lmstudio");
    let upper = id.to_ascii_uppercase().replace('-', "_");
    let api_key_env = if is_local {
        String::new()
    } else {
        format!("{upper}_API_KEY")
    };
    let base_url_env = if id == "zen" {
        "OPENCODE_BASE_URL".to_string()
    } else {
        format!("{upper}_BASE_URL")
    };
    Some((api_key_env, base_url_env))
}

pub fn gateway_address(paths: &DataPaths, settings: &BTreeMap<String, String>) -> String {
    let mut port = settings
        .get("PROXY_PORT")
        .filter(|v| !v.is_empty())
        .cloned()
        .unwrap_or_else(|| "51000".to_string());
    let mut host = settings
        .get("AG_GATEWAY_HOST")
        .filter(|v| !v.is_empty())
        .cloned()
        .unwrap_or_else(|| "127.0.0.1".to_string());

    if let Ok(raw) = fs::read_to_string(&paths.runtime_path)
        && let Ok(val) = serde_json::from_str::<Value>(&raw)
    {
        if let Some(p) = val.get("generationPort").and_then(|v| v.as_u64()) {
            port = p.to_string();
        }
        if let Some(h) = val.get("host").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
            host = h.to_string();
        }
    }

    if host == "0.0.0.0" {
        host = "127.0.0.1".to_string();
    } else if host == "::" {
        host = "::1".to_string();
    }

    let formatted_host = if host.contains(':') {
        format!("[{host}]")
    } else {
        host
    };
    format!("http://{formatted_host}:{port}")
}

pub fn mask_settings_map(settings: &BTreeMap<String, String>) -> Value {
    let mut out = Map::new();
    for (k, v) in settings {
        let upper = k.to_ascii_uppercase();
        let is_secret =
            upper.contains("KEY") || upper.contains("TOKEN") || upper.contains("PASSWORD");
        let val = if is_secret && !v.is_empty() {
            "********".to_string()
        } else {
            v.clone()
        };
        out.insert(k.clone(), json!(val));
    }
    Value::Object(out)
}

pub async fn check_health(client: &reqwest::Client, base_url: &str) -> Result<Value, String> {
    let url = format!("{base_url}/health");
    let resp = client
        .get(&url)
        .timeout(Duration::from_millis(1500))
        .send()
        .await
        .map_err(|e| format!("Health request failed: {e}"))?;
    let text = resp
        .text()
        .await
        .map_err(|e| format!("Invalid health response: {e}"))?;
    let val: Value =
        serde_json::from_str(&text).map_err(|e| format!("Invalid health JSON: {e}"))?;
    if val.get("service").and_then(|v| v.as_str()) != Some("agy-kit-gateway") {
        return Err("The port belongs to another service".to_string());
    }
    Ok(val)
}

fn prompt_line(prompt: &str) -> io::Result<String> {
    let mut stdout = io::stdout();
    stdout.write_all(prompt.as_bytes())?;
    stdout.flush()?;
    let mut line = String::new();
    io::stdin().lock().read_line(&mut line)?;
    Ok(line.trim().to_string())
}

pub fn run_setup(paths: &DataPaths, non_interactive: bool) -> Result<(), String> {
    let settings = read_settings(paths).map_err(|e| e.to_string())?;
    if !non_interactive && io::stdin().is_terminal() {
        let default_provider = settings
            .get("PROVIDER_PRIORITY")
            .and_then(|v| v.split(',').next())
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .unwrap_or("openai")
            .to_string();
        let list = BUILTIN_PROVIDER_IDS.join("/");
        let entered = prompt_line(&format!("Provider ({list}): ")).map_err(|e| e.to_string())?;
        let provider = if entered.is_empty() {
            default_provider
        } else {
            entered
        };
        let Some((api_key_env, base_url_env)) = builtin_provider_env_keys(&provider) else {
            return Err("Select a provider from the supported list".to_string());
        };
        let key = prompt_line("Provider API key (empty keeps current; local services need none): ")
            .map_err(|e| e.to_string())?;
        let mut updates = BTreeMap::new();
        updates.insert("PROVIDER_PRIORITY".to_string(), provider.clone());
        if !key.is_empty() && !api_key_env.is_empty() {
            updates.insert(api_key_env, key);
        }
        if provider == "workers-ai" {
            let base = prompt_line(
                "Workers AI base URL (https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID/ai/v1; empty keeps current): ",
            )
            .map_err(|e| e.to_string())?;
            if !base.is_empty() {
                updates.insert(base_url_env, base);
            }
        } else if default_base_url_for_provider(&provider).is_empty() {
            let base = prompt_line("Provider base URL (empty keeps current): ")
                .map_err(|e| e.to_string())?;
            if !base.is_empty() {
                updates.insert(base_url_env, base);
            }
        }
        write_settings(paths, &updates).map_err(|e| e.to_string())?;
    }

    let active = read_settings(paths).map_err(|e| e.to_string())?;
    let api_port = active
        .get("API_PORT")
        .filter(|v| !v.is_empty())
        .map(String::as_str)
        .unwrap_or("51001");
    let dash_user = active
        .get("DASHBOARD_USER")
        .map(String::as_str)
        .unwrap_or("admin");
    let pass_state = if active
        .get("DASHBOARD_PASSWORD")
        .is_some_and(|v| !v.is_empty())
    {
        "[set]"
    } else {
        "[not set]"
    };
    let token_state = if active
        .get("AG_GATEWAY_TOKEN")
        .is_some_and(|v| !v.is_empty())
    {
        "[set]"
    } else {
        "[not set]"
    };
    println!(
        "Config: {}\nDashboard: http://127.0.0.1:{api_port}\nUsername: {dash_user}\nPassword: {pass_state}\nGateway token: {token_state}",
        paths.env_path.display()
    );
    println!("Start the gateway, then configure model routes in the dashboard.");
    Ok(())
}

pub fn run_config(paths: &DataPaths, args: &[String]) -> Result<(), String> {
    let settings = read_settings(paths).map_err(|e| e.to_string())?;
    match args.first().map(String::as_str) {
        Some("set") => {
            let (Some(key), Some(val)) = (args.get(1), args.get(2)) else {
                return Err("Usage: config set KEY VALUE".to_string());
            };
            let mut updates = BTreeMap::new();
            updates.insert(key.clone(), val.clone());
            write_settings(paths, &updates).map_err(|e| e.to_string())?;
            println!("Saved. Restart or use dashboard Reload to apply.");
            Ok(())
        }
        Some("get") => {
            let key = args.get(1).map(String::as_str).unwrap_or("");
            println!("{}", settings.get(key).map(String::as_str).unwrap_or(""));
            Ok(())
        }
        _ => {
            let masked = serde_json::to_string_pretty(&mask_settings_map(&settings))
                .map_err(|e| e.to_string())?;
            println!("{masked}");
            Ok(())
        }
    }
}

pub async fn run_status(paths: &DataPaths) -> i32 {
    let settings = match read_settings(paths) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("Failed to read settings: {e}");
            return 1;
        }
    };
    let client = match reqwest::Client::builder().build() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("Failed to build HTTP client: {e}");
            return 1;
        }
    };
    let base = gateway_address(paths, &settings);
    match check_health(&client, &base).await {
        Ok(val) => {
            println!(
                "{}",
                serde_json::to_string_pretty(&val).unwrap_or_else(|_| val.to_string())
            );
            0
        }
        Err(_) => {
            println!("Gateway is stopped.");
            1
        }
    }
}

pub async fn run_stop(paths: &DataPaths) -> Result<(), String> {
    let settings = read_settings(paths).map_err(|e| e.to_string())?;
    let client = reqwest::Client::builder()
        .build()
        .map_err(|e| e.to_string())?;
    let base = gateway_address(paths, &settings);
    if check_health(&client, &base).await.is_err() {
        println!("Gateway is already stopped.");
        return Ok(());
    }
    let token = env::var("AG_GATEWAY_TOKEN")
        .ok()
        .filter(|v| !v.is_empty())
        .or_else(|| settings.get("AG_GATEWAY_TOKEN").cloned())
        .unwrap_or_default();
    let resp = client
        .post(format!("{base}/admin/shutdown"))
        .header("Authorization", format!("Bearer {token}"))
        .timeout(Duration::from_secs(5))
        .send()
        .await
        .map_err(|e| format!("Stop request failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Stop rejected (HTTP {})", resp.status().as_u16()));
    }
    println!("Gateway shutdown requested.");
    Ok(())
}

pub fn run_logs(paths: &DataPaths, list_only: bool) -> Result<(), String> {
    let mut files: Vec<String> = fs::read_dir(&paths.logs_dir)
        .ok()
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|name| name.ends_with(".log"))
        .collect();
    files.sort();

    if list_only {
        println!("{}", files.join("\n"));
        return Ok(());
    }
    let Some(latest) = files.last() else {
        println!("No gateway logs yet.");
        return Ok(());
    };
    let content = fs::read_to_string(paths.logs_dir.join(latest)).map_err(|e| e.to_string())?;
    let lines: Vec<&str> = content.split('\n').collect();
    let start = lines.len().saturating_sub(100);
    println!("{}", lines[start..].join("\n"));
    Ok(())
}

pub async fn run_start_detached(paths: &DataPaths) -> Result<(), String> {
    let settings = read_settings(paths).map_err(|e| e.to_string())?;
    let client = reqwest::Client::builder()
        .build()
        .map_err(|e| e.to_string())?;
    let base = gateway_address(paths, &settings);
    if check_health(&client, &base).await.is_ok() {
        println!("Gateway is already running.");
        return Ok(());
    }
    paths.ensure_dirs().map_err(|e| e.to_string())?;
    let log_path = paths.logs_dir.join("gateway-service.log");
    let log_out = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
        .map_err(|e| format!("Failed to open log file: {e}"))?;
    let log_err = log_out.try_clone().map_err(|e| e.to_string())?;
    let exe = env::current_exe().map_err(|e| format!("Failed to resolve current exe: {e}"))?;
    let mut cmd = Command::new(exe);
    cmd.arg("serve")
        .stdin(Stdio::null())
        .stdout(Stdio::from(log_out))
        .stderr(Stdio::from(log_err));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(DETACHED_PROCESS | CREATE_NO_WINDOW);
    }
    let _child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn gateway service: {e}"))?;

    for _ in 0..40 {
        let fresh_settings = read_settings(paths).unwrap_or_else(|_| settings.clone());
        let addr = gateway_address(paths, &fresh_settings);
        if check_health(&client, &addr).await.is_ok() {
            let api_port = fresh_settings
                .get("API_PORT")
                .filter(|v| !v.is_empty())
                .map(String::as_str)
                .unwrap_or("51001");
            println!(
                "Gateway started. Dashboard: http://127.0.0.1:{api_port}. Login details: gateway setup --non-interactive"
            );
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    Err("Gateway did not become ready; inspect gateway logs.".to_string())
}

pub fn print_help(paths: &DataPaths) {
    println!(
        "Antigravity model gateway\nCommands: setup [--non-interactive], start [--foreground], serve, stop, status, health, config [get KEY | set KEY VALUE], logs [list]\nAll data is isolated in {}",
        paths.user_data_dir.display()
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn resolves_gateway_address_and_masks_secrets() {
        let dir = std::env::temp_dir().join(format!("agy-gw-cli-{}", Uuid::new_v4()));
        let paths = DataPaths::from_root(&dir);
        fs::create_dir_all(&dir).unwrap();

        let mut settings = BTreeMap::new();
        settings.insert("PROXY_PORT".into(), "52000".into());
        settings.insert("AG_GATEWAY_HOST".into(), "0.0.0.0".into());
        assert_eq!(gateway_address(&paths, &settings), "http://127.0.0.1:52000");

        settings.insert("AG_GATEWAY_HOST".into(), "::".into());
        assert_eq!(gateway_address(&paths, &settings), "http://[::1]:52000");

        fs::write(
            &paths.runtime_path,
            r#"{"generationPort":53123,"host":"127.0.0.1"}"#,
        )
        .unwrap();
        assert_eq!(gateway_address(&paths, &settings), "http://127.0.0.1:53123");

        settings.insert("OPENAI_API_KEY".into(), "sk-secret".into());
        settings.insert("DASHBOARD_PASSWORD".into(), "pass-123456789012".into());
        settings.insert("AG_GATEWAY_TOKEN".into(), "".into());
        let masked = mask_settings_map(&settings);
        assert_eq!(masked["OPENAI_API_KEY"], "********");
        assert_eq!(masked["DASHBOARD_PASSWORD"], "********");
        assert_eq!(masked["AG_GATEWAY_TOKEN"], "");
        assert_eq!(masked["PROXY_PORT"], "52000");

        assert_eq!(
            builtin_provider_env_keys("zen"),
            Some(("ZEN_API_KEY".into(), "OPENCODE_BASE_URL".into()))
        );
        assert_eq!(
            builtin_provider_env_keys("ollama"),
            Some(("".into(), "OLLAMA_BASE_URL".into()))
        );
        assert!(builtin_provider_env_keys("nonexistent").is_none());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn config_and_logs_round_trip_without_node() {
        let dir = std::env::temp_dir().join(format!("agy-gw-cli-ops-{}", Uuid::new_v4()));
        let paths = DataPaths::from_root(&dir);
        run_config(
            &paths,
            &["set".into(), "LOG_LEVEL".into(), "debug".into()],
        )
        .unwrap();
        assert_eq!(
            read_settings(&paths)
                .unwrap()
                .get("LOG_LEVEL")
                .map(String::as_str),
            Some("debug")
        );
        run_config(&paths, &["get".into(), "LOG_LEVEL".into()]).unwrap();
        run_config(&paths, &[]).unwrap();
        run_logs(&paths, false).unwrap();

        fs::create_dir_all(&paths.logs_dir).unwrap();
        let lines: Vec<String> = (1..=120).map(|i| format!("line-{i}")).collect();
        fs::write(
            paths.logs_dir.join("gateway-service.log"),
            lines.join("\n"),
        )
        .unwrap();
        run_logs(&paths, true).unwrap();
        run_logs(&paths, false).unwrap();

        let _ = fs::remove_dir_all(&dir);
    }
}
