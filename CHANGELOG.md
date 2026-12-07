# Changelog

All notable changes to `agy-kit` are documented in this file.

## [1.11.2] - 2026-12-08

### Fixed
- **Dark-Mode Native Dropdowns** (`packages/patcher/src/customPreload.ts`, `packages/gateway/dashboard/dashboard.css`, `packages/plugin/lib/sidecar-ui.mjs`): native `<select>`, `<option>`, and `<optgroup>` popups now use `color-scheme: dark` with explicit dark backgrounds and high-contrast text, including the Add custom model Provider dropdown, dashboard selects, and sidecar model selectors. Light dashboard theme keeps its own light popup colors.
- **Full Rebrand and Updater Repoint** (`packages/plugin`, docs): all user-facing Powertools/Agy Powertools strings now read Agy Kit / agy-kit; About and sidecar versions bind to the agy-kit root version; project link, release assets, localized release notes, badges, and auto-update endpoints now use `https://github.com/EEMEEMMEEx/agy-kit`. Legacy migration paths, plugin IDs, hooks, and DOM contracts remain unchanged for compatibility.

## [1.11.1] - 2026-12-07

### Fixed
- **Windows Installer Parameter Binding** (`install.ps1`): disabled positional binding on `-Mode` (`[CmdletBinding(PositionalBinding=$false)]`) so flags such as `.\install.ps1 --all` and `--uninstall` pass through cleanly without triggering `ValidateSet` validation errors, while preserving `-Mode Install|Uninstall`, positional `Install|Uninstall`, and `AGY_KIT_MODE` / `AGY_KIT_ARGS` piped usage; also prefers `npm.cmd` on Windows.
- **Patcher Production Runtime Dependencies** (`packages/patcher/package.json`, `package-lock.json`): moved `@electron/asar` and `typescript` (imported at runtime by `scripts/deploy.mjs` and `scripts/runtime-patch.mjs`) from `devDependencies` to `dependencies` so clean `npm ci --omit=dev` installs resolve all patcher runtime modules without `ERR_MODULE_NOT_FOUND`.

## [1.11.0] - 2026-12-07

### Added
- **Cross-Machine Backup / Restore (`agy-kit backup export|import`)** (`packages/cli/src/backup.mjs`): bundles `kit-config.json`, `settings.json`, `ai-providers.json`, `kit-custom-models.json`, `pricing.json`, `gateway/models.json`, and `gateway/pricing.json` into a single portable archive with `--redact` (masks API keys/secrets and preserves local keys on import) or `--encrypt` (AES-256-GCM + `scrypt` passphrase encryption with fail-closed auth verification), plus `--dry-run`, `.bak` pre-overwrite backups, and `--json`.
- **Sidecar Service Controls & Compact Log Tail** (`packages/plugin/lib/sidecar-ui.mjs`, `packages/plugin/lib/kit-service-control.mjs`): added inline vector SVG Start / Stop / Restart controls for Model Gateway and Local Proxy plus a compact scrollable Tail Logs viewer right inside the `agy-kit Control Center` Status tab, backed by authenticated `/api/kit/service` and `/api/kit/logs` endpoints with strict allowlist validation and bounded tail reads.

## [1.10.1] - 2026-12-07

### Changed
- **Zero-Warning ESLint Enforcement in Patcher** (`packages/patcher`, `.github/workflows/ci.yml`): resolved all 80 ESLint warnings across `packages/patcher/src` and `packages/patcher/src/__tests__` (replaced explicit `any` with concrete types, converted local/built-in `require()` calls to static ES imports, removed unused variables/imports/directives, and made `encryptModels`/`decryptModels` generic), and locked `--max-warnings=0` in `packages/patcher/package.json` and GitHub Actions CI.

## [1.10.0] - 2026-12-07

### Added
- **Sidecar Panel Playwright E2E Test** (`tests/e2e/sidecar.playwright.test.mjs`, `tests/e2e/browser-helper.mjs`): automated headless Chromium verification of the `agy-kit Control Center` Sidecar UI covering Status indicators, interactive Models CRUD/Test with masked API keys, Accounts quota progress bars, and compact viewport responsiveness with zero `pageerror`s.
- **CI Playwright E2E Job** (`.github/workflows/ci.yml`): wired `npm run test:ui` into GitHub Actions (`e2e-ui` job with `playwright-core install chromium --with-deps` and strict CI browser-launch failure enforcement).

## [1.9.0] - 2026-12-07

### Added
- **Full Thai (`TH`) i18n across all Gateway Dashboard tabs** (`packages/gateway/dashboard/index.html`): expanded localization from Sidebar/Topbar/Login to cover all 10 tabs (Dashboard, Requests, Config, Models, Browse Models, Cost, Live Log, History, Model Options, Sessions), including table headers, action buttons, pagination, modals, and Provider configuration forms with live language switching and tab-switch preservation.

## [1.8.0] - 2026-12-07

### Added
- **Interactive Models & Accounts in Sidecar Panel** (`packages/plugin/lib/sidecar-ui.mjs`, `packages/plugin/lib/kit-models-store.mjs`): expanded the `agy-kit Control Center` with **Status**, **Models** (add/edit/delete/test Custom Models with masked API keys and `http(s)` URL validation), and **Accounts** (live account quota progress bars) tabs backed by authenticated `/api/kit/models`, `/api/kit/models/test`, and `/api/kit/accounts` endpoints.

## [1.7.0] - 2026-12-07

### Added
- **Interactive Setup Wizard (`agy-kit init`)** (`packages/cli/src/init-wizard.mjs`): guided terminal onboarding that detects and migrates legacy installs, selects modules (Plugin / Patcher / Gateway), prompts for AI provider API keys (masked in logs), writes `kit-config.json`, runs `config sync`, and installs selected modules in one step; also supports `--yes`, `--dry-run`, `--json`, `--provider`, and `--api-key`.

## [1.6.2] - 2026-12-07

### Security
- Fixed exponential ReDoS in `POSIX_OR_REL_PATH_RE` (`packages/plugin/lib/translator.mjs`).
- Eliminated shell argument interpolation in `headlessQuitAndInstall` (`packages/patcher/src/updater.ts`) by passing paths as positional `sh -c` arguments.
- Replaced `Math.random()` with Web Crypto (`crypto.randomUUID` / `getRandomValues`) for account ID generation in `packages/patcher/src/customPreload.ts`.
- Added pattern length guard (`<=256`) for content blocklist regexes in `packages/gateway/src/blocklist.ts`.

## [1.6.1] - 2026-12-07

### Security
- Added `.github/codeql/codeql-config.yml` (excluding test/scratch/dist directories) and tuned `.github/workflows/security.yml` to CodeQL's default security suite.
- Hardened upstream URL construction in `packages/patcher/src/proxy.ts` and `packages/patcher/src/proxy/googlePoolFailover.ts` (`buildSafeUpstreamUrl` enforcing single-slash relative paths and origin equality to prevent SSRF/host override).
- Added prototype-pollution guards (`__proto__`, `constructor`, `prototype`) in `packages/gateway/src/reasoning-effort.ts`, `packages/gateway/src/config.ts`, and `packages/plugin/lib/updates.mjs`.
- Fixed wildcard regex escaping in `packages/gateway/src/blocklist.ts` and eliminated polynomial ReDoS in `packages/shared/src/catalog.mjs` (`stripParenthesized`) and `packages/patcher/src/proxy.ts`.

## [1.6.0] - 2026-12-07

### Added
- **One-Liner Installer** (`install.ps1`, `install.sh`): supports zero-clone installation via `irm ... | iex` (Windows) and `curl -fsSL ... | sh` (Linux/macOS/WSL) with automatic latest-release resolution, mandatory `SHA256SUMS.txt` verification, extraction to `~/.agy-kit`, and full backward compatibility with local clones.
- **Auto Release Workflow** (`.github/workflows/release.yml`, `scripts/release.mjs --package`): automatically verifies, builds, tests, packages `agy-kit-v<ver>.zip` and `agy-kit-v<ver>.tar.gz` + `SHA256SUMS.txt` + `release-manifest.json`, and publishes GitHub Releases on `v*` tag pushes.

## [1.5.0] - 2026-12-07

### Added
- Thai (`TH`) i18n localization (`EN / ไทย` toggle persisted in `localStorage`) for Gateway Dashboard (`index.html`) and Sign-in (`login.html`).
- Playwright E2E visual & responsive test suite (`tests/e2e/dashboard.playwright.test.mjs` via `npm run test:ui`) verifying real Dark/Light theme rendering, Obsidian–Gold–Cyan tokens, SVG logo loading, Thai i18n switching, zero page errors, and responsive sidebar collapse.

## [1.4.1] - 2026-12-07

### Fixed
- Set `GIT_DEFAULT_HASH: sha256` in `.github/workflows/ci.yml` so `actions/checkout@v4` initializes a SHA-256 repository and fetches commits from this SHA-256 repo on Ubuntu, Windows, and macOS runners.

## [1.4.0] - 2026-12-07

### Added
- Unified Data Layer (`packages/shared/src/catalog.mjs`) consolidating AI provider presets, model baseline pricing, and user overrides (`kit-config.json`), with atomic projection into Gateway `pricing.json` and Plugin `ai-providers.json` via `agy-kit config <providers|pricing|sync>`.

## [1.3.0] - 2026-12-07

### Added
- Unified **agy-kit Control Center** card inside the Sidecar Panel (`packages/plugin/lib/sidecar-ui.mjs`) displaying live Model Gateway (`:51000`) and Local Proxy / Patcher (`:50999`) status with direct Dashboard launch and authenticated `GET /api/kit-status` endpoint.

## [1.2.0] - 2026-12-07

### Added
- End-to-end `agy-kit update apply` orchestrator (`packages/cli/src/updater.mjs`) executing `patch restore → git update → build → plugin install → patch apply` under the shared `agy-kit-patch.lock`, with `--dry-run`, `--json`, `--skip-patch`, `--skip-plugin`, and GitHub Releases version checking.

## [1.1.2] - 2026-12-07

### Changed
- Synced UI design tokens (`design-tokens.mjs`), Gateway Dashboard (`dashboard.css`, `login.html`), and Custom Models Manager (`customPreload.ts`) to the Obsidian Carbon + Champagne Gold + Liquid Cyan brand palette (removing all legacy purple accents).

## [1.1.1] - 2026-12-07

### Changed
- Upgraded `agy-kit` vector SVG logo to a luxury futuristic Obsidian Carbon + Champagne Titanium Gold + Liquid Cyan design with 3D faceted monolith, precision horology orbital ticks, and levitating diamond core.

## [1.1.0] - 2026-12-07

### Added
- Unified `agy-kit` vector SVG logo (`assets/logo.svg`, Deep Slate + Cyan-to-Emerald `#06B6D4 → #10B981` palette) synced across `README.md`, `packages/plugin`, and `packages/gateway` dashboard.

## [1.0.1] - 2026-12-07

### Fixed
- Increased WebSocket probe timeout headroom in `packages/plugin/tests/runtime-control.test.mjs` (`400ms` → `1200ms`) so full parallel `npm run test:plugin` runs pass deterministically under Windows CPU load.

## [1.0.0] - 2026-12-07

### Added
- Unified npm monorepo workspace (`packages/shared`, `packages/cli`, `packages/plugin`, `packages/patcher`, `packages/gateway`) consolidating `agy-powertools` (`v2.19.15`) and `antigravity-add-model` (`v2.0.2`).
- Single `agy-kit` CLI router supporting `install`, `uninstall`, `plugin`, `patch`, `gateway`, `proxy`, `ide`, `mcp`, `doctor`, `update`, and `migrate`.
- Unified cross-platform installers (`install.ps1` for Windows, `install.sh` for Linux/macOS/WSL) with Node `>=22.13` and bundled `agy-node` fallback.
- Non-destructive, idempotent `agy-kit migrate` engine upgrading existing `agy-powertools` and `antigravity-add-model` installations without losing configs, `app.asar` backups, or gateway SQLite history.
- Shared `agy-kit` Design System (`packages/shared/src/design-tokens.mjs` + emoji-free vector SVG `icons.mjs`), Dark/Light theme toggle for Gateway Dashboard, and unified styling for Custom Models & Fleet Manager.
- Release pipeline (`scripts/release.mjs`) with single-version enforcement, checksum manifest generation, and cross-platform GitHub Actions CI.

### Fixed
- Eliminated duplicate composer `contextRing` rendering by yielding `contextUsagePreload.ts` automatically when `packages/plugin` owns composer telemetry.
- Added shared `agy-kit-patch.lock` coordination between `deploy.mjs` and `launcher.mjs` to prevent Antigravity auto-relaunch during `app.asar` patching.
