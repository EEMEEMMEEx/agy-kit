# Architecture

`agy-kit` is structured as an npm monorepo (`workspaces: ["packages/*"]`) targeting Node.js `>= 22.13.0` with ESM (`"type": "module"`).

## Workspace Layout

| Package | Role | Tech Stack |
| :--- | :--- | :--- |
| `packages/shared` (`@agy-kit/shared`) | Single version source, cross-platform paths, atomic file I/O (`fs-resilience`), Node runtime detection, shared design tokens & SVG icons, unified catalog (`catalog.mjs`) | ESM JavaScript (`node:test`) |
| `packages/cli` (`@agy-kit/cli`) | Unified CLI router (`agy-kit`), command handlers, legacy migration engine (`migrate.mjs`), and end-to-end updater (`updater.mjs`) | ESM JavaScript (`node:test`) |
| `packages/plugin` | Native Antigravity plugin, sidecar UI with Control Center card, CDP telemetry, session branching, calendar build | ESM JavaScript, `esbuild`, `react-day-picker` |
| `packages/patcher` | Electron `app.asar` & language server patcher, local desktop proxy (`:50999`), IDE/MCP integration, Custom Models preload UI | TypeScript, ESLint, Vitest, `@electron/asar`, `@modelcontextprotocol/sdk` |
| `packages/gateway` | Optional model routing gateway (`:51000`), SQLite telemetry, Chart.js web dashboard | TypeScript, `tsx`, `undici`, `chart.js` |

## Unified Data Layer

`packages/shared/src/catalog.mjs` consolidates:

1. Built-in AI provider presets
2. Baseline model pricing tables
3. User overrides stored in `kit-config.json`

Running `agy-kit config sync` projects the unified catalog atomically into:

- **Plugin**: `ai-providers.json`
- **Gateway**: `pricing.json`

## Cross-Package Coordination

- **Shared Patch Lock (`agy-kit-patch.lock`)**: Coordinates `packages/patcher` (`deploy.mjs`), `packages/plugin` (`launcher.mjs`), and `packages/cli` (`updater.mjs`) so Antigravity is never auto-relaunched while `app.asar` is being patched or restored.
- **Telemetry Ownership**: `contextUsagePreload.ts` automatically yields composer `contextRing` rendering when `packages/plugin` owns composer telemetry, preventing duplicate UI elements.
- **Control Center (`GET /api/kit-status`)**: The Sidecar Panel queries authenticated local status for both the Model Gateway (`:51000`) and Local Proxy (`:50999`).

## Data & State Paths

Paths are resolved centrally in `packages/shared/src/paths.mjs`:

| Purpose | Environment Override | Default Location |
| :--- | :--- | :--- |
| App Data Root | `ANTIGRAVITY_APP_DATA_DIR` | `~/.gemini/antigravity` |
| Plugin Install | — | `~/.gemini/config/plugins/agy-kit` |
| Plugin Data & `kit-config.json` | — | `<AppData>/plugin_data/agy-kit` |
| Sidecar Data | — | `<AppData>/sidecar_data/agy-kit` |
| Patch Lock File | — | `<AppData>/agy-kit-patch.lock` |
| Patcher Backups & State | `ANTIGRAVITY_ADDON_STATE_DIR` | Windows: `%LOCALAPPDATA%\antigravity-add-model`<br>macOS: `~/Library/Application Support/antigravity-add-model`<br>Linux: `~/.local/state/antigravity-add-model` |
| Gateway Data (SQLite) | `AG_GATEWAY_DATA_DIR` | `<AppData>/gateway` |

## Release & Version Pipeline

`scripts/release.mjs` enforces single-version integrity across the root `package.json`, `packages/shared/package.json`, and `packages/cli/package.json`:

- `npm run release:check` — Fails CI if owned manifests drift from root `package.json`.
- `npm run release:sync-version` — Syncs owned manifests to the root version.
- `npm run build:release` — Builds TypeScript packages and writes `dist/release-manifest.json` with SHA-256 checksums for release assets.
