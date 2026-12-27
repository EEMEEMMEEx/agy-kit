# Architecture

`agy-kit` is a single-package repository targeting Node.js `>= 22.13.0` with ESM (`"type": "module"`), TypeScript `^6.0.3`, one root `package.json`, and one test manifest (`tests/run.mjs`).

## Package Layout

| Path | Role | Stack |
| :--- | :--- | :--- |
| `bin/agy-kit.mjs`, `src/cli` | Unified CLI entry point (`main.mjs`), command handlers (`cli.mjs`, `handlers.mjs`), first-run wizard, backups, updater | ESM JavaScript (`node:test`) |
| `src/core` | State layout, schema-v2 config, atomic file I/O, locks, logging, backups, version source, journaled migration (`migration/`) | ESM JavaScript |
| `src/installer` | 6 dependency-ordered components (`plugin`, `patch`, `gateway`, `proxy`, `ide`, `autostart`) with journaled apply and rollback | ESM JavaScript |
| `src/features/plugin` | Native Antigravity plugin, sidecar UI with Control Center card, CDP telemetry, session branching, usage dashboard, i18n | ESM JavaScript, `esbuild`, `react-day-picker` |
| `src/features/patcher` | Electron `app.asar` & language server patcher, anchored AST preflight, local proxy (`:50999`), IDE/MCP integration, Custom Models preload UI | TypeScript, `@electron/asar`, `@modelcontextprotocol/sdk` |
| `src/features/gateway` | Optional model routing gateway (`:51000`), dashboard (`:51001`), SQLite telemetry | TypeScript, `tsx`, `undici`, `chart.js` |
| `src/features/patch` | State-schema-3 declarative patch engine (`engine.mjs`, `transaction.mjs`, `registry.mjs`, `self-test.mjs`) | ESM JavaScript |
| `src/features/routing`, `accounts`, `models` | Routing and fallback selection, account management, custom model storage | ESM JavaScript |
| `src/shared` | Cross-platform paths, atomic file I/O (`fs-resilience.mjs`), model store, runtime detection, shared design tokens, SVG icons, unified catalog | ESM JavaScript (`node:test`) |
| `native/` | Standalone Rust binaries (`agy-kit`, `agy-gateway`, `agy-patcher`) and 10 active `napi` crates with pure JS fallbacks | Rust, `napi-rs` |

`agy-kit patch compat` reads and exports the local compatibility ledger from `src/features/patcher/scripts/compatibility-ledger.mjs`. `agy-patcher` also provides read-only `ast-check` with optional `--features ast-oxc` (offline `oxc_parser`).

## Unified Data Layer

`src/shared/src/catalog.mjs` consolidates:

1. Built-in AI provider presets
2. Baseline model pricing tables
3. User overrides stored in `kit-config.json` under plugin data

Running `agy-kit config sync` projects the unified catalog atomically into:

- **Plugin**: `<AppData>/plugin_data/agy-kit/ai-providers.json`
- **Gateway**: `<GatewayData>/pricing.json` (`AGY_KIT_GATEWAY_DATA_DIR`, default `<AppData>/gateway`)

Secrets are never stored as plaintext in schema-v2 `config.json`; credential values live in the OS credential vault.

## Cross-Package Coordination

- **Locks**: The shared patch lock (`<AppData>/agy-kit-patch.lock`) coordinates patcher scripts, the plugin launcher, and the updater so Antigravity is never relaunched while `app.asar` is patched or restored. Keyed state operations also take short-lived locks under `<StateRoot>/run/<scope>.lock`.
- **Telemetry Ownership**: `contextUsagePreload.ts` yields composer `contextRing` rendering when the plugin owns composer telemetry, preventing duplicate UI elements.
- **Control Center (`GET /api/kit-status`)**: The Sidecar Panel queries authenticated local status for the Model Gateway (`:51000`, dashboard `:51001`) and Local Proxy (`:50999`).

## State & Data Paths

Paths are resolved centrally in `src/core/state-layout.mjs` and `src/shared/src/node/paths.mjs`:

| Purpose | Environment override | Default location |
| :--- | :--- | :--- |
| Core state root (`config.json` v2, `state/`, `backups/`, `logs/`, `run/`, `migration.json`) | `AGY_KIT_STATE_DIR` | Windows: `%LOCALAPPDATA%\agy-kit`<br>macOS: `~/Library/Application Support/agy-kit`<br>Linux: `~/.local/state/agy-kit` |
| Program home | `AGY_KIT_HOME` | `~/.agy-kit` |
| App data root | `AGY_KIT_APP_DATA_DIR` | `~/.gemini/antigravity` |
| Plugin install | — | `~/.gemini/config/plugins/agy-kit` |
| Plugin data (`kit-config.json`, `settings.json`, `custom-i18n.json`) | — | `<AppData>/plugin_data/agy-kit` |
| Sidecar data | — | `<AppData>/sidecar_data/agy-kit` |
| Shared patch lock | — | `<AppData>/agy-kit-patch.lock` |
| Patch engine state & backups | under `AGY_KIT_STATE_DIR` | `state/patch/<deploymentId>/state.json`, `backups/patches/<deploymentId>/` |
| Patcher deployment restore data | under `AGY_KIT_STATE_DIR` | `deployments/<id>/state.json`, `deployments/<id>/backups/` |
| Migration rollback bundles | under `AGY_KIT_STATE_DIR` | `backups/rollback-v1/<id>/`, `migration.json` |
| Gateway SQLite database | under `AGY_KIT_STATE_DIR` | `state/gateway/data/gateway.db` |
| Gateway data directory (`pricing.json`) | `AGY_KIT_GATEWAY_DATA_DIR` | `<AppData>/gateway` |

## Release & Version Pipeline

Root `package.json` is the single version source. `scripts/release.mjs` verifies and synchronizes owned manifests (`src/shared/package.json`, `src/features/plugin/package.json` and `plugin.json`, `sidecar.json`, `generated-version.mjs`, and Cargo manifests):

- `npm run release:check` — Fails CI if owned manifests drift from root `package.json`.
- `npm run release:sync-version` — Syncs owned manifests to the root version.
- `npm run build:release` — Builds shared, patcher, and gateway outputs and writes `dist/release-manifest.json` with SHA-256 checksums for release assets.
