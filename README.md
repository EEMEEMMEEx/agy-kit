<div align="center">
  <a href="https://github.com/EEMEEMMEEx/agy-kit">
    <img src="assets/hero-banner.svg" alt="agy-kit — Unified Antigravity Toolkit" width="100%" />
  </a>

  <p>
    <a href="https://github.com/EEMEEMMEEx/agy-kit/releases"><img src="https://img.shields.io/github/v/release/EEMEEMMEEx/agy-kit?style=flat-square&label=Release&color=0369a1" alt="Latest Release" /></a>
    <a href="https://github.com/EEMEEMMEEx/agy-kit/actions/workflows/ci.yml"><img src="https://github.com/EEMEEMMEEx/agy-kit/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="https://github.com/EEMEEMMEEx/agy-kit/actions/workflows/ui-a11y.yml"><img src="https://github.com/EEMEEMMEEx/agy-kit/actions/workflows/ui-a11y.yml/badge.svg" alt="UI Accessibility Audit" /></a>
    <a href="https://github.com/EEMEEMMEEx/agy-kit/actions/workflows/security.yml"><img src="https://github.com/EEMEEMMEEx/agy-kit/actions/workflows/security.yml/badge.svg" alt="Security Checks" /></a>
    <img src="https://img.shields.io/badge/Node.js-%3E%3D22.13.0-15803d?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js >= 22.13.0" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-475569?style=flat-square" alt="License Apache-2.0" /></a>
  </p>

  <p>
    <a href="#quick-start">Quick Start</a> ·
    <a href="#features">Features</a> ·
    <a href="#interface-preview">Preview</a> ·
    <a href="#workflows">Workflows</a> ·
    <a href="#cli-reference">CLI Reference</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#documentation">Docs</a>
  </p>
</div>

<p align="center">
  Everything needed to extend, monitor, patch, and route Antigravity — unified under one CLI, one design system, and one release pipeline.<br/>
  v2 consolidates the toolkit into one package (<code>src/</code> + <code>native/</code>) with <a href="#upgrading-from-legacy-installs">safe, reversible migration</a> for legacy plugin and model-addon installs.
</p>

---

## Quick Start

> **Requirements:** Node.js `>= 22.13.0` (or Antigravity's bundled `agy-node` runtime), Antigravity `2.33+`, and Windows, macOS, Linux, or WSL2.

The one-line installer downloads the latest verified release, validates `SHA256SUMS.txt`, extracts into `AGY_KIT_HOME` (`~/.agy-kit` by default), and runs `agy-kit install` — no `git clone` required. Reopen Antigravity after installing; the installer never stops or launches it.

**Windows (PowerShell)**

```powershell
irm https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.ps1 | iex
```

**Linux / macOS / WSL**

```sh
curl -fsSL https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.sh | sh
```

Verify the installation or start the guided first-run wizard:

```bash
agy-kit doctor
agy-kit init
```

<details>
  <summary><strong>Pin a version, uninstall, or install from a local clone</strong></summary>
  <br/>

  **Windows (PowerShell)**

  ```powershell
  # Pin a version and pass installer arguments:
  $env:AGY_KIT_VERSION='v<version>'; $env:AGY_KIT_ARGS='--all'; irm https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.ps1 | iex

  # Install from a local clone:
  .\install.ps1 --all
  .\install.ps1 --reapply --check
  .\install.ps1 --reapply
  .\install.ps1 --reapply --install-autostart

  # Uninstall:
  $env:AGY_KIT_MODE='Uninstall'; irm https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.ps1 | iex
  ```

  **Linux / macOS / WSL**

  ```sh
  # Pin a version:
  AGY_KIT_VERSION=v<version> curl -fsSL https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.sh | sh -s -- --all

  # Install from a local clone:
  ./install.sh --all

  # Uninstall:
  curl -fsSL https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.sh | sh -s -- --uninstall --all
  ```
</details>

<details id="upgrading-from-legacy-installs">
  <summary><strong>Upgrade from a legacy install</strong></summary>
  <br/>

  ```bash
  # Preview changes without writing to disk
  npx agy-kit migrate --dry-run

  # Apply the two-phase journaled migration (read-only WAL-safe SQLite snapshot)
  npx agy-kit migrate

  # Roll back to v1 before finalizing, or remove the rollback bundle
  npx agy-kit migrate --rollback-v1 --dry-run
  npx agy-kit migrate --finalize
  ```

  - Legacy plugin data and configs move into the unified state root (`AGY_KIT_STATE_DIR`) under schema-v2 `config.json`; secrets stay in the OS credential vault.
  - Legacy patch backups and gateway SQLite data are verified before cutover and retained under `backups/rollback-v1/<id>/` until `agy-kit migrate --finalize` removes the rollback bundle.
</details>

## Features

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>Native Plugin &amp; Control Center</strong><br/>
      Authenticated sidecar panel, CDP telemetry, session branching, 53-week usage dashboard, multi-language UI, and live service health for <code>:50999</code> / <code>:51000</code>.
    </td>
    <td width="50%" valign="top">
      <strong>Safe <code>app.asar</code> Patcher &amp; Patch Engine</strong><br/>
      State-schema-3 declarative engine, anchored AST preflight, verified backups, drift refusal, automatic rollback, shared <code>agy-kit-patch.lock</code>, compatibility ledger, and idempotent <code>--reapply</code>.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Local Proxy &amp; Model Gateway</strong><br/>
      Loopback desktop proxy (<code>:50999</code>) and optional routing gateway (<code>:51000</code>, dashboard <code>:51001</code>) with SQLite telemetry, fallback chains, and Custom Models.
    </td>
    <td width="50%" valign="top">
      <strong>Unified Catalog &amp; Config v2</strong><br/>
      Single provider preset and pricing source projected atomically into Plugin and Gateway via <code>config sync</code>; schema-v2 <code>config.json</code> under one state root with atomic writes, redacted JSONL logs, and OS credential vault.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Hybrid Rust Tooling</strong><br/>
      Standalone <code>agy-kit</code>, <code>agy-gateway</code>, and <code>agy-patcher</code> binaries plus 10 active <code>napi</code> crates in <code>native/</code> — every accelerator keeps a pure JS fallback.
    </td>
    <td width="50%" valign="top">
      <strong>Safe Lifecycle, Backups &amp; Migration</strong><br/>
      Two-phase journaled migration with crash-safe <code>--rollback-v1</code>, <code>AES-256-GCM</code> + <code>scrypt</code> encrypted backups with <code>__REDACTED__</code> preservation, 6-component dependency-ordered installer, and <code>doctor --repair</code>.
    </td>
  </tr>
</table>

**New in v2.0**

- **Single-package layout:** `src/` (core, installer, cli, shared, features) and `native/` under one root `package.json` aligned on TypeScript `^6.0.3`, with one test manifest (`tests/run.mjs`).
- **Journaled migration:** `agy-kit migrate` snapshots SQLite read-only, migrates legacy state in two phases, and supports crash-safe `--rollback-v1` and explicit `--finalize`.
- **Declarative patch engine:** state-schema-3 apply/restore with drift refusal, verified-backup rebuild, never-patch-twice skipping, compatibility ledger, and automatic rollback.

## Interface Preview

<table>
  <tr>
    <th width="50%">Custom Models Manager</th>
    <th width="50%">Model Gateway Dashboard</th>
  </tr>
  <tr>
    <td align="center">
      <a href="src/features/patcher/assets/model_manager.jpg">
        <img src="src/features/patcher/assets/model_manager.jpg" alt="Custom Models manager grouped by provider with search, local discovery, import, export, and remote gateway controls" width="100%" />
      </a>
      <br/><sub>Provider groups, model discovery, import/export, and remote gateway controls.</sub>
    </td>
    <td align="center">
      <a href="src/features/patcher/assets/model_gateway.jpg">
        <img src="src/features/patcher/assets/model_gateway.jpg" alt="Model Gateway dashboard showing default model routing, custom alias mappings, fallback configuration, and context window controls" width="100%" />
      </a>
      <br/><sub>Default routing, alias mappings, fallback chains, and context window limits.</sub>
    </td>
  </tr>
</table>

<details>
  <summary><strong>More previews: Model Editor &amp; Remote Gateway</strong></summary>
  <br/>
  <table>
    <tr>
      <th width="50%">Add Custom Model Editor</th>
      <th width="50%">Remote Gateway Connection</th>
    </tr>
    <tr>
      <td align="center">
        <a href="src/features/patcher/assets/model_editor.jpg">
          <img src="src/features/patcher/assets/model_editor.jpg" alt="Add custom model dialog with provider, API format, model ID, test connection, and fetch provider models controls" width="100%" />
        </a>
        <br/><sub>Configure a provider, choose an API format, and discover models.</sub>
      </td>
      <td align="center">
        <a href="src/features/patcher/assets/remote_gateway.jpg">
          <img src="src/features/patcher/assets/remote_gateway.jpg" alt="Remote gateway dialog with gateway URL, masked token, dashboard URL, connection test, and model alias import" width="100%" />
        </a>
        <br/><sub>Connect a gateway, test the link, and import model aliases.</sub>
      </td>
    </tr>
  </table>
</details>

## Everyday Workflows

| Task | Commands |
| :--- | :--- |
| Guided first-time setup | `agy-kit init` |
| Health check and safe auto-repair | `agy-kit doctor` → `agy-kit doctor --repair` |
| Re-apply the app patch after an Antigravity update (local-only) | `agy-kit patch reapply --check` → `agy-kit patch reapply` |
| Full update orchestration (restore → update → build → plugin → patch) | `agy-kit update apply --dry-run` → `agy-kit update apply` |
| Encrypted backup and restore | `agy-kit backup export --encrypt --passphrase <pw>` → `agy-kit backup import <file> --passphrase <pw>` |
| Sync unified providers and pricing | `agy-kit config providers` → `agy-kit config sync` |
| Migrate a legacy install | `agy-kit migrate --dry-run` → `agy-kit migrate` |
| Manage gateway or local proxy | `agy-kit gateway status` · `agy-kit proxy status` |

## CLI Reference

| Command | Description |
| :--- | :--- |
| `agy-kit init` | Interactive first-time setup wizard (`--yes`, `--dry-run`, `--json`, `--skip-migrate`, `--skip-install`) |
| `agy-kit install` | Install selected components (`--all`, `--plugin`, `--patch`, `--gateway`, `--proxy`, `--ide`, `--autostart`, `--dry-run`) |
| `agy-kit uninstall` | Uninstall / restore components (`--all`, `--dry-run`, `--keep-settings`, `--purge-data`) |
| `agy-kit plugin` | Manage plugin & sidecar (`install`, `uninstall`, `status`, `sync`, `preview`, `fork-session`) |
| `agy-kit patch` | Patch & inspect `app.asar` (`apply`, `check`, `restore`, `reapply`, `self-test`, `compat`) |
| `agy-kit gateway` | Manage optional model routing gateway & dashboard (`setup`, `start`, `stop`, `status`) |
| `agy-kit proxy` | Manage local desktop proxy service (`start`, `stop`, `status`) |
| `agy-kit ide` | Configure IDE integration (`check`, `apply`, `restore`, `status`, `launch`, `mcp`) |
| `agy-kit mcp` | Launch MCP servers (`model-delegation`, `external-agent`) |
| `agy-kit doctor` | Run unified diagnostics & safe repair (`--repair`, `--dry-run`, `--yes`, `--json`) |
| `agy-kit config` | Inspect or sync unified providers & pricing (`providers`, `pricing`, `sync`) |
| `agy-kit backup` | Export / import configs (`export`, `import`; `--redact`, `--encrypt --passphrase <pw>`, `__REDACTED__` parity) |
| `agy-kit update` | Preflight or run `patch restore → update → build → plugin → patch apply` (`check`, `prepare`, `apply`) |
| `agy-kit migrate` | Two-phase journaled migration (`--dry-run`, `--resume`, `--rollback-v1`, `--finalize`, `--json`) |

## Architecture

```mermaid
flowchart LR
  CLI["bin/agy-kit.mjs (Node 22.13+)"] --> Core["src/core (config v2, locks, logging, state layout)"]
  CLI --> Installer["src/installer (6 components, journaled apply/rollback)"]
  CLI --> Features["src/features (plugin, patcher, gateway, patch, routing, accounts, models)"]
  Features --> Core
  Native["native/ (agy-kit, agy-gateway, agy-patcher + 10 napi crates)"] -. "accelerates (JS fallback)" .-> Core
  Native -. "accelerates (JS fallback)" .-> Features
```

- **Single-package layout:** `src/` (core, installer, cli, shared, features) and `native/` live under one root `package.json`, aligned on TypeScript `^6.0.3` with one test manifest (`tests/run.mjs`).
- **Standalone Rust binaries:** `agy-kit` (native `backup`, `migrate`, `doctor`, `update apply`, and `init` with Node fallback via `AGY_USE_NODE_CLI=1`), `agy-gateway` (HTTP/SQLite gateway), and `agy-patcher` (ASAR, ledger, sidebar checks, and read-only `ast-check` with optional offline `--features ast-oxc` using `oxc_parser`).
- **Native `napi` modules:** `10` active crates built by `scripts/build-rust-prebuilds.mjs` and `.github/workflows/release.yml` (including `native/plugin-hotpaths-rs` for protobuf and transcript hot paths), each keeping a pure JS fallback.

<details>
  <summary><strong>State &amp; data paths</strong></summary>
  <br/>

  | Purpose | Environment override | Default location |
  | :--- | :--- | :--- |
  | Core state root (`config.json` v2, `state/`, `backups/`, `logs/`, `run/`) | `AGY_KIT_STATE_DIR` | Windows: `%LOCALAPPDATA%\agy-kit`<br/>macOS: `~/Library/Application Support/agy-kit`<br/>Linux: `~/.local/state/agy-kit` |
  | Program home | `AGY_KIT_HOME` | `~/.agy-kit` |
  | App data root | `AGY_KIT_APP_DATA_DIR` | `~/.gemini/antigravity` |
  | Plugin install | — | `~/.gemini/config/plugins/agy-kit` |
  | Plugin data (`kit-config.json`, `settings.json`, `custom-i18n.json`) | — | `<AppData>/plugin_data/agy-kit` |
  | Sidecar data | — | `<AppData>/sidecar_data/agy-kit` |
  | Shared patch lock | — | `<AppData>/agy-kit-patch.lock` |
  | Gateway data (SQLite) | `AGY_KIT_GATEWAY_DATA_DIR` | `<AppData>/gateway` |
</details>

## Surviving Antigravity Updates

Standalone Antigravity updates replace `resources\app.asar`. The local-only `--reapply` / `--auto` workflow (also available as `agy-kit patch reapply`) detects version and hash drift, skips when already patched, preserves older backups, blocks without writing while Antigravity is running, and runs a post-patch self-test with automatic rollback.

See **[Keeping the patch across Antigravity updates](docs/wiki/Patch-Survival.md)** for the compatibility table, drift states, and per-user logon trigger commands.

## Development & Verification

Run `npm install`, `npm run release:check`, `npm run build`, and `npm test` for the core loop. Every push and pull request to `main` enforces tests, lint, typecheck, and headless Chromium **WCAG 2.1 Level A/AA** accessibility checks.

<details>
  <summary><strong>All Development Scripts &amp; Accessibility Audit Details</strong></summary>
  <br/>

  ```bash
  npm install
  npm run release:check          # Verify single version source across owned manifests
  npm run build                  # shared -> patcher (+ vendor) -> gateway
  npm test                       # Unified tests/run.mjs (v2 core, safety, integration, shared, CLI)
  npm run test:v2                # v2 suites: characterization, core, features, cliUnit, safety, integration
  npm run verify:legacy          # Legacy-name scan (v2 scope)
  npm run verify:sidebar:static  # Read-only check of the installed sidebar flag guard
  npm run test:parity            # Rust vs Node patcher CLI + AST golden fixtures
  npm run test:gateway           # Gateway runtime + dashboard UI tests
  npm run test:patcher           # Patcher + proxy + preload UI tests
  npm run test:plugin            # Plugin + sidecar + launcher tests
  npm run test:ui                # Dashboard + sidecar Playwright UI tests
  npm run test:a11y              # axe-core WCAG 2.1 A/AA audit
  npm run test:all               # Run every test suite
  ```

  **Accessibility Audit**

  `npm run test:a11y` runs an `axe-core` WCAG 2.1 Level A/AA audit in headless Chromium against the Gateway Dashboard (all tabs), the Gateway login page, and the `agy-kit Control Center` sidecar panel in both dark and light themes. It writes `a11y-report.json` (override with `A11Y_REPORT_PATH`) and is included in `npm run test:all`.

  On UI changes, `.github/workflows/ui-a11y.yml` runs the same audit and uploads the `a11y-report` artifact (with rule IDs, impacts, and targets in the job summary on failure). The `e2e-ui` job in `.github/workflows/ci.yml` enforces it on every push and pull request to `main`.
</details>

## Documentation

| Guide | What's inside |
| :--- | :--- |
| [Wiki Home](docs/wiki/Home.md) | Overview, key capabilities, and requirements |
| [Installation](docs/wiki/Installation.md) | Fresh setup, component installs, uninstall, and legacy migration |
| [CLI Usage & Commands](docs/wiki/CLI-Usage-and-Commands.md) | Workflows and complete flag reference |
| [Architecture](docs/wiki/Architecture.md) | Single-package layout (`src/`, `native/`), data paths, and lock coordination |
| [Patch Survival](docs/wiki/Patch-Survival.md) | Update compatibility table, drift states, and autostart |
| [Troubleshooting](docs/wiki/Troubleshooting.md) | Recovery, port conflicts, and diagnostics |
| [Security Policy](SECURITY.md) | Vulnerability reporting and architecture security boundaries |
| [License & Notices](LICENSE) | Apache-2.0 license and component MIT notices in [NOTICE](NOTICE) |
| [Changelog](CHANGELOG.md) | Release history and changes |

---

<p align="center">
  <sub>Licensed under <a href="LICENSE">Apache-2.0</a> (component MIT notices in <a href="NOTICE">NOTICE</a>) · <a href="https://github.com/EEMEEMMEEx/agy-kit/releases">Releases</a> · Built on the legacy plugin and model-addon projects.</sub>
</p>
