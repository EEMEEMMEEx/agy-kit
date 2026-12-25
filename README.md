<p align="center">
  <img src="assets/logo.svg" alt="agy-kit logo" width="84" height="84" />
</p>

# agy-kit

Unified Antigravity toolkit providing a native plugin UI, authenticated control-center sidecar, CDP telemetry, session branching, an Electron `app.asar` patcher, a local proxy, and an optional model gateway under one CLI, one design system, and one release pipeline. It replaces the legacy **agy-powertools** and **antigravity-add-model** projects.

## Requirements

- Node.js `>= 22.13.0` (or Antigravity's bundled `agy-node` runtime)

## Quick Install

### One-Liner (No `git clone` required)

Downloads the latest verified GitHub Release archive, validates `SHA256SUMS.txt`, extracts into `~/.agy-kit`, and runs `agy-kit install`:

#### Windows (PowerShell)
```powershell
irm https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.ps1 | iex
# Pin version or pass arguments:
$env:AGY_KIT_VERSION='v1.12.0'; $env:AGY_KIT_ARGS='--all'; irm https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.ps1 | iex
# Uninstall:
$env:AGY_KIT_MODE='Uninstall'; irm https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.ps1 | iex
```

#### Linux / macOS / WSL
```sh
curl -fsSL https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.sh | sh
# Pin version or pass arguments:
AGY_KIT_VERSION=v1.12.0 curl -fsSL https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.sh | sh -s -- --all
# Uninstall:
curl -fsSL https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.sh | sh -s -- --uninstall --all
```

### From a Local Clone

#### Windows (PowerShell)
```powershell
.\install.ps1 --all
# Re-apply the app patch after an Antigravity update (local-only, idempotent):
.\install.ps1 --reapply
# Optional per-user logon trigger (Startup folder, no admin):
.\install.ps1 --reapply --install-autostart
# Or uninstall:
.\install.ps1 -Mode Uninstall --all
```

#### Linux / macOS / WSL
```sh
./install.sh --all
# Or uninstall:
./install.sh --uninstall --all
```

## Upgrading from Legacy Installs

If you already have `agy-powertools`, `antigravity-add-model`, or both installed:
```bash
# Preview changes without modifying disk
npx agy-kit migrate --dry-run

# Apply non-destructive migration
npx agy-kit migrate
```
- `agy-powertools` data is copied into `~/.gemini/antigravity/plugin_data/agy-kit`, `config.json` is backed up, and the legacy plugin entry is disabled so two sidecars never run simultaneously.
- `antigravity-add-model` patch backups (`ANTIGRAVITY_ADDON_STATE_DIR`) and gateway SQLite data (`AG_GATEWAY_DATA_DIR`) are preserved in-place so `agy-kit patch restore` and `agy-kit gateway` work immediately.

## CLI Reference

| Command | Description |
| :--- | :--- |
| `agy-kit init [--yes] [--dry-run] [--json]` | Interactive first-time setup wizard (modules, API keys, `migrate` + `config sync`) |
| `agy-kit install [--all\|--plugin\|--patch\|--gateway]` | Install selected components |
| `agy-kit uninstall [--all\|--plugin\|--patch]` | Uninstall / restore selected components |
| `agy-kit plugin <install\|uninstall\|status\|sync\|preview\|fork-session>` | Manage Antigravity plugin & sidecar |
| `agy-kit patch <apply\|check\|restore\|reapply\|self-test\|compat>` | Patch, verify, restore or inspect local compatibility ledger; `reapply` is local-only/idempotent |
| `agy-kit gateway <setup\|start\|stop\|status>` | Manage optional model routing gateway & dashboard |
| `agy-kit proxy <start\|stop\|status>` | Manage local desktop proxy service |
| `agy-kit ide <check\|apply\|restore\|status\|launch\|mcp>` | Configure IDE integration |
| `agy-kit mcp <model-delegation\|external-agent>` | Launch MCP servers |
| `agy-kit doctor [--repair] [--dry-run] [--yes] [--no-services] [--json]` | Run unified diagnostics (plugin, lock, `addon_settings.json`, ledger, `:50999`/`:51000` health) and safe repair |
| `agy-kit config <providers\|pricing\|sync>` | Inspect or sync unified providers & pricing to Plugin + Gateway |
| `agy-kit backup <export\|import> [file] [--redact\|--encrypt]` | Export or import configs across machines (Rust/Node parity: `__REDACTED__` preservation & `AES-256-GCM` + `scrypt`) |
| `agy-kit update <check\|prepare\|apply>` | Preflight or run end-to-end `patch restore → update → build → plugin → patch apply` |
| `agy-kit migrate [--dry-run] [--json]` | Migrate legacy installations |

## Hybrid Rust Tooling & Native Prebuilds

- Standalone Rust binaries: `agy-gateway` (HTTP/SQLite gateway), `agy-kit` (CLI with native `backup`, `migrate`, `doctor`, `update apply`, and `init` plus Node fallback via `AGY_USE_NODE_CLI=1`), and `agy-patcher` (ASAR/ledger/sidebar checks and read-only `ast-check`, plus optional offline `--features ast-oxc` using `oxc_parser`).
- Native `napi` modules (`10` crates built by `scripts/build-rust-prebuilds.mjs` and `.github/workflows/release.yml`, including `rust/plugin-hotpaths-rs` for plugin protobuf/transcript hot paths, all with pure JS fallbacks).

## Surviving Antigravity Updates

The standalone Antigravity updater replaces `resources\app.asar`, so a patched
install must be re-applied after an app update. The local-only `--reapply` /
`--auto` path detects version/hash drift, skips when already patched, preserves
existing backups, blocks without writing while Antigravity is running, and runs
a post-patch self-test. See
[Keeping the patch across Antigravity updates](docs/wiki/Patch-Survival.md) for the
approach comparison, version-compatibility table and exact commands
(including the optional per-user logon trigger).

## Development & Verification

```bash
npm install
npm run release:check
npm run build            # shared -> patcher (+ vendor) -> gateway
npm test                 # shared + cli + migrate + release tests
npm run verify:sidebar:static  # read-only check of the installed sidebar flag guard
npm run test:parity            # Rust vs Node patcher CLI + 45 AST golden fixtures
npm run test:gateway     # gateway runtime + dashboard UI tests
npm run test:patcher     # patcher + proxy + preload UI tests
npm run test:plugin      # plugin + sidecar + launcher tests
npm run test:ui          # dashboard + sidecar Playwright UI tests
npm run test:a11y        # axe-core WCAG 2.1 A/AA audit
```

### Accessibility Audit

`npm run test:a11y` runs an axe-core WCAG 2.1 Level A/AA audit in headless Chromium against three surfaces — the Gateway Dashboard (all tabs), the Gateway login page and the `agy-kit Control Center` sidecar panel — in both the dark and light themes. It covers contrast ratio, focus order and ARIA semantics, writes `a11y-report.json` (override with `A11Y_REPORT_PATH`), and is included in `npm run test:all`.

On UI changes (dashboard, sidecar UI, patcher IDE wizard, `tests/e2e/**` or the package manifests), the `.github/workflows/ui-a11y.yml` workflow runs the same audit. A failing run appends the reported rule ids, impacts and targets to the job summary; download the `a11y-report` artifact from that run to inspect every violating node, including its help URL and failure summary.

The audit is also enforced on every push and pull request to `main` by the `e2e-ui` job in `.github/workflows/ci.yml`, which is not path filtered and uploads the same `a11y-report` artifact, so a green merge always means a clean audit.
