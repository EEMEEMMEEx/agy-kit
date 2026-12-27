mod backup;
mod doctor;
mod init;
mod migrate;
mod paths;
mod updater;

use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;

use clap::{Parser, Subcommand};
use serde_json::{Value, json};

use crate::backup::{ExportOptions, ImportOptions, default_backup_file_name, export_backup, import_backup};
use crate::doctor::run_doctor;
use crate::init::run_init_wizard;
use crate::migrate::migrate_installation;
use crate::paths::{KitPaths, find_node_cli, is_lock_active, read_kit_version};
use crate::updater::{UpdateApplyOpts, apply_kit_update};

#[derive(Parser)]
#[command(
    name = "agy-kit",
    version = env!("CARGO_PKG_VERSION"),
    about = "Unified Antigravity Toolkit (Rust CLI front door)"
)]
struct Cli {
    #[command(subcommand)]
    command: Option<Commands>,
}

#[derive(Subcommand)]
enum Commands {
    /// Manage Antigravity plugin & sidecar
    Plugin {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Manage app.asar & language server patch
    Patch {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Export or import agy-kit configs across machines
    Backup {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Migrate existing agy-powertools or antigravity-add-model installs
    Migrate {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Run health diagnostics across plugin, settings, ledger, and local services
    Doctor {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Check, prepare, or apply agy-kit updates
    Update {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Interactive setup wizard
    Init {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Pass through remaining commands to Node CLI
    #[command(external_subcommand)]
    External(Vec<String>),
}

fn delegate_to_node(node_cli: &Path, args: &[String]) -> i32 {
    let node_bin = env::var("NODE").unwrap_or_else(|_| "node".into());
    let status = std::process::Command::new(node_bin)
        .arg(node_cli)
        .args(args)
        .env("AGY_USE_NODE_CLI", "1")
        .stdin(Stdio::inherit())
        .stdout(Stdio::inherit())
        .stderr(Stdio::inherit())
        .status();
    match status {
        Ok(s) => s.code().unwrap_or(1),
        Err(err) => {
            eprintln!("[ERROR] Failed to run Node agy-kit CLI: {err}");
            1
        }
    }
}

fn handle_plugin_status(paths: &KitPaths) -> i32 {
    let status = json!({
        "kitInstalled": paths.plugin_dir.join("plugin.json").is_file(),
        "legacyPowertoolsInstalled": paths.legacy_powertools_dir.join("plugin.json").is_file(),
        "devToolsPortFileExists": paths.dev_tools_port_file().is_file(),
        "patchLockActive": is_lock_active(&paths.patch_lock_file),
    });
    println!("{}", serde_json::to_string_pretty(&status).unwrap());
    0
}

fn format_ledger_entry(ver: &str, entry: &Value) -> String {
    let verdict = entry.get("verdict").and_then(|v| v.as_str()).unwrap_or("unknown");
    let anchors = entry.get("anchors").and_then(|v| v.as_str()).unwrap_or("");
    let sha = entry
        .get("archiveSha256")
        .and_then(|v| v.as_str())
        .map(|s| &s[..s.len().min(12)])
        .unwrap_or("");
    let source = entry.get("source").and_then(|v| v.as_str()).unwrap_or("");
    let mut parts = vec![format!("{ver} [{verdict}]")];
    if !anchors.is_empty() {
        parts.push(format!("anchors={anchors}"));
    }
    if !sha.is_empty() {
        parts.push(format!("sha={sha}"));
    }
    if !source.is_empty() {
        parts.push(format!("source={source}"));
    }
    parts.join(" ")
}

fn handle_patch_compat(paths: &KitPaths, args: &[String]) -> i32 {
    let action = args.first().map(String::as_str).unwrap_or("show");
    if action != "show" && action != "export" {
        eprintln!("Usage: agy-kit patch compat <show|export> [--version VER] [--state-home PATH] [--json]");
        return 1;
    }
    let mut state_root = paths.patcher_state_home.clone();
    let mut version: Option<&str> = None;
    let mut json_out = action == "export";
    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--state-home" if i + 1 < args.len() => {
                state_root = PathBuf::from(&args[i + 1]);
                i += 2;
            }
            "--version" if i + 1 < args.len() => {
                version = Some(&args[i + 1]);
                i += 2;
            }
            "--json" => {
                json_out = true;
                i += 1;
            }
            _ => i += 1,
        }
    }
    let ledger_file = state_root.join("compatibility-ledger.json");
    let mut warning: Option<String> = None;
    let parsed: Value = if !ledger_file.is_file() {
        json!({ "schema": 1, "entries": {} })
    } else {
        match fs::read_to_string(&ledger_file) {
            Ok(raw) => match serde_json::from_str::<Value>(&raw) {
                Ok(v) => v,
                Err(err) => {
                    warning = Some(format!("Malformed compatibility ledger: {err}"));
                    json!({ "schema": 1, "entries": {} })
                }
            },
            Err(err) => {
                warning = Some(format!("Failed reading compatibility ledger: {err}"));
                json!({ "schema": 1, "entries": {} })
            }
        }
    };
    let entries = parsed
        .get("entries")
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();
    let filtered: serde_json::Map<String, Value> = match version {
        Some(v) => entries.into_iter().filter(|(k, _)| k == v).collect(),
        None => entries,
    };
    if json_out {
        println!(
            "{}",
            serde_json::to_string_pretty(&json!({
                "path": ledger_file.to_string_lossy(),
                "warning": warning,
                "entries": filtered,
            }))
            .unwrap()
        );
        return 0;
    }
    println!("Compatibility ledger: {}", ledger_file.to_string_lossy());
    if let Some(w) = warning {
        println!("[WARNING] {w}");
    }
    if filtered.is_empty() {
        match version {
            Some(v) => println!("No local verification record for version {v}."),
            None => println!("No local verification records yet."),
        }
        return 0;
    }
    for (ver, entry) in filtered {
        println!("  - {}", format_ledger_entry(&ver, &entry));
    }
    0
}

fn handle_backup(default_paths: &KitPaths, args: &[String]) -> i32 {
    let Some(sub) = args.first().map(String::as_str) else {
        eprintln!("Usage: agy-kit backup <export|import> [file] [--redact] [--encrypt] [--passphrase PW] [--dry-run] [--overwrite-redacted] [--no-backup] [--home PATH] [--json]");
        return 1;
    };
    let mut file_path: Option<PathBuf> = None;
    let mut redact = false;
    let mut encrypt = false;
    let mut passphrase = String::new();
    let mut dry_run = false;
    let mut overwrite_redacted = false;
    let mut no_backup = false;
    let mut json_out = false;
    let mut home_override: Option<PathBuf> = None;

    let mut i = 1;
    while i < args.len() {
        let arg = args[i].as_str();
        if let Some(pw) = arg.strip_prefix("--passphrase=") {
            passphrase = pw.to_string();
        } else {
            match arg {
                "--file" | "--output" | "-o" if i + 1 < args.len() => {
                    file_path = Some(PathBuf::from(&args[i + 1]));
                    i += 1;
                }
                "--passphrase" if i + 1 < args.len() => {
                    passphrase = args[i + 1].clone();
                    i += 1;
                }
                "--home" if i + 1 < args.len() => {
                    home_override = Some(PathBuf::from(&args[i + 1]));
                    i += 1;
                }
                "--redact" => redact = true,
                "--encrypt" => encrypt = true,
                "--dry-run" => dry_run = true,
                "--overwrite-redacted" => overwrite_redacted = true,
                "--no-backup" => no_backup = true,
                "--json" => json_out = true,
                s if !s.starts_with('-') && file_path.is_none() => {
                    file_path = Some(PathBuf::from(s));
                }
                _ => {}
            }
        }
        i += 1;
    }

    let paths = match &home_override {
        Some(h) => KitPaths::from_home(h, None),
        None => default_paths.clone(),
    };

    let res = match sub {
        "export" => {
            let target = file_path.unwrap_or_else(|| PathBuf::from(default_backup_file_name()));
            export_backup(&paths, &target, &ExportOptions { redact, encrypt, passphrase })
        }
        "import" => {
            let target = match file_path {
                Some(p) => p,
                None => {
                    eprintln!("[ERROR] Input backup file path is required: agy-kit backup import <file>");
                    return 1;
                }
            };
            import_backup(&paths, &target, &ImportOptions { passphrase, dry_run, overwrite_redacted, no_backup })
        }
        _ => {
            eprintln!("Usage: agy-kit backup <export|import> [file] [--redact] [--encrypt] [--passphrase PW] [--dry-run] [--overwrite-redacted] [--no-backup] [--home PATH] [--json]");
            return 1;
        }
    };

    match res {
        Ok(val) => {
            if json_out {
                println!("{}", serde_json::to_string_pretty(&val).unwrap());
            } else if sub == "export" {
                println!(
                    "[OK] Exported {} file(s) [mode={}] to {}",
                    val["included"].as_array().map(|a| a.len()).unwrap_or(0),
                    val["mode"].as_str().unwrap_or("plain"),
                    val["outputFile"].as_str().unwrap_or("")
                );
                let redacted_count = val["redactedCount"].as_u64().unwrap_or(0);
                if redacted_count > 0 {
                    println!("[INFO] Redacted {redacted_count} secret value(s) using __REDACTED__.");
                }
            } else {
                let prefix = if dry_run { "[DRY-RUN] " } else { "[OK] " };
                println!(
                    "{prefix}Restored {} file(s) [mode={}] from {}",
                    val["restored"].as_array().map(|a| a.len()).unwrap_or(0),
                    val["mode"].as_str().unwrap_or("plain"),
                    val["inputFile"].as_str().unwrap_or("")
                );
                let skipped = val["skipped"].as_array().map(|a| a.len()).unwrap_or(0);
                if skipped > 0 {
                    println!("[INFO] Skipped {skipped} unknown archive entry/entries.");
                }
            }
            0
        }
        Err(err) => {
            if json_out {
                println!("{}", serde_json::to_string_pretty(&json!({ "ok": false, "error": err })).unwrap());
            } else {
                eprintln!("[ERROR] {err}");
            }
            1
        }
    }
}

fn handle_migrate(default_paths: &KitPaths, args: &[String]) -> i32 {
    let mut dry_run = false;
    let mut force = false;
    let mut json_out = false;
    let mut home_override: Option<PathBuf> = None;
    let mut state_override: Option<PathBuf> = None;
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--dry-run" => dry_run = true,
            "--force" => force = true,
            "--json" => json_out = true,
            "--home" if i + 1 < args.len() => {
                home_override = Some(PathBuf::from(&args[i + 1]));
                i += 1;
            }
            "--state-dir" if i + 1 < args.len() => {
                state_override = Some(PathBuf::from(&args[i + 1]));
                i += 1;
            }
            _ => {}
        }
        i += 1;
    }
    let paths = match &home_override {
        Some(h) => KitPaths::from_home(h, state_override.as_deref()),
        None => match &state_override {
            Some(sd) => default_paths.clone().with_state_dir(sd),
            None => default_paths.clone(),
        },
    };
    match migrate_installation(&paths, dry_run, force) {
        Ok(val) => {
            if json_out {
                println!("{}", serde_json::to_string_pretty(&val).unwrap());
            } else if val["nothingToMigrate"].as_bool().unwrap_or(false) {
                println!("[INFO] Nothing to migrate — no legacy agy-powertools or antigravity-add-model data found.");
            } else {
                let prefix = if dry_run { "[DRY-RUN] " } else { "[OK] " };
                println!(
                    "{prefix}Migration complete — powertools(copied={}, skipped={}, configUpdated={}), addModel(preservedInPlace={})",
                    val["powertools"]["copied"].as_u64().unwrap_or(0),
                    val["powertools"]["skipped"].as_u64().unwrap_or(0),
                    val["powertools"]["configUpdated"].as_bool().unwrap_or(false),
                    val["addModel"]["preservedInPlace"].as_bool().unwrap_or(false),
                );
            }
            0
        }
        Err(err) => {
            eprintln!("[ERROR] {err}");
            1
        }
    }
}

fn handle_update(paths: &KitPaths, args: &[String], raw_args: &[String]) -> i32 {
    let sub = args.first().map(String::as_str).unwrap_or("");
    if sub == "apply" {
        let opts = UpdateApplyOpts::parse(&args[1..]);
        let (code, result) = apply_kit_update(paths, &opts, None);
        if opts.json {
            println!("{}", serde_json::to_string_pretty(&result).unwrap());
        } else {
            let prefix = if opts.dry_run { "[DRY-RUN] " } else { "" };
            let steps = result["steps"]
                .as_array()
                .map(|arr| {
                    arr.iter()
                        .map(|s| format!("{}:{}", s["id"].as_str().unwrap_or(""), s["status"].as_str().unwrap_or("")))
                        .collect::<Vec<_>>()
                        .join(" -> ")
                })
                .unwrap_or_default();
            if result["ok"].as_bool().unwrap_or(false) {
                println!("{prefix}[OK] agy-kit update apply: {steps}");
            } else {
                eprintln!(
                    "{prefix}[ERROR] agy-kit update apply failed at {}: {steps}",
                    result["failedStep"].as_str().unwrap_or("unknown")
                );
            }
        }
        return code;
    }
    if sub == "check" || sub == "prepare" {
        if let Some(node_cli) = find_node_cli() {
            return delegate_to_node(&node_cli, raw_args);
        }
        eprintln!("[ERROR] Could not locate packages/cli/bin/agy-kit.mjs for `update {sub}`.");
        return 1;
    }
    eprintln!("Usage: agy-kit update <check|prepare|apply> [args...]");
    1
}

fn main() {
    let raw_args: Vec<String> = env::args().skip(1).collect();
    if env::var("AGY_USE_NODE_CLI").as_deref() == Ok("1") {
        if let Some(node_cli) = find_node_cli() {
            std::process::exit(delegate_to_node(&node_cli, &raw_args));
        }
        eprintln!("[ERROR] Could not locate packages/cli/bin/agy-kit.mjs");
        std::process::exit(1);
    }

    if raw_args.len() == 1 && matches!(raw_args[0].as_str(), "-v" | "--version" | "version") {
        println!("agy-kit v{}", read_kit_version(None));
        return;
    }

    let cli = Cli::parse();
    let paths = KitPaths::from_env();
    let code = match cli.command {
        Some(Commands::Plugin { ref args })
            if args.first().map(String::as_str) == Some("status") =>
        {
            handle_plugin_status(&paths)
        }
        Some(Commands::Patch { ref args })
            if args.first().map(String::as_str) == Some("compat") =>
        {
            handle_patch_compat(&paths, &args[1..])
        }
        Some(Commands::Backup { ref args }) => handle_backup(&paths, args),
        Some(Commands::Migrate { ref args }) => handle_migrate(&paths, args),
        Some(Commands::Doctor { ref args }) => {
            if args.iter().any(|a| a == "--repair") {
                if let Some(node_cli) = find_node_cli() {
                    delegate_to_node(&node_cli, &raw_args)
                } else {
                    eprintln!("[ERROR] Could not locate packages/cli/bin/agy-kit.mjs for `doctor --repair`.");
                    1
                }
            } else {
                let json_out = args.iter().any(|a| a == "--json");
                let check_services = !args.iter().any(|a| a == "--no-services");
                run_doctor(&paths, json_out, check_services).0
            }
        }
        Some(Commands::Update { ref args }) => handle_update(&paths, args, &raw_args),
        Some(Commands::Init { ref args }) => run_init_wizard(args),
        Some(Commands::External(ref args)) => {
            if let Some(node_cli) = find_node_cli() {
                delegate_to_node(&node_cli, args)
            } else {
                eprintln!("[ERROR] Could not locate packages/cli/bin/agy-kit.mjs");
                1
            }
        }
        _ => {
            if let Some(node_cli) = find_node_cli() {
                delegate_to_node(&node_cli, &raw_args)
            } else {
                eprintln!("[ERROR] Could not locate packages/cli/bin/agy-kit.mjs");
                1
            }
        }
    };
    std::process::exit(code);
}
