# agy-kit Hybrid Rust Migration Map

Goal: Migrate standalone processes, CLI, HTTP/SQLite gateway, and patcher lifecycle tooling to Rust while keeping Electron host hooks (`packages/patcher/src`), injected UI scripts (`packages/plugin/lib`), and localization files (`packages/plugin/lib/locales/*.mjs`) in JS/TS.

Baseline: `agy-kit v1.20.0` (commit `6bab5d6`), `cargo 1.97.1`, `rustc 1.97.1`, `rust-anything 6.3.0`.

## ADRs
See [DECISIONS.md](./DECISIONS.md) (ADR-001 through ADR-006).

## Existing `napi` Crates (End state: `bindings`, untouched)
- `rust/fs-resilience-rs`
- `rust/model-store-rs`
- `rust/modelstore-rs`
- `rust/node-rs`
- `rust/node-runtime-rs`
- `rust/patcherproviders-rs`
- `rust/schemavalidator-rs`
- `rust/utils-rs`
- `rust/workspace-context-rs`

Built via `scripts/build-rust-prebuilds.mjs` and loaded through `rust/load-native.cjs`.

## Waves & Units

| Wave | Unit | Target Crate | State | Notes |
| :--- | :--- | :--- | :--- | :--- |
| Wave 0 | Release check & tracking docs | `rust/{MAP,DECISIONS,GLOSSARY,RULES}.md` | done | `agy-kit v1.20.0` verified; 9 existing napi crates isolated |
| Wave 1 | Gateway baseline & front door | `packages/gateway/rust/app` (`agy-gateway`) | done | `axum` + `tokio` + `reqwest` + `clap`; `/health` + `/admin/shutdown` + proxy fallback + `AGY_USE_NODE_GATEWAY=1` |
| Wave 1 | Gateway Tier 1 pure units | `packages/gateway/rust/app` | done | `router`, `token_estimator`, `error_response`, `pricing`, `blocklist`, `rate_limiter`, `security`, `settings`, `mapper`, `data_paths` |
| Wave 1 | Gateway Tier 2 SQLite & stores | `packages/gateway/rust/app` | done | `db` (`rusqlite` bundled WAL schema + CRUD + stats + search + cost agg), `auth_sessions` |
| Wave 1 | Gateway Tier 3 adapters & engine | `packages/gateway/rust/app` | done | `adapters`, `models`, `engine` (live `reqwest` SSE streaming + retry/failover + `ReasoningStore`) |
| Wave 1 | Gateway Tier 4 dashboard & CLI | `packages/gateway/rust/app` | done | Native `/models`, `/generate`, all dashboard `/api/*`, embedded `dashboard/` + `vendor/chart.umd.js` + `tokens.css` + `defaults/`, `AGY_PURE_RUST_GATEWAY=1` |
| Wave 2 | CLI front door & pure subcommands | `packages/cli/rust/app` (`agy-kit`) | done | `clap`, `plugin status`, `patch compat`, `backup` (non-encrypted round-trip), `migrate --dry-run`, Node passthrough (`AGY_USE_NODE_CLI=1`) |
| Wave 3 | ASAR archive library | `rust/asar-rs` | done | Reader, writer (`pack_preserving_unpacked`), SHA-256, traversal guard |
| Wave 3 | Patcher lifecycle CLI | `rust/patcher-cli` | done | `compat`, `compat-record`, `ledger`, `sidebar-check`, `asar-info`, `fingerprint`, fail-closed `preflight` (S1), `backup-original`, `restore`, `reapply` (delegates AST writes per ADR-006), `repair`, `macos-clone` |
| Wave 3 | AST anchor spike | `runtime-patch.mjs` | done | See [research/ast-spike.md](./research/ast-spike.md): keep Node fallback for S3 safety |
| Wave 3 | Cross-compile CI matrix | `.github/workflows/rust-cross-build.yml` | done | 6 targets (`win32-x64-msvc`, `darwin-arm64`, `darwin-x64`, `linux-x64-gnu`, `linux-arm64-gnu`, `linux-x64-musl`) + `SHA256SUMS.txt` |

## Out of Scope (Keep in JS/TS)
- `packages/patcher/src/*` (21 files import `electron`, plus `electron-log` / `electron-updater`)
- `packages/plugin/lib/native-*.js` (Chromium/DOM injected UI)
- `packages/plugin/lib/locales/*.mjs` (~36.8k lines)
- `packages/gateway/dashboard/*` (static HTML/CSS/Chart.js; embedded verbatim by `rust-embed`)
