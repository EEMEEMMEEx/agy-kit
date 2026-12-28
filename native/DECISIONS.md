# Architecture Decision Records (Hybrid Rust Migration)

> Path note (2026-12-28): Historical ADRs below retain original `packages/*` and `rust/*` names; current layout maps them to `src/features/*`, root `bin/agy-kit.mjs`, and `native/*` (`10` active `napi` crates).

## ADR-001: Hybrid architecture — keep Electron & UI in JS/TS
Status: accepted (2026-12-21)
Context: Only `packages/patcher` imports Electron (`21` files in `src/`, `1` script injecting `require('electron')`); `packages/plugin/lib` injects JS into Chromium DOM; `locales/` holds ~36.8k lines of translations.
Decision: Keep Electron host hooks, injected UI scripts, locales, and static dashboard assets in JS/TS. Migrate standalone processes and tooling (Gateway, CLI, Patcher scripts) to Rust.
Consequences: Avoids fighting host V8/DOM boundaries while capturing latency, startup, memory, and standalone-binary benefits where they matter.

## ADR-002: Wave order — Gateway → CLI → Patcher scripts
Status: accepted (2026-12-21)
Context: `packages/gateway` (9.1k LOC) is an isolated HTTP/SQLite service with explicit tests and currently forces Node `>=22.13` (`node:sqlite`).
Decision: Execute Wave 1 (`packages/gateway`), then Wave 2 (`packages/cli`), then Wave 3 (`packages/patcher/scripts`).
Consequences: Highest ROI and cleanest contract boundary lands first; CLI and patcher follow once patterns stabilize.

## ADR-003: Dual-run fallback & kill switches until lift
Status: accepted (2026-12-21)
Context: Cutting over without parity evidence risks breaking live Antigravity setups, SQLite histories, or S1–S5 patcher safeguards.
Decision: Maintain Node fallback behind explicit kill switches (`AGY_USE_NODE_GATEWAY=1`, `RUST_ANYTHING_UNIT_<NAME>=original`) until `rust-anything obligations --check` reports 0 blockers and shadow/live verification passes.
Consequences: Safe rollback at every checkpoint; original JS/TS stays as reference until explicit cutover approval.

## ADR-004: Leave the 9 existing `napi` crates standalone (`bindings`)
Status: accepted (2026-12-21)
Context: The 9 existing crates in `rust/` each have their own `Cargo.lock`, `[profile.release] lto = true`, and are built individually by `scripts/build-rust-prebuilds.mjs` and loaded via `rust/load-native.cjs`.
Decision: Keep the 9 existing `napi` crates untouched with end state `bindings`. Isolate new app crates (`packages/gateway/rust/app`, `packages/cli/rust/app`, and Wave 3 crates) from those 9 `Cargo.lock` files.
Consequences: Zero regression risk for `build-rust-prebuilds.mjs` and `rust-anything gate` on existing crates.

## ADR-005: Target platforms & packaging matrix
Status: accepted (2026-12-21)
Context: Active development happens on Windows `x64`; releases ship across 6 targets.
Decision: Develop and verify on `win32-x64-msvc` first, then build the full 6-target matrix in release CI (`win32-x64-msvc`, `darwin-arm64`, `darwin-x64`, `linux-x64-gnu`, `linux-arm64-gnu`, `linux-x64-musl`). Keep JS fallback when no prebuilt binary exists for the host architecture.
Consequences: Fast iteration during migration while preserving cross-platform compatibility.

## ADR-006: `runtime-patch.mjs` AST patching spike before cutover
Status: accepted (2026-12-21)
Context: `packages/patcher/scripts/runtime-patch.mjs` relies on `typescript` 6.0.3 AST traversal and `node:vm.Script` validation to enforce anchored S3 preflight guarantees.
Decision: Evaluate `oxc_parser` in a dedicated Wave 3 spike; keep `runtime-patch.mjs` behind a Node subprocess fallback until 100% fixture parity is proven.
Consequences: Zero relaxation of S1–S5 patcher safeguards.
