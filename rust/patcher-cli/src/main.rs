mod compatibility;
mod ledger;
mod preflight;
mod sidebar;

use std::path::PathBuf;

use clap::{Parser, Subcommand};
use serde_json::json;

use crate::compatibility::compatibility_for;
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
    }
}
