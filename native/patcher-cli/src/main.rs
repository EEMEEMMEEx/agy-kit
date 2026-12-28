mod ast_check;
mod compatibility;
mod flows;
mod ledger;
mod preflight;
mod sidebar;

use std::path::PathBuf;
use std::process::Stdio;

use clap::{Parser, Subcommand};
use serde_json::json;

use crate::ast_check::check_path;
use crate::compatibility::compatibility_for;
use crate::flows::{
    backup_original_verified, find_reapply_script, macos_clone_plan, plan_repair,
    restore_original_verified,
};
use crate::ledger::{read_ledger, record_verdict};
use crate::preflight::check_running_processes;
use crate::sidebar::static_sidebar_report;

#[derive(Parser)]
#[command(
    name = "agy-patcher",
    version = env!("CARGO_PKG_VERSION"),
    about = "Read-only Antigravity patcher diagnostics, ASAR inspector, and compatibility ledger (Rust)"
)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// Inspect local compatibility ledger and shipped table
    Compat {
        #[arg(long)]
        version: Option<String>,
        #[arg(long)]
        state_home: PathBuf,
        #[arg(long)]
        archive_hash: Option<String>,
    },
    /// Record one verdict entry atomically into the local compatibility ledger
    CompatRecord {
        #[arg(long)]
        version: String,
        #[arg(long)]
        verdict: String,
        #[arg(long)]
        state_home: PathBuf,
        #[arg(long)]
        archive_hash: Option<String>,
    },
    /// Read-only AST/anchor preflight verifier (ADR-006 parity check; never writes)
    AstCheck { path: PathBuf },
    /// Read-only static sidebar guard verification against app.asar
    SidebarCheck {
        #[arg(long)]
        resources: PathBuf,
        #[arg(long)]
        json: bool,
    },
    /// List entries inside an Electron ASAR archive
    AsarInfo { path: PathBuf },
    /// Compute SHA-256 fingerprint of resources/app.asar
    Fingerprint { resources: PathBuf },
    /// Fail-closed running-process guard check (safeguard S1)
    Preflight {
        #[arg(long)]
        resources: PathBuf,
    },
    /// Create a SHA-256-verified original backup outside the app directory (S1, S2, S5)
    BackupOriginal {
        #[arg(long)]
        resources: PathBuf,
        #[arg(long)]
        state_home: PathBuf,
    },
    /// Restore app.asar atomically from a verified backup (S1, S2, S5)
    Restore {
        #[arg(long)]
        resources: PathBuf,
        #[arg(long)]
        state_home: PathBuf,
        #[arg(long)]
        version: Option<String>,
    },
    /// Plan or delegate idempotent reapply (keeps runtime-patch.mjs AST checks on Node per ADR-006)
    Reapply {
        #[arg(long)]
        resources: PathBuf,
        #[arg(long)]
        state_home: PathBuf,
        #[arg(long)]
        dry_run: bool,
        #[arg(long)]
        yes: bool,
    },
    /// Plan ordered safe repairs (reapply -> plugin-install -> autostart-reinstall)
    Repair {
        #[arg(long)]
        resources: PathBuf,
        #[arg(long)]
        state_home: PathBuf,
        #[arg(long)]
        enable_autostart: bool,
        #[arg(long)]
        dry_run: bool,
    },
    /// Plan a signed macOS clone refresh instead of in-place patching
    MacosClone {
        #[arg(long)]
        source: PathBuf,
        #[arg(long)]
        dest: PathBuf,
    },
}

fn main() {
    let cli = Cli::parse();
    match cli.command {
        Commands::Compat {
            version,
            state_home,
            archive_hash,
        } => {
            let (ledger, path, warning) = read_ledger(&state_home);
            let compat = version
                .as_deref()
                .map(|v| compatibility_for(v, Some(&ledger), archive_hash.as_deref()));
            println!(
                "{}",
                serde_json::to_string_pretty(&json!({
                    "path": path.to_string_lossy(),
                    "warning": warning,
                    "compatibility": compat,
                    "entries": ledger.entries,
                }))
                .unwrap()
            );
        }
        Commands::CompatRecord {
            version,
            verdict,
            state_home,
            archive_hash,
        } => {
            let now = chrono::Utc::now().to_rfc3339();
            let entry = json!({
                "version": version,
                "verdict": verdict,
                "archiveSha256": archive_hash,
                "lastChecked": now,
                "source": "agy-patcher",
            });
            match record_verdict(&state_home, &version, entry) {
                Ok(path) => {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&json!({
                            "ok": true,
                            "path": path.to_string_lossy(),
                        }))
                        .unwrap()
                    );
                }
                Err(err) => {
                    eprintln!("{err}");
                    std::process::exit(1);
                }
            }
        }
        Commands::AstCheck { path } => match check_path(&path) {
            Ok(report) => {
                println!("{}", serde_json::to_string_pretty(&report.to_json()).unwrap());
                if !report.ok {
                    std::process::exit(1);
                }
            }
            Err(err) => {
                eprintln!("{err}");
                std::process::exit(1);
            }
        },
        Commands::SidebarCheck { resources, json: _ } => {
            let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
            let report = static_sidebar_report(&resources, &home);
            let ok = report.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
            println!("{}", serde_json::to_string_pretty(&report).unwrap());
            if !ok {
                std::process::exit(1);
            }
        }
        Commands::AsarInfo { path } => match asar_rs::list_entries(&path) {
            Ok(entries) => {
                let items: Vec<_> = entries
                    .into_iter()
                    .map(|e| json!({ "path": e.path, "size": e.size, "unpacked": e.unpacked }))
                    .collect();
                println!("{}", serde_json::to_string_pretty(&items).unwrap());
            }
            Err(err) => {
                eprintln!("{err}");
                std::process::exit(1);
            }
        },
        Commands::Fingerprint { resources } => {
            let asar = resources.join("app.asar");
            match asar_rs::sha256_file(&asar) {
                Ok(hash) => {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&json!({
                            "asar": asar.to_string_lossy(),
                            "sha256": hash,
                        }))
                        .unwrap()
                    );
                }
                Err(err) => {
                    eprintln!("{err}");
                    std::process::exit(1);
                }
            }
        }
        Commands::Preflight { resources } => {
            let res = check_running_processes(&resources);
            let blocked = res.get("blocked").and_then(|v| v.as_bool()).unwrap_or(true);
            println!("{}", serde_json::to_string_pretty(&res).unwrap());
            if blocked {
                std::process::exit(3);
            }
        }
        Commands::BackupOriginal {
            resources,
            state_home,
        } => match backup_original_verified(&resources, &state_home, false) {
            Ok((code, payload)) => {
                println!("{}", serde_json::to_string_pretty(&payload).unwrap());
                if code != 0 {
                    std::process::exit(code);
                }
            }
            Err(err) => {
                eprintln!("{err}");
                std::process::exit(1);
            }
        },
        Commands::Restore {
            resources,
            state_home,
            version,
        } => match restore_original_verified(&resources, &state_home, version.as_deref(), false) {
            Ok((code, payload)) => {
                println!("{}", serde_json::to_string_pretty(&payload).unwrap());
                if code != 0 {
                    std::process::exit(code);
                }
            }
            Err(err) => {
                eprintln!("{err}");
                std::process::exit(1);
            }
        },
        Commands::Reapply {
            resources,
            state_home,
            dry_run,
            yes,
        } => {
            let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
            let plan = plan_repair(&resources, &state_home, &home, false);
            if dry_run || !yes {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&json!({
                        "mode": "dry-run",
                        "hint": "Pass --yes to execute reapply via Node AST validator (ADR-006).",
                        "plan": plan,
                    }))
                    .unwrap()
                );
                return;
            }
            let guard = check_running_processes(&resources);
            if guard
                .get("blocked")
                .and_then(|v| v.as_bool())
                .unwrap_or(true)
            {
                eprintln!(
                    "APP_RUNNING_OR_LOCKED: close Antigravity before reapply (safeguard S1)."
                );
                std::process::exit(3);
            }
            let Some(script) = find_reapply_script() else {
                eprintln!("Could not locate src/features/patcher/scripts/reapply.mjs");
                std::process::exit(1);
            };
            let status = std::process::Command::new("node")
                .arg(script)
                .args([
                    "--resources",
                    &resources.to_string_lossy(),
                    "--state-home",
                    &state_home.to_string_lossy(),
                ])
                .stdin(Stdio::inherit())
                .stdout(Stdio::inherit())
                .stderr(Stdio::inherit())
                .status();
            std::process::exit(status.ok().and_then(|s| s.code()).unwrap_or(1));
        }
        Commands::Repair {
            resources,
            state_home,
            enable_autostart,
            dry_run: _,
        } => {
            let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
            let plan = plan_repair(&resources, &state_home, &home, enable_autostart);
            println!("{}", serde_json::to_string_pretty(&plan).unwrap());
        }
        Commands::MacosClone { source, dest } => match macos_clone_plan(&source, &dest) {
            Ok(plan) => println!("{}", serde_json::to_string_pretty(&plan).unwrap()),
            Err(err) => {
                eprintln!("{err}");
                std::process::exit(1);
            }
        },
    }
}
