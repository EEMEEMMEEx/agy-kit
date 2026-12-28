# agy-kit Hybrid Rust Migration Map

Goal: Migrate standalone processes, CLI, HTTP/SQLite gateway, and patcher lifecycle tooling to Rust while keeping Electron host hooks (`src/features/patcher/src`), injected UI scripts (`src/features/plugin/lib`), and localization files (`src/features/plugin/lib/locales/*.mjs`) in JS/TS.

Baseline: `agy-kit v1.20.0` (commit `6bab5d6`; current layout updated for `v2.13.0`), `cargo 1.97.1`, `rustc 1.97.1`, `rust-anything 6.3.0`.

## ADRs
See [DECISIONS.md](./DECISIONS.md) (ADR-001 through ADR-006).

## Existing `napi` & Support Crates (End state: `bindings`)
- `native/fs-resilience-rs`
- `native/model-store-rs`
- `native/modelstore-rs`
- `native/node-rs`
- `native/node-runtime-rs`
- `native/patcherproviders-rs`
- `native/plugin-hotpaths-rs`
- `native/schemavalidator-rs`
- `native/utils-rs`
- `native/workspace-context-rs`

Built via `scripts/build-rust-prebuilds.mjs` and loaded through `native/load-native.cjs`.

## Waves & Units

| Wave | Unit | Target Crate | State | Notes |
| :--- | :--- | :--- | :--- | :--- |
| Wave 0 | Release check & tracking docs | `native/{MAP,DECISIONS,GLOSSARY,RULES}.md` | done | `agy-kit v1.20.0` verified; existing napi crates isolated |
| Wave 1 | Gateway baseline & front door | `native/gateway` (`agy-gateway`) | done | `axum` + `tokio` + `reqwest` + `clap`; `/health` + `/admin/shutdown` + proxy fallback + `AGY_USE_NODE_GATEWAY=1` |
| Wave 1 | Gateway Tier 1 pure units | `native/gateway` | done | `router`, `token_estimator`, `error_response`, `pricing`, `blocklist`, `rate_limiter`, `security`, `settings`, `mapper`, `data_paths` |
| Wave 1 | Gateway Tier 2 SQLite & stores | `native/gateway` | done | `db` (`rusqlite` bundled WAL schema + CRUD + stats + search + cost agg), `auth_sessions` |
| Wave 1 | Gateway Tier 3 adapters & engine | `native/gateway` | done | `adapters`, `models`, `engine` (live `reqwest` SSE streaming + retry/failover + `ReasoningStore`) |
| Wave 1 | Gateway Tier 4 dashboard & CLI | `native/gateway` | done | Native `/models`, `/generate`, all dashboard `/api/*` (incl. `auth/configure`, `webhook/configure`, `webhook-test`, `failover/clear`), embedded assets (`vendor/chart.umd.js`, `i18n-packs.js`, `tokens.css`, `defaults/`), native CLI (`setup`, `config`, `status`, `health`, `stop`, `logs`, detached `start`), pure-Rust default (`AGY_HYBRID_GATEWAY=1` opt-in, `AGY_USE_NODE_GATEWAY=1` kill switch) |
| Wave 2 | CLI front door & pure subcommands | `native/cli` (`agy-kit`) | done | `clap`, `plugin status`, `patch compat`, `backup` (encrypted/plain export & import), `migrate` (dry-run & apply), `doctor`, `init`, `update apply`, Node passthrough (`AGY_USE_NODE_CLI=1`; `update check`/`prepare` delegate to `update-preflight.mjs`) |
| Wave 3 | ASAR archive library | `native/asar-rs` | done | Reader, writer (`pack_preserving_unpacked`), SHA-256, traversal guard |
| Wave 3 | Patcher lifecycle CLI | `native/patcher-cli` | done | `compat`, `compat-record`, `ledger`, `sidebar-check`, `asar-info`, `fingerprint`, `ast-check` (incl. optional addon preloads), fail-closed `preflight` (S1), `backup-original`, `restore`, `reapply` (delegates AST writes per ADR-006), `repair`, `macos-clone` |
| Wave 3 | AST anchor spike | `src/features/patcher/scripts/runtime-patch.mjs` | done | See [research/ast-spike.md](./research/ast-spike.md): keep Node fallback for S3 safety |
| Wave 3 | Cross-compile CI matrix | `.github/workflows/rust-cross-build.yml` | done | 6 targets (`win32-x64-msvc`, `darwin-arm64`, `darwin-x64`, `linux-x64-gnu`, `linux-arm64-gnu`, `linux-x64-musl`) + `SHA256SUMS.txt` |
| Wave B | `plugin-hotpaths-rs` expansion | `native/plugin-hotpaths-rs` | done | Added `transcriptBuildSnippet`, `transcriptFindCodeBlock`, `readJsonlArray`, `transcriptScanLineRanges`, and `parseSessionTranscript` (`session.rs`) with resilient JS fallbacks |
| Wave C | Patcher proxy translators (`translators-rs`) | deferred | deferred | Profiled `translators/utils.ts` at 32.6 ms / 1200x (0.027 ms/call); deferred separate `napi` crate (low ROI vs `session-parser` 224.7 ms & `transcript-search` 130.3 ms) |

## Out of Scope (Keep in JS/TS)
- `src/features/patcher/src/*` (21 files import `electron`, plus `electron-log` / `electron-updater`)
- `src/features/plugin/lib/native-*.js` (Chromium/DOM injected UI)
- `src/features/plugin/lib/locales/*.mjs` (~36.8k lines)
- `src/features/gateway/dashboard/*` (static HTML/CSS/JS/Chart.js; embedded verbatim by `native/gateway/src/assets.rs`)
