use std::io::{self, IsTerminal, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::{env, fs};

use serde_json::{Map, Value, json};

use crate::migrate::{detect_legacy_installations, migrate_installation};
use crate::paths::{KitPaths, find_repo_root, read_kit_version, write_atomic_restricted};

#[derive(Debug, Clone, Copy)]
pub struct ProviderPreset {
    pub id: &'static str,
    pub label: &'static str,
    pub api_format: &'static str,
    pub default_url: &'static str,
    pub key_required: bool,
}

/// Exact 15 providers from `packages/shared/src/providers.mjs:UNIFIED_PROVIDERS`.
pub const UNIFIED_PROVIDERS: &[ProviderPreset] = &[
    ProviderPreset { id: "openai", label: "OpenAI", api_format: "openai", default_url: "https://api.openai.com/v1/chat/completions", key_required: true },
    ProviderPreset { id: "anthropic", label: "Anthropic", api_format: "anthropic", default_url: "https://api.anthropic.com/v1/messages", key_required: true },
    ProviderPreset { id: "google", label: "Google Gemini", api_format: "google", default_url: "https://generativelanguage.googleapis.com/v1beta", key_required: true },
    ProviderPreset { id: "openrouter", label: "OpenRouter", api_format: "openai", default_url: "https://openrouter.ai/api/v1/chat/completions", key_required: true },
    ProviderPreset { id: "together", label: "Together AI", api_format: "openai", default_url: "https://api.together.ai/v1/chat/completions", key_required: true },
    ProviderPreset { id: "deepseek", label: "DeepSeek", api_format: "openai", default_url: "https://api.deepseek.com/v1/chat/completions", key_required: true },
    ProviderPreset { id: "fireworks", label: "Fireworks AI", api_format: "openai", default_url: "https://api.fireworks.ai/inference/v1/chat/completions", key_required: true },
    ProviderPreset { id: "groq", label: "Groq", api_format: "openai", default_url: "https://api.groq.com/openai/v1/chat/completions", key_required: true },
    ProviderPreset { id: "mistral", label: "Mistral AI", api_format: "openai", default_url: "https://api.mistral.ai/v1/chat/completions", key_required: true },
    ProviderPreset { id: "nvidia", label: "NVIDIA NIM", api_format: "openai", default_url: "https://integrate.api.nvidia.com/v1/chat/completions", key_required: true },
    ProviderPreset { id: "zen", label: "Zen (OpenCode)", api_format: "openai", default_url: "https://opencode.ai/zen/v1/chat/completions", key_required: false },
    ProviderPreset { id: "opencode-go", label: "OpenCode Go", api_format: "openai", default_url: "https://opencode.ai/inference/go/openai/v1/chat/completions", key_required: true },
    ProviderPreset { id: "xai", label: "xAI", api_format: "openai", default_url: "https://api.x.ai/v1/chat/completions", key_required: true },
    ProviderPreset { id: "ollama", label: "Ollama (Local)", api_format: "openai", default_url: "http://127.0.0.1:11434/v1/chat/completions", key_required: false },
    ProviderPreset { id: "vllm", label: "vLLM (Local)", api_format: "openai", default_url: "http://127.0.0.1:8000/v1/chat/completions", key_required: false },
];

const QUICK_IDS: &[&str] = &["openai", "anthropic", "google", "openrouter", "deepseek", "groq", "ollama"];

pub fn get_unified_provider(id: &str) -> Option<&'static ProviderPreset> {
    let key = id.trim().to_ascii_lowercase();
    UNIFIED_PROVIDERS.iter().find(|p| p.id == key)
}

pub fn mask_secret(secret: &str) -> String {
    let s = secret.trim();
    if s.is_empty() {
        return String::new();
    }
    if s.len() <= 8 {
        return "****".into();
    }
    format!("{}...{}", &s[..4], &s[s.len() - 4..])
}

fn parse_yes_no(answer: &str, default_val: bool) -> bool {
    match answer.trim().to_ascii_lowercase().as_str() {
        "" => default_val,
        "y" | "yes" | "1" | "true" => true,
        "n" | "no" | "0" | "false" => false,
        _ => default_val,
    }
}

fn prompt_line(question: &str) -> String {
    print!("{question}");
    let _ = io::stdout().flush();
    let mut buf = String::new();
    let _ = io::stdin().read_line(&mut buf);
    buf.trim().to_string()
}

#[derive(Debug, Clone)]
pub struct InitOpts {
    pub yes: bool,
    pub dry_run: bool,
    pub json: bool,
    pub skip_migrate: bool,
    pub skip_install: bool,
    pub home: Option<PathBuf>,
    pub state_dir: Option<PathBuf>,
    pub plugin: Option<bool>,
    pub patch: Option<bool>,
    pub gateway: Option<bool>,
    pub provider: String,
    pub api_key: String,
}

impl InitOpts {
    pub fn parse(args: &[String]) -> Self {
        let mut opts = Self {
            yes: false,
            dry_run: false,
            json: false,
            skip_migrate: false,
            skip_install: false,
            home: None,
            state_dir: None,
            plugin: None,
            patch: None,
            gateway: None,
            provider: String::new(),
            api_key: String::new(),
        };
        let mut i = 0;
        while i < args.len() {
            match args[i].as_str() {
                "--yes" | "-y" => opts.yes = true,
                "--dry-run" => opts.dry_run = true,
                "--json" => opts.json = true,
                "--skip-migrate" => opts.skip_migrate = true,
                "--skip-install" => opts.skip_install = true,
                "--all" => {
                    opts.plugin = Some(true);
                    opts.patch = Some(true);
                    opts.gateway = Some(true);
                }
                "--plugin" => opts.plugin = Some(true),
                "--no-plugin" => opts.plugin = Some(false),
                "--patch" => opts.patch = Some(true),
                "--no-patch" => opts.patch = Some(false),
                "--gateway" => opts.gateway = Some(true),
                "--no-gateway" => opts.gateway = Some(false),
                "--home" if i + 1 < args.len() => {
                    opts.home = Some(PathBuf::from(&args[i + 1]));
                    i += 1;
                }
                "--state-dir" if i + 1 < args.len() => {
                    opts.state_dir = Some(PathBuf::from(&args[i + 1]));
                    i += 1;
                }
                "--provider" if i + 1 < args.len() => {
                    opts.provider = args[i + 1].trim().to_ascii_lowercase();
                    i += 1;
                }
                "--api-key" if i + 1 < args.len() => {
                    opts.api_key = args[i + 1].trim().to_string();
                    i += 1;
                }
                _ => {}
            }
            i += 1;
        }
        opts
    }
}

pub fn run_init_wizard(args: &[String]) -> i32 {
    let mut opts = InitOpts::parse(args);
    let paths = match &opts.home {
        Some(h) => KitPaths::from_home(h, opts.state_dir.as_deref()),
        None => {
            let base = KitPaths::from_env();
            match &opts.state_dir {
                Some(sd) => base.with_state_dir(sd),
                None => base,
            }
        }
    };
    let interactive = !opts.yes && io::stdin().is_terminal();
    if !interactive {
        opts.yes = true;
    }
    let log = |line: &str| {
        if !opts.json {
            println!("{line}");
        }
    };

    let version = read_kit_version(None);
    log(&format!("agy-kit v{version} — Interactive Setup Wizard"));
    log("--------------------------------------------------");

    let detected = detect_legacy_installations(&paths);
    let pt_detected = detected["powertools"]["detected"].as_bool().unwrap_or(false);
    let am_detected = detected["addModel"]["detected"].as_bool().unwrap_or(false);
    let has_legacy = pt_detected || am_detected;

    let mut should_migrate = !opts.skip_migrate && has_legacy;
    if has_legacy && !opts.skip_migrate {
        let mut found = Vec::new();
        if pt_detected {
            found.push("agy-powertools");
        }
        if am_detected {
            found.push("antigravity-add-model");
        }
        log(&format!("[INFO] Legacy installation detected: {}", found.join(", ")));
        if interactive {
            let ans = prompt_line("Migrate legacy installation automatically? [Y/n]: ");
            should_migrate = parse_yes_no(&ans, true);
        }
    }

    let explicit_any = opts.plugin.is_some() || opts.patch.is_some() || opts.gateway.is_some();
    let mut sel_plugin = opts.plugin.unwrap_or(!explicit_any);
    let mut sel_patch = opts.patch.unwrap_or(!explicit_any);
    let mut sel_gateway = opts.gateway.unwrap_or(false);

    if interactive && !explicit_any {
        log("\nStep 1/3: Select modules to install");
        sel_plugin = parse_yes_no(&prompt_line("  Install Antigravity Plugin & Sidecar UI? [Y/n]: "), true);
        sel_patch = parse_yes_no(&prompt_line("  Install Electron app.asar & Language Server Patcher? [Y/n]: "), true);
        sel_gateway = parse_yes_no(&prompt_line("  Setup Model Routing Gateway & Dashboard? [y/N]: "), false);
    }

    let mut configured: Vec<Value> = Vec::new();
    if !opts.provider.is_empty() {
        let Some(preset) = get_unified_provider(&opts.provider) else {
            eprintln!("[ERROR] Unknown provider: {} — pass one of the 15 supported ids.", opts.provider);
            return 1;
        };
        let mut key = opts.api_key.clone();
        if key.is_empty() && preset.key_required && interactive {
            key = prompt_line(&format!("  API key for {} (leave blank to skip): ", preset.label));
        }
        let mut entry = Map::new();
        entry.insert("id".into(), json!(preset.id));
        entry.insert("name".into(), json!(preset.label));
        entry.insert("protocol".into(), json!(preset.api_format));
        entry.insert("baseUrl".into(), json!(preset.default_url));
        if !key.is_empty() {
            entry.insert("apiKey".into(), json!(key));
        }
        configured.push(Value::Object(entry));
    } else if interactive {
        log("\nStep 2/3: Configure AI provider & API key (optional)");
        let quick: Vec<&ProviderPreset> = QUICK_IDS.iter().filter_map(|id| get_unified_provider(id)).collect();
        for (i, p) in quick.iter().enumerate() {
            let suffix = if p.key_required { "" } else { " (no key required)" };
            log(&format!("  {}. {} [{}]{}", i + 1, p.label, p.id, suffix));
        }
        log("  0. Skip for now");
        let choice = prompt_line("  Choose provider number or id [0 to skip]: ");
        let preset = if choice.is_empty() || choice == "0" || choice.eq_ignore_ascii_case("skip") || choice.eq_ignore_ascii_case("none") {
            None
        } else if let Ok(idx) = choice.parse::<usize>()
            && idx >= 1
            && idx <= quick.len()
        {
            Some(quick[idx - 1])
        } else {
            get_unified_provider(&choice)
        };
        if let Some(p) = preset {
            let key = if p.key_required {
                prompt_line(&format!("  API key for {} (leave blank to skip): ", p.label))
            } else {
                String::new()
            };
            let mut entry = Map::new();
            entry.insert("id".into(), json!(p.id));
            entry.insert("name".into(), json!(p.label));
            entry.insert("protocol".into(), json!(p.api_format));
            entry.insert("baseUrl".into(), json!(p.default_url));
            if !key.is_empty() {
                entry.insert("apiKey".into(), json!(key));
            }
            configured.push(Value::Object(entry));
        }
    }

    log("\nStep 3/3: Applying setup");
    let migration = if should_migrate {
        match migrate_installation(&paths, opts.dry_run, false) {
            Ok(m) => {
                log(&format!(
                    "  [{}] migrate — powertools={}, addModel={}",
                    if opts.dry_run { "DRY-RUN" } else { "OK" },
                    m["powertools"]["detected"].as_bool().unwrap_or(false),
                    m["addModel"]["detected"].as_bool().unwrap_or(false)
                ));
                m
            }
            Err(err) => {
                eprintln!("[ERROR] migrate failed: {err}");
                return 1;
            }
        }
    } else {
        log("  [SKIP] migrate — no legacy installation to migrate");
        json!({ "skipped": true, "detected": has_legacy })
    };

    let mut config_saved = false;
    if !configured.is_empty() {
        let cfg_file = paths.plugin_data_dir.join("kit-config.json");
        let mut current = fs::read_to_string(&cfg_file)
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .filter(|v| v.is_object())
            .unwrap_or_else(|| json!({ "schema": 1, "providers": [] }));
        let mut providers = current
            .get("providers")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        for item in &configured {
            let id = item.get("id").and_then(|v| v.as_str()).unwrap_or("");
            if let Some(pos) = providers.iter().position(|p| p.get("id").and_then(|v| v.as_str()) == Some(id)) {
                if let (Some(existing), Some(inc)) = (providers[pos].as_object_mut(), item.as_object()) {
                    for (k, v) in inc {
                        existing.insert(k.clone(), v.clone());
                    }
                }
            } else {
                providers.push(item.clone());
            }
        }
        current["providers"] = Value::Array(providers);
        if !opts.dry_run {
            let text = format!("{}\n", serde_json::to_string_pretty(&current).unwrap());
            if let Err(err) = write_atomic_restricted(&cfg_file, &text) {
                eprintln!("[ERROR] Failed saving kit-config.json: {err}");
                return 1;
            }
            config_saved = true;
        }
        let labels: Vec<String> = configured
            .iter()
            .map(|p| {
                let id = p["id"].as_str().unwrap_or("");
                let k = p.get("apiKey").and_then(|v| v.as_str()).unwrap_or("");
                if k.is_empty() {
                    id.to_string()
                } else {
                    format!("{id} ({})", mask_secret(k))
                }
            })
            .collect();
        log(&format!(
            "  [{}] config — saved providers: {}",
            if opts.dry_run { "DRY-RUN" } else { "OK" },
            labels.join(", ")
        ));
    }

    let mut install_exit = 0i32;
    if !opts.dry_run && !opts.skip_install && (sel_plugin || sel_patch) {
        if let Some(root) = find_repo_root() {
            let node_bin = env::var("NODE").unwrap_or_else(|_| "node".into());
            if sel_plugin {
                let status = Command::new(&node_bin)
                    .arg(root.join("packages/plugin/scripts/install.mjs"))
                    .stdin(Stdio::inherit())
                    .stdout(Stdio::inherit())
                    .stderr(Stdio::inherit())
                    .status();
                if status.map(|s| s.code().unwrap_or(1)).unwrap_or(1) != 0 {
                    install_exit = 1;
                }
            }
            if install_exit == 0 && sel_patch {
                let status = Command::new(&node_bin)
                    .arg(root.join("packages/patcher/scripts/deploy.mjs"))
                    .stdin(Stdio::inherit())
                    .stdout(Stdio::inherit())
                    .stderr(Stdio::inherit())
                    .status();
                if status.map(|s| s.code().unwrap_or(1)).unwrap_or(1) != 0 {
                    install_exit = 1;
                }
            }
        } else {
            eprintln!("[WARNING] Could not locate repo root to run install scripts; rerun with --skip-install or from repo.");
        }
    } else if opts.dry_run {
        log(&format!(
            "  [DRY-RUN] install — plugin={sel_plugin}, patch={sel_patch}, gateway={sel_gateway}"
        ));
    }

    let payload = json!({
        "ok": install_exit == 0,
        "dryRun": opts.dry_run,
        "version": version,
        "modules": { "plugin": sel_plugin, "patch": sel_patch, "gateway": sel_gateway },
        "providers": configured.iter().map(|p| p["id"].as_str().unwrap_or("")).collect::<Vec<_>>(),
        "configSaved": config_saved,
        "migration": migration,
    });
    if opts.json {
        println!("{}", serde_json::to_string_pretty(&payload).unwrap());
    }
    install_exit
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn has_exact_15_unified_providers_and_masks_secrets() {
        assert_eq!(UNIFIED_PROVIDERS.len(), 15);
        assert!(get_unified_provider("opencode-go").is_some());
        assert_eq!(mask_secret("sk-1234567890abcd"), "sk-1...abcd");
        assert_eq!(mask_secret("short"), "****");
    }
}
