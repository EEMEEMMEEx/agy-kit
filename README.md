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
$env:AGY_KIT_VERSION='v1.11.2'; $env:AGY_KIT_ARGS='--all'; irm https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.ps1 | iex
# Uninstall:
$env:AGY_KIT_MODE='Uninstall'; irm https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.ps1 | iex
```

#### Linux / macOS / WSL
```sh
curl -fsSL https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.sh | sh
# Pin version or pass arguments:
AGY_KIT_VERSION=v1.11.2 curl -fsSL https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.sh | sh -s -- --all
# Uninstall:
curl -fsSL https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.sh | sh -s -- --uninstall --all
```

### From a Local Clone

#### Windows (PowerShell)
```powershell
.\install.ps1 --all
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
| `agy-kit patch <apply\|check\|restore>` | Patch or restore Electron `app.asar` & language server |
| `agy-kit gateway <setup\|start\|stop\|status>` | Manage optional model routing gateway & dashboard |
| `agy-kit proxy <start\|stop\|status>` | Manage local desktop proxy service |
| `agy-kit ide <check\|apply\|restore\|status\|launch\|mcp>` | Configure IDE integration |
| `agy-kit mcp <model-delegation\|external-agent>` | Launch MCP servers |
| `agy-kit doctor [--repair]` | Run unified diagnostics across plugin, patch, and gateway |
| `agy-kit config <providers\|pricing\|sync>` | Inspect or sync unified providers & pricing to Plugin + Gateway |
| `agy-kit backup <export\|import> [file]` | Export or import configs across machines (`--redact` \| `--encrypt`) |
| `agy-kit update <check\|prepare\|apply>` | Preflight or run end-to-end `patch restore → update → build → plugin → patch apply` |
| `agy-kit migrate [--dry-run] [--json]` | Migrate legacy installations |

## Development & Verification

```bash
npm install
npm run release:check
npm run build
npm test              # shared + cli + migrate + release tests
npm run test:gateway  # gateway runtime + dashboard UI tests
npm run test:patcher  # patcher + proxy + preload UI tests
npm run test:plugin   # plugin + sidecar + launcher tests
```
