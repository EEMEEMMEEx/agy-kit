<div align="center">
  <a href="https://github.com/EEMEEMMEEx/agy-kit">
    <img src="assets/hero-banner.svg" alt="agy-kit — Unified Antigravity Toolkit" width="100%" />
  </a>

  <p>
    <a href="https://github.com/EEMEEMMEEx/agy-kit/releases"><img src="https://img.shields.io/github/v/release/EEMEEMMEEx/agy-kit?style=flat-square&label=Release&color=0ea5e9" alt="Latest Release" /></a>
    <a href="https://github.com/EEMEEMMEEx/agy-kit/actions/workflows/ci.yml"><img src="https://github.com/EEMEEMMEEx/agy-kit/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="https://github.com/EEMEEMMEEx/agy-kit/actions/workflows/ui-a11y.yml"><img src="https://github.com/EEMEEMMEEx/agy-kit/actions/workflows/ui-a11y.yml/badge.svg" alt="UI Accessibility Audit" /></a>
    <a href="https://github.com/EEMEEMMEEx/agy-kit/actions/workflows/security.yml"><img src="https://github.com/EEMEEMMEEx/agy-kit/actions/workflows/security.yml/badge.svg" alt="Security Checks" /></a>
    <img src="https://img.shields.io/badge/Node.js-%3E%3D22.13.0-16a34a?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js >= 22.13.0" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-475569?style=flat-square" alt="License Apache-2.0" /></a>
  </p>

  <p>
    <a href="#highlights">Highlights</a> ·
    <a href="#interface-preview">Preview</a> ·
    <a href="#quick-install">Quick Install</a> ·
    <a href="#cli-reference">CLI Reference</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#documentation">Docs</a>
  </p>
</div>

<p align="center">
  Everything you need to extend, monitor, patch, and route Antigravity — unified under one CLI, one design system, and one release pipeline.<br/>
  Replaces legacy plugin and model-addon installs with <a href="#upgrading-from-legacy-installs">non-destructive migration</a>.
</p>

---

## Highlights

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>Native Plugin &amp; Control Center</strong><br/>
      Authenticated sidecar panel, CDP telemetry, session branching, multi-language UI, and live service health for <code>:50999</code> / <code>:51000</code>.
    </td>
    <td width="50%" valign="top">
      <strong>Safe Electron <code>app.asar</code> Patcher</strong><br/>
      Anchored AST preflight, transactional swap/rollback, shared <code>agy-kit-patch.lock</code>, compatibility ledger, and idempotent <code>--reapply</code>.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Local Proxy &amp; Model Gateway</strong><br/>
      Loopback desktop proxy (<code>:50999</code>) and optional routing gateway (<code>:51000</code>) with SQLite telemetry, fallback chains, and web dashboard.
    </td>
    <td width="50%" valign="top">
      <strong>Unified Catalog &amp; Config Sync</strong><br/>
      Single provider preset and pricing source projected atomically from <code>kit-config.json</code> into both Plugin and Gateway via <code>config sync</code>.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Hybrid Rust Tooling</strong><br/>
      Standalone <code>agy-kit</code>, <code>agy-gateway</code>, and <code>agy-patcher</code> binaries plus <code>10</code> native <code>napi</code> crates — all with pure JS fallbacks.
    </td>
    <td width="50%" valign="top">
      <strong>Encrypted Backups &amp; Diagnostics</strong><br/>
      <code>AES-256-GCM</code> + <code>scrypt</code> config backups, ID-matched <code>__REDACTED__</code> preservation, <code>doctor --repair</code>, and WCAG 2.1 AA audits.
    </td>
  </tr>
</table>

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
  <summary><strong>More Preview: Add Custom Model Editor</strong></summary>
  <br/>
  <p align="center">
    <a href="src/features/patcher/assets/model_editor.jpg">
      <img src="src/features/patcher/assets/model_editor.jpg" alt="Add custom model modal editor with provider, API format, model ID, test connection, and fetch provider models" width="88%" />
    </a>
  </p>
</details>

## Quick Install

> **Requirement:** Node.js `>= 22.13.0` (or Antigravity's bundled `agy-node` runtime).

Downloads the latest verified GitHub Release archive, validates `SHA256SUMS.txt`, extracts into `~/.agy-kit`, and runs `agy-kit install` — **no `git clone` required**.

**Windows (PowerShell)**

```powershell
irm https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.ps1 | iex

# Pin a specific version or pass installer arguments:
$env:AGY_KIT_VERSION='v<version>'; $env:AGY_KIT_ARGS='--all'; irm https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.ps1 | iex

# Uninstall:
$env:AGY_KIT_MODE='Uninstall'; irm https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.ps1 | iex
```

**Linux / macOS / WSL**

```sh
curl -fsSL https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.sh | sh

# Pin a specific version or pass installer arguments:
AGY_KIT_VERSION=v<version> curl -fsSL https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.sh | sh -s -- --all

# Uninstall:
curl -fsSL https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.sh | sh -s -- --uninstall --all
```

<details>
  <summary><strong>Install from a Local Clone</strong></summary>
  <br/>

  **Windows (PowerShell)**

  ```powershell
  .\install.ps1 --all
  # Re-apply the app patch after an Antigravity update (local-only, idempotent):
  .\install.ps1 --reapply
  # Optional per-user logon trigger (Startup folder, no admin):
  .\install.ps1 --reapply --install-autostart
  # Uninstall:
  .\install.ps1 -Mode Uninstall --all
  ```

  **Linux / macOS / WSL**

  ```sh
  ./install.sh --all
  # Uninstall:
  ./install.sh --uninstall --all
  ```
</details>

<details id="upgrading-from-legacy-installs">
  <summary><strong>Upgrading from Legacy Installs</strong></summary>
  <br/>

  ```bash
  # Preview changes without modifying disk
  npx agy-kit migrate --dry-run

  # Apply two-phase journaled migration (read-only WAL-safe SQLite snapshot)
  npx agy-kit migrate

  # Roll back locally to v1 before finalizing, or remove the rollback bundle
  npx agy-kit migrate --rollback-v1 --dry-run
  npx agy-kit migrate --finalize
  ```

  - Legacy plugin data and configs migrate into the unified state root (`AGY_KIT_STATE_DIR`) under schema-v2 `config.json`, keeping secrets strictly in the OS credential vault.
  - Legacy patch backups and gateway SQLite data are verified before cutover and retained under `backups/rollback-v1/<id>/` until you explicitly run `agy-kit migrate --finalize`.
</details>

## CLI Reference

| Command | Description |
| :--- | :--- |
| `agy-kit init` | Interactive first-time setup wizard (`--yes`, `--dry-run`, `--json`) |
| `agy-kit install` | Install selected components (`--all`, `--plugin`, `--patch`, `--gateway`) |
| `agy-kit uninstall` | Uninstall / restore components (`--all`, `--plugin`, `--patch`) |
| `agy-kit plugin` | Manage plugin & sidecar (`install`, `uninstall`, `status`, `sync`, `preview`, `fork-session`) |
| `agy-kit patch` | Patch & inspect `app.asar` (`apply`, `check`, `restore`, `reapply`, `self-test`, `compat`) |
| `agy-kit gateway` | Manage optional model routing gateway & dashboard (`setup`, `start`, `stop`, `status`) |
| `agy-kit proxy` | Manage local desktop proxy service (`start`, `stop`, `status`) |
| `agy-kit ide` | Configure IDE integration (`check`, `apply`, `restore`, `status`, `launch`, `mcp`) |
| `agy-kit mcp` | Launch MCP servers (`model-delegation`, `external-agent`) |
| `agy-kit doctor` | Run unified diagnostics & safe repair (`--repair`, `--dry-run`, `--yes`, `--no-services`, `--json`) |
| `agy-kit config` | Inspect or sync unified providers & pricing (`providers`, `pricing`, `sync`) |
| `agy-kit backup` | Export / import configs (`--redact`, `--encrypt` with `AES-256-GCM` + `scrypt`, `__REDACTED__` parity) |
| `agy-kit update` | Preflight or run `patch restore -> update -> build -> plugin -> patch apply` (`check`, `prepare`, `apply`) |
| `agy-kit migrate` | Migrate legacy installations non-destructively (`--dry-run`, `--json`) |

## Architecture

```mermaid
flowchart LR
  CLI["agy-kit CLI (bin/agy-kit.mjs / Rust)"] --> Core["src/core (config v2, locks, logger)"]
  Core --> Plugin["Plugin & Control Center Sidecar"]
  Core --> Patcher["Electron app.asar Patcher"]
  Core --> Proxy["Local Desktop Proxy (:50999)"]
  Core --> Gateway["Model Routing Gateway (:51000)"]
  Rust["Hybrid Rust Binaries & 10 napi Crates"] -. "accelerates (JS fallback)" .-> CLI
  Rust -. "accelerates (JS fallback)" .-> Plugin
  Rust -. "accelerates (JS fallback)" .-> Patcher
  Rust -. "accelerates (JS fallback)" .-> Gateway
```

- **Standalone Rust binaries:** `agy-gateway` (HTTP/SQLite gateway), `agy-kit` (native `backup`, `migrate`, `doctor`, `update apply`, and `init` with Node fallback via `AGY_USE_NODE_CLI=1`), and `agy-patcher` (ASAR/ledger/sidebar checks and read-only `ast-check`, plus optional offline `--features ast-oxc` using `oxc_parser`).
- **Native `napi` modules:** `10` crates built by `scripts/build-rust-prebuilds.mjs` and `.github/workflows/release.yml` (including `native/plugin-hotpaths-rs` for protobuf/transcript hot paths), each keeping pure JS fallbacks.

## Surviving Antigravity Updates

Standalone Antigravity updates replace `resources\app.asar`. The local-only `--reapply` / `--auto` workflow detects version/hash drift, skips when already patched, preserves older backups, blocks without writing while Antigravity is running, and runs a post-patch self-test with automatic rollback.

Read the full comparison, compatibility table, and optional per-user logon trigger commands in **[Keeping the patch across Antigravity updates](docs/wiki/Patch-Survival.md)**.

## Development & Verification

Run `npm install`, `npm run release:check`, `npm run build`, and `npm test` for the core loop. Every push and PR to `main` enforces tests, lint, typecheck, and headless Chromium **WCAG 2.1 Level A/AA** accessibility checks.

<details>
  <summary><strong>All Development Scripts &amp; Accessibility Audit Details</strong></summary>
  <br/>

  ```bash
  npm install
  npm run release:check           # Verify single version source across owned manifests
  npm run build                   # shared -> patcher (+ vendor) -> gateway
  npm test                        # unified tests/run.mjs (v2 + shared + cli + migrate + release)
  npm run verify:sidebar:static   # Read-only check of the installed sidebar flag guard
  npm run test:parity             # Rust vs Node patcher CLI + 45 AST golden fixtures
  npm run test:gateway            # Gateway runtime + dashboard UI tests
  npm run test:patcher            # Patcher + proxy + preload UI tests
  npm run test:plugin             # Plugin + sidecar + launcher tests
  npm run test:ui                 # Dashboard + sidecar Playwright UI tests
  npm run test:a11y               # axe-core WCAG 2.1 A/AA audit
  ```

  **Accessibility Audit**

  `npm run test:a11y` runs an `axe-core` WCAG 2.1 Level A/AA audit in headless Chromium against the Gateway Dashboard (all tabs), the Gateway login page, and the `agy-kit Control Center` sidecar panel in both dark and light themes. It writes `a11y-report.json` (override with `A11Y_REPORT_PATH`) and is included in `npm run test:all`.

  On UI changes, `.github/workflows/ui-a11y.yml` runs the same audit and uploads the `a11y-report` artifact (with rule IDs, impacts, and targets in the job summary on failure). The `e2e-ui` job in `.github/workflows/ci.yml` enforces it on every push and pull request to `main`.
</details>

## Documentation

| Guide | What's inside |
| :--- | :--- |
| [Wiki Home](docs/wiki/Home.md) | Overview, key capabilities, and requirements |
| [Installation](docs/wiki/Installation.md) | Fresh setup, uninstall, and legacy migration |
| [CLI Usage & Commands](docs/wiki/CLI-Usage-and-Commands.md) | Workflows and complete flag reference |
| [Architecture](docs/wiki/Architecture.md) | Single-package layout (`src/`, `native/`), data paths, and lock coordination |
| [Patch Survival](docs/wiki/Patch-Survival.md) | Update compatibility table, drift states, and autostart |
| [Troubleshooting](docs/wiki/Troubleshooting.md) | Recovery, port conflicts, and diagnostics |
| [Security Policy](SECURITY.md) | Vulnerability reporting and architecture security boundaries |
| [Changelog](CHANGELOG.md) | Release history and changes |

---

<p align="center">
  <sub>Licensed under <a href="LICENSE">Apache-2.0</a> (component MIT notices in <a href="NOTICE">NOTICE</a>) · <a href="https://github.com/EEMEEMMEEx/agy-kit/releases">Releases</a> · Built on the legacy foundations of <code>agy-powertools</code> and <code>antigravity-add-model</code>.</sub>
</p>
