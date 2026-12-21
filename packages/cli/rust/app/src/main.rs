mod backup;
mod migrate;
mod paths;

use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;

use clap::{Parser, Subcommand};
use serde_json::{Value, json};

use crate::backup::{export_backup, import_backup};
use crate::migrate::detect_legacy_installations;
use crate::paths::{KitPaths, is_lock_active};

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
    /// Pass through remaining commands to Node CLI
    #[command(external_subcommand)]
    External(Vec<String>),
}

fn find_node_cli() -> Option<PathBuf> {
    if let Ok(explicit) = env::var("AGY_KIT_NODE_CLI") {
        let p = PathBuf::from(explicit);
        if p.is_file() {
            return Some(p);
        }
    }
    let exe_dir = env::current_exe().ok()?.parent()?.to_path_buf();
    let candidates = [
        exe_dir.join("../../bin/agy-kit.mjs"),
        exe_dir.join("../../../bin/agy-kit.mjs"),
        PathBuf::from("packages/cli/bin/agy-kit.mjs"),
    ];
    candidates.into_iter().find(|p| p.is_file())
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
            eprintln!("Failed to run Node agy-kit CLI: {err}");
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

fn handle_patch_compat(paths: &KitPaths, args: &[String]) -> i32 {
    let action = args.first().map(String::as_str).unwrap_or("show");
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
    let raw =
        fs::read_to_string(&ledger_file).unwrap_or_else(|_| r#"{"schema":1,"entries":{}}"#.into());
    let parsed: Value =
        serde_json::from_str(&raw).unwrap_or_else(|_| json!({ "schema": 1, "entries": {} }));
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
                "entries": filtered
            }))
            .unwrap()
        );
        return 0;
    }
    println!("Compatibility ledger: {}", ledger_file.to_string_lossy());
    if filtered.is_empty() {
        match version {
            Some(v) => println!("No local verification record for version {v}."),
            None => println!("No local verification records yet."),
        }
        return 0;
    }
    for (ver, entry) in filtered {
        let verdict = entry
            .get("verdict")
            .and_then(|v| v.as_str())
            .unwrap_or("unknown");
        println!("  - {ver}: {verdict}");
    }
    0
}

fn handle_backup(paths: &KitPaths, args: &[String]) -> Option<i32> {
    let sub = args.first().map(String::as_str)?;
    let mut file_path: Option<PathBuf> = None;
    let mut include_secrets = false;
    let mut dry_run = false;
    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--file" | "--output" | "-o" if i + 1 < args.len() => {
                file_path = Some(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            "--passphrase" => return None, // delegate encrypted backups to Node scrypt/AES-GCM
            "--include-secrets" => {
                include_secrets = true;
                i += 1;
            }
            "--dry-run" => {
                dry_run = true;
                i += 1;
            }
            _ => i += 1,
        }
    }
    let target = file_path?;
    let res = match sub {
        "export" => export_backup(paths, &target, include_secrets),
        "import" => import_backup(paths, &target, dry_run),
        _ => return None,
    };
    match res {
        Ok(val) => {
            println!("{}", serde_json::to_string_pretty(&val).unwrap());
            Some(0)
        }
        Err(err) => {
            eprintln!("{err}");
            Some(1)
        }
    }
}

fn main() {
    let raw_args: Vec<String> = env::args().skip(1).collect();
    if env::var("AGY_USE_NODE_CLI").as_deref() == Ok("1") {
        if let Some(node_cli) = find_node_cli() {
            std::process::exit(delegate_to_node(&node_cli, &raw_args));
        }
        eprintln!("Could not locate packages/cli/bin/agy-kit.mjs");
        std::process::exit(1);
    }

    if raw_args.len() == 1 && matches!(raw_args[0].as_str(), "-v" | "--version" | "version") {
        println!("agy-kit v{}", env!("CARGO_PKG_VERSION"));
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
        Some(Commands::Backup { ref args }) => {
            if let Some(c) = handle_backup(&paths, args) {
                c
            } else if let Some(node_cli) = find_node_cli() {
                delegate_to_node(&node_cli, &raw_args)
            } else {
                eprintln!("Backup flag requires Node CLI fallback");
                1
            }
        }
        Some(Commands::Migrate { ref args }) if args.iter().any(|a| a == "--dry-run") => {
            let report = detect_legacy_installations(&paths);
            println!("{}", serde_json::to_string_pretty(&report).unwrap());
            0
        }
        Some(Commands::External(ref args)) => {
            if let Some(node_cli) = find_node_cli() {
                delegate_to_node(&node_cli, args)
            } else {
                eprintln!("Could not locate packages/cli/bin/agy-kit.mjs");
                1
            }
        }
        _ => {
            if let Some(node_cli) = find_node_cli() {
                delegate_to_node(&node_cli, &raw_args)
            } else {
                eprintln!("Could not locate packages/cli/bin/agy-kit.mjs");
                1
            }
        }
    };
    std::process::exit(code);
}
