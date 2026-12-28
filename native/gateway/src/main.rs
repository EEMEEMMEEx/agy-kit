use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Instant;

use chrono::Utc;
use clap::{Parser, Subcommand};
use serde_json::json;
use tokio::net::TcpListener;
use tokio::process::Command;
use tokio::sync::Notify;

use agy_gateway::auth_sessions::SessionStore;
use agy_gateway::blocklist::BlocklistData;
use agy_gateway::cli::{
    print_help, run_config, run_logs, run_setup, run_start_detached, run_status, run_stop,
};
use agy_gateway::dashboard_api::{AppState, build_dashboard_router, build_generation_router};
use agy_gateway::data_paths::{DataPaths, set_private_file_mode};
use agy_gateway::db::GatewayDb;
use agy_gateway::engine::{ReasoningStore, build_providers_from_settings};
use agy_gateway::models::ModelResolver;
use agy_gateway::pricing::PricingTable;
use agy_gateway::rate_limiter::{RateLimitConfig, RateLimiter};
use agy_gateway::settings::read_settings;

#[derive(Parser)]
#[command(
    name = "agy-gateway",
    about = "Antigravity model gateway (Rust)",
    disable_help_subcommand = true
)]
struct Cli {
    #[command(subcommand)]
    command: Option<Commands>,
}

#[derive(Subcommand)]
enum Commands {
    /// Start the gateway in the foreground (native Rust engine + dashboard APIs)
    Serve,
    /// Start the gateway (detached background service unless --foreground)
    Start {
        #[arg(long)]
        foreground: bool,
    },
    /// Configure default provider and print dashboard connection summary
    Setup {
        #[arg(long)]
        non_interactive: bool,
    },
    /// Get, set, or print masked gateway settings
    Config {
        args: Vec<String>,
    },
    /// Print gateway health JSON when running
    Status,
    /// Alias for status
    Health,
    /// Stop the running gateway via /admin/shutdown
    Stop,
    /// List or tail gateway service logs
    Logs {
        args: Vec<String>,
    },
    /// Show CLI usage help
    Help,
    /// Pass through any unknown subcommands to the Node gateway CLI
    #[command(external_subcommand)]
    External(Vec<String>),
}

async fn allocate_ephemeral_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("Failed to allocate upstream port: {e}"))?;
    listener
        .local_addr()
        .map(|a| a.port())
        .map_err(|e| format!("Failed to read upstream port: {e}"))
}

fn write_runtime_record(
    paths: &DataPaths,
    host: &str,
    generation_port: u16,
    dashboard_port: u16,
    pure_rust: bool,
) -> Result<(), String> {
    paths
        .ensure_dirs()
        .map_err(|e| format!("Failed to create gateway data dir: {e}"))?;
    let payload = json!({
        "pid": std::process::id(),
        "generationPort": generation_port,
        "dashboardPort": dashboard_port,
        "host": host,
        "startedAt": Utc::now().to_rfc3339(),
        "engine": if pure_rust { "rust-pure" } else { "rust-hybrid" }
    });
    let tmp = paths.runtime_path.with_extension("json.tmp");
    fs::write(&tmp, payload.to_string())
        .map_err(|e| format!("Failed to write runtime.json: {e}"))?;
    set_private_file_mode(&tmp);
    fs::rename(&tmp, &paths.runtime_path)
        .map_err(|e| format!("Failed to commit runtime.json: {e}"))?;
    Ok(())
}

fn find_node_cli() -> Option<PathBuf> {
    if let Ok(explicit) = env::var("AG_GATEWAY_NODE_CLI") {
        let p = PathBuf::from(explicit);
        if p.is_file() {
            return Some(p);
        }
    }
    let exe_dir = env::current_exe().ok()?.parent()?.to_path_buf();
    let candidates = [
        exe_dir.join("../../dist/cli.js"),
        exe_dir.join("../../../dist/cli.js"),
        PathBuf::from("src/features/gateway/dist/cli.js"),
        PathBuf::from("packages/gateway/dist/cli.js"),
        PathBuf::from("dist/cli.js"),
    ];
    candidates.into_iter().find(|p| p.is_file())
}

fn run_node_passthrough(cli_path: &Path, args: &[String]) -> i32 {
    let node_bin = env::var("NODE").unwrap_or_else(|_| "node".to_string());
    let status = std::process::Command::new(node_bin)
        .arg(cli_path)
        .args(args)
        .stdin(Stdio::inherit())
        .stdout(Stdio::inherit())
        .stderr(Stdio::inherit())
        .status();
    match status {
        Ok(s) => s.code().unwrap_or(1),
        Err(err) => {
            eprintln!("Failed to run Node gateway CLI: {err}");
            1
        }
    }
}

async fn run_gateway() -> Result<(), String> {
    let paths = DataPaths::from_env();
    let settings = read_settings(&paths).map_err(|e| format!("Failed to read settings: {e}"))?;
    let lookup = |k: &str| -> Option<String> {
        env::var(k)
            .ok()
            .filter(|v| !v.is_empty())
            .or_else(|| settings.get(k).cloned().filter(|v| !v.is_empty()))
    };
    let bind_host = lookup("AG_GATEWAY_HOST").unwrap_or_else(|| "127.0.0.1".into());
    let gen_port: u16 = lookup("PROXY_PORT")
        .and_then(|s| s.parse().ok())
        .unwrap_or(51000);
    let dash_port: u16 = lookup("API_PORT")
        .and_then(|s| s.parse().ok())
        .unwrap_or(51001);
    let token = lookup("AG_GATEWAY_TOKEN").unwrap_or_default();
    let dash_user = lookup("DASHBOARD_USER").unwrap_or_default();
    let dash_pass = lookup("DASHBOARD_PASSWORD").unwrap_or_default();

    let providers = build_providers_from_settings(&settings);
    let models_path = paths
        .data_file("models.json")
        .map_err(|e| format!("models.json error: {e}"))?;
    let resolver = ModelResolver::load_from_path(&models_path);
    let pricing = paths
        .data_file("pricing.json")
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|s| PricingTable::from_json_str(&s).ok())
        .unwrap_or_default();
    let blocklist = paths
        .data_file("blocklist.json")
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str::<BlocklistData>(&s).ok())
        .unwrap_or_default();
    let rl_cfg = RateLimitConfig {
        global_max: lookup("RATE_LIMIT_GLOBAL")
            .and_then(|v| v.parse().ok())
            .unwrap_or(0),
        provider_max: lookup("RATE_LIMIT_PROVIDER")
            .and_then(|v| v.parse().ok())
            .unwrap_or(0),
        window_ms: lookup("RATE_LIMIT_WINDOW_MS")
            .and_then(|v| v.parse().ok())
            .unwrap_or(60_000),
    };
    let db = GatewayDb::open(&paths.db_path).map_err(|e| format!("SQLite open failed: {e}"))?;
    let client = reqwest::Client::builder()
        .build()
        .map_err(|e| format!("Failed to build HTTP client: {e}"))?;

    // Pure Rust is the default; set AGY_HYBRID_GATEWAY=1 to opt into the Node child fallback.
    // Static assets (/vendor/chart.umd.js, /tokens.css) and /api/events are served natively.
    let hybrid_mode = env::var("AGY_HYBRID_GATEWAY").as_deref() == Ok("1")
        && env::var("AGY_PURE_RUST_GATEWAY").as_deref() != Ok("1");
    let mut child: Option<tokio::process::Child> = None;
    let (upstream_gen_base, upstream_dash_base) =
        if hybrid_mode && let Some(node_cli) = find_node_cli() {
            let ugen = allocate_ephemeral_port().await?;
            let udash = allocate_ephemeral_port().await?;
            let node_bin = env::var("NODE").unwrap_or_else(|_| "node".into());
            let spawned = Command::new(node_bin)
                .arg(&node_cli)
                .arg("serve")
                .env("PROXY_PORT", ugen.to_string())
                .env("API_PORT", udash.to_string())
                .env("AG_GATEWAY_HOST", "127.0.0.1")
                .stdin(Stdio::null())
                .stdout(Stdio::inherit())
                .stderr(Stdio::inherit())
                .spawn()
                .ok();
            if spawned.is_some() {
                let ready_url = format!("http://127.0.0.1:{ugen}/health");
                for _ in 0..80 {
                    if client
                        .get(&ready_url)
                        .send()
                        .await
                        .map(|r| r.status().is_success())
                        .unwrap_or(false)
                    {
                        break;
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                }
                child = spawned;
                (
                    Some(format!("http://127.0.0.1:{ugen}")),
                    Some(format!("http://127.0.0.1:{udash}")),
                )
            } else {
                (None, None)
            }
        } else {
            (None, None)
        };

    let shutdown = Arc::new(Notify::new());
    let state = AppState {
        paths: paths.clone(),
        bind_host: bind_host.clone(),
        token: Arc::new(Mutex::new(token)),
        dashboard_user: Arc::new(Mutex::new(dash_user)),
        dashboard_password: Arc::new(Mutex::new(dash_pass)),
        settings: Arc::new(Mutex::new(settings)),
        providers: Arc::new(Mutex::new(providers)),
        resolver: Arc::new(Mutex::new(resolver)),
        pricing: Arc::new(Mutex::new(pricing)),
        blocklist: Arc::new(Mutex::new(blocklist)),
        rate_limiter: Arc::new(Mutex::new(RateLimiter::new(rl_cfg))),
        reasoning: Arc::new(Mutex::new(ReasoningStore::default())),
        sessions: Arc::new(Mutex::new(SessionStore::default())),
        db: Arc::new(Mutex::new(db)),
        client,
        started_at: Instant::now(),
        shutdown: shutdown.clone(),
        upstream_gen_base,
        upstream_dash_base,
    };

    let gen_app = build_generation_router(state.clone());
    let dash_app = build_dashboard_router(state);

    let gen_listener = TcpListener::bind((bind_host.as_str(), gen_port))
        .await
        .map_err(|e| format!("Failed to bind {bind_host}:{gen_port}: {e}"))?;
    let dash_listener = TcpListener::bind((bind_host.as_str(), dash_port))
        .await
        .map_err(|e| format!("Failed to bind {bind_host}:{dash_port}: {e}"))?;

    let actual_gen_port = gen_listener
        .local_addr()
        .map_err(|e| format!("Failed to read generation port: {e}"))?
        .port();
    let actual_dash_port = dash_listener
        .local_addr()
        .map_err(|e| format!("Failed to read dashboard port: {e}"))?
        .port();

    write_runtime_record(
        &paths,
        &bind_host,
        actual_gen_port,
        actual_dash_port,
        child.is_none(),
    )?;

    let shutdown_gen = shutdown.clone();
    let shutdown_dash = shutdown;
    let gen_task = tokio::spawn(async move {
        axum::serve(gen_listener, gen_app)
            .with_graceful_shutdown(async move {
                tokio::select! {
                    _ = shutdown_gen.notified() => {},
                    _ = tokio::signal::ctrl_c() => {},
                }
            })
            .await
    });
    let dash_task = tokio::spawn(async move {
        axum::serve(dash_listener, dash_app)
            .with_graceful_shutdown(async move {
                tokio::select! {
                    _ = shutdown_dash.notified() => {},
                    _ = tokio::signal::ctrl_c() => {},
                }
            })
            .await
    });

    let _ = tokio::try_join!(gen_task, dash_task);
    let _ = fs::remove_file(&paths.runtime_path);
    if let Some(mut c) = child {
        let _ = c.kill().await;
        let _ = c.wait().await;
    }
    Ok(())
}

#[tokio::main]
async fn main() {
    let cli = Cli::parse();
    let raw_args: Vec<String> = env::args().skip(1).collect();
    if env::var("AGY_USE_NODE_GATEWAY").as_deref() == Ok("1") {
        let Some(node_cli) = find_node_cli() else {
            eprintln!("Could not locate src/features/gateway/dist/cli.js");
            std::process::exit(1);
        };
        std::process::exit(run_node_passthrough(&node_cli, &raw_args));
    }

    let paths = DataPaths::from_env();
    match cli.command {
        Some(Commands::Serve) | Some(Commands::Start { foreground: true }) => {
            if let Err(err) = run_gateway().await {
                eprintln!("{err}");
                std::process::exit(1);
            }
        }
        Some(Commands::Start { foreground: false }) => {
            if let Err(err) = run_start_detached(&paths).await {
                eprintln!("{err}");
                std::process::exit(1);
            }
        }
        Some(Commands::Setup { non_interactive }) => {
            if let Err(err) = run_setup(&paths, non_interactive) {
                eprintln!("{err}");
                std::process::exit(1);
            }
        }
        Some(Commands::Config { args }) => {
            if let Err(err) = run_config(&paths, &args) {
                eprintln!("{err}");
                std::process::exit(1);
            }
        }
        Some(Commands::Status) | Some(Commands::Health) => {
            std::process::exit(run_status(&paths).await);
        }
        Some(Commands::Stop) => {
            if let Err(err) = run_stop(&paths).await {
                eprintln!("{err}");
                std::process::exit(1);
            }
        }
        Some(Commands::Logs { args }) => {
            let list_only = args.first().map(String::as_str) == Some("list");
            if let Err(err) = run_logs(&paths, list_only) {
                eprintln!("{err}");
                std::process::exit(1);
            }
        }
        Some(Commands::Help) | None => {
            print_help(&paths);
        }
        Some(Commands::External(args)) => {
            let Some(node_cli) = find_node_cli() else {
                eprintln!("Could not locate src/features/gateway/dist/cli.js");
                std::process::exit(1);
            };
            std::process::exit(run_node_passthrough(&node_cli, &args));
        }
    }
}
