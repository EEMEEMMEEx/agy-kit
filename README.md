<div align="center">
  <a href="https://github.com/EEMEEMMEEx/agy-kit">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/hero-banner.svg" />
      <source media="(prefers-color-scheme: light)" srcset="assets/hero-banner-light.svg" />
      <img src="assets/hero-banner.svg" alt="agy-kit — Unified Antigravity Toolkit" width="100%" />
    </picture>
  </a>

  <h1>agy-kit</h1>

  <p>Extend, monitor, patch, and route Antigravity from one CLI, one design system, and one release pipeline.</p>

  <p>
    <a href="https://github.com/EEMEEMMEEx/agy-kit/releases"><img src="https://img.shields.io/github/v/release/EEMEEMMEEx/agy-kit?style=flat-square&label=Release&color=0369a1" alt="Latest Release" /></a>
    <a href="https://github.com/EEMEEMMEEx/agy-kit/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/EEMEEMMEEx/agy-kit/ci.yml?style=flat-square&label=CI" alt="CI Status" /></a>
    <a href="https://github.com/EEMEEMMEEx/agy-kit/actions/workflows/ui-a11y.yml"><img src="https://img.shields.io/github/actions/workflow/status/EEMEEMMEEx/agy-kit/ui-a11y.yml?style=flat-square&label=Accessibility" alt="UI Accessibility Audit" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-334155?style=flat-square" alt="License Apache-2.0" /></a>
  </p>

  <p>
    <a href="#quick-start">Quick Start</a> ·
    <a href="#features">Features</a> ·
    <a href="#interface-preview">Preview</a> ·
    <a href="#workflows">Workflows</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#documentation">Docs</a>
  </p>
</div>

---

## Quick Start

> [!NOTE]
> **Requirements:** Node.js `>= 22.13.0` (or Antigravity's bundled `agy-node`), Antigravity `2.33+`, and Windows, macOS, Linux, or WSL2.

Installers verify `SHA256SUMS.txt`, extract into `AGY_KIT_HOME` (`~/.agy-kit`), and run `agy-kit install` without needing `git clone`. The installer never stops or launches Antigravity — reopen the app when finished.

**Windows (PowerShell)**

```powershell
irm https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.ps1 | iex
```

**Linux / macOS / WSL**

```sh
curl -fsSL https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.sh | sh
```

Check your environment or start the guided setup wizard:

```bash
agy-kit doctor
agy-kit init
```

<details>
  <summary><strong>Pin a Version, Install Locally, or Uninstall</strong></summary>

  **Windows (PowerShell)**

  ```powershell
  # Pin a version and pass installer flags
  $env:AGY_KIT_VERSION='v<version>'; $env:AGY_KIT_ARGS='--all'; irm https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.ps1 | iex

  # Install or re-apply from a local clone
  .\install.ps1 --all
  .\install.ps1 --reapply --check
  .\install.ps1 --reapply
  .\install.ps1 --reapply --install-autostart

  # Uninstall
  $env:AGY_KIT_MODE='Uninstall'; irm https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.ps1 | iex
  ```

  **Linux / macOS / WSL**

  ```sh
  # Pin a version
  AGY_KIT_VERSION=v<version> curl -fsSL https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.sh | sh -s -- --all

  # Install from a local clone
  ./install.sh --all

  # Uninstall
  curl -fsSL https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.sh | sh -s -- --uninstall --all
  ```
</details>

<details id="upgrading-from-legacy-installs">
  <summary><strong>Upgrade from a Legacy Install</strong></summary>

  ```bash
  # Preview migration without modifying disk
  npx agy-kit migrate --dry-run

  # Run two-phase journaled migration (read-only WAL-safe SQLite snapshot)
  npx agy-kit migrate

  # Roll back before finalizing, or remove the rollback bundle
  npx agy-kit migrate --rollback-v1 --dry-run
  npx agy-kit migrate --finalize
  ```

  Legacy plugin settings move into schema-v2 `config.json` under `AGY_KIT_STATE_DIR` while secrets stay in the OS credential vault. Backups and gateway SQLite data remain under `backups/rollback-v1/<id>/` until `--finalize` runs.
</details>

---

## Features

**Core Toolkit**

- **Native Plugin & Control Center:** Authenticated sidecar panel with CDP telemetry, session branching, 53-week usage views, multi-language UI, and live health checks for `:50999` and `:51000`.
- **Local Proxy & Model Gateway:** Loopback desktop proxy (`:50999`) plus an optional routing gateway (`:51000`, dashboard `:51001`) with SQLite telemetry, fallback chains, and Custom Models.
- **Unified Config & Catalog:** One provider preset and pricing catalog synced atomically to Plugin and Gateway (`config sync`), backed by schema-v2 `config.json`, redacted JSONL logs, and the OS credential vault.

**Safety & Performance**

- **Safe `app.asar` Patching:** Declarative engine with anchored AST preflight, verified backups, drift refusal, shared `agy-kit-patch.lock`, compatibility ledger, and automatic rollback on failure.
- **Reversible Lifecycle & Backups:** Dependency-ordered installer, `doctor --repair`, crash-safe `--rollback-v1` migration, and `AES-256-GCM` + `scrypt` encrypted backups preserving `__REDACTED__` secrets.
- **Hybrid Rust Acceleration:** Standalone `agy-kit`, `agy-gateway`, and `agy-patcher` binaries plus `10` active `napi` crates — every accelerator retains a pure JavaScript fallback.

---

## Interface Preview

<table>
  <tr>
    <th width="50%" align="left">Custom Models Manager</th>
    <th width="50%" align="left">Model Gateway Dashboard</th>
  </tr>
  <tr>
    <td>
      <a href="src/features/patcher/assets/model_manager.jpg">
        <img src="src/features/patcher/assets/model_manager.jpg" alt="Custom Models manager grouped by provider with search, local discovery, import, export, and remote gateway controls" width="100%" />
      </a>
      <p>Provider groups, local discovery, import/export, and remote gateway controls.</p>
    </td>
    <td>
      <a href="src/features/patcher/assets/model_gateway.jpg">
        <img src="src/features/patcher/assets/model_gateway.jpg" alt="Model Gateway dashboard showing default model routing, custom alias mappings, fallback configuration, and context window controls" width="100%" />
      </a>
      <p>Default routing, alias mappings, fallback chains, and context window limits.</p>
    </td>
  </tr>
</table>

<details>
  <summary><strong>More Previews: Model Editor &amp; Remote Gateway</strong></summary>

  <table>
    <tr>
      <th width="50%" align="left">Add Custom Model Editor</th>
      <th width="50%" align="left">Remote Gateway Connection</th>
    </tr>
    <tr>
      <td>
        <a href="src/features/patcher/assets/model_editor.jpg">
          <img src="src/features/patcher/assets/model_editor.jpg" alt="Add custom model dialog with provider, API format, model ID, test connection, and fetch provider models controls" width="100%" />
        </a>
        <p>Select a provider and API format, test connectivity, and fetch available models.</p>
      </td>
      <td>
        <a href="src/features/patcher/assets/remote_gateway.jpg">
          <img src="src/features/patcher/assets/remote_gateway.jpg" alt="Remote gateway dialog with gateway URL, masked token, dashboard URL, connection test, and model alias import" width="100%" />
        </a>
        <p>Connect a remote gateway, verify credentials, and import model aliases.</p>
      </td>
    </tr>
  </table>
</details>

---

## Workflows

| Goal | Command |
| :--- | :--- |
| First-time guided setup | `agy-kit init` |
| Diagnostics and safe repair | `agy-kit doctor` → `agy-kit doctor --repair` |
| Re-apply patch after app update | `agy-kit patch reapply --check` → `agy-kit patch reapply` |
| Full upgrade orchestration | `agy-kit update apply --dry-run` → `agy-kit update apply` |
| Encrypted backup and restore | `agy-kit backup export --encrypt --passphrase <pw>` → `agy-kit backup import <file> --passphrase <pw>` |
| Sync providers and pricing | `agy-kit config providers` → `agy-kit config sync` |
| Migrate a legacy install | `agy-kit migrate --dry-run` → `agy-kit migrate` |
| Check running services | `agy-kit gateway status` · `agy-kit proxy status` |

### CLI Reference

<details>
  <summary><strong>Show All 14 Commands</strong></summary>

  | Command | Purpose |
  | :--- | :--- |
  | `agy-kit init` | Interactive setup wizard (`--yes`, `--dry-run`, `--json`, `--skip-migrate`, `--skip-install`) |
  | `agy-kit install` | Install selected components (`--all`, `--plugin`, `--patch`, `--gateway`, `--proxy`, `--ide`, `--autostart`, `--dry-run`) |
  | `agy-kit uninstall` | Remove or restore components (`--all`, `--dry-run`, `--keep-settings`, `--purge-data`) |
  | `agy-kit plugin` | Manage plugin and sidecar (`install`, `uninstall`, `status`, `sync`, `preview`, `fork-session`) |
  | `agy-kit patch` | Patch and inspect `app.asar` (`apply`, `check`, `restore`, `reapply`, `self-test`, `compat`) |
  | `agy-kit gateway` | Manage routing gateway and dashboard (`setup`, `start`, `stop`, `status`, `health`, `config`, `logs`) |
  | `agy-kit proxy` | Manage local desktop proxy (`start`, `stop`, `status`) |
  | `agy-kit ide` | Configure IDE integration (`check`, `apply`, `restore`, `status`, `launch`, `mcp`) |
  | `agy-kit mcp` | Launch MCP servers (`model-delegation`, `external-agent`) |
  | `agy-kit doctor` | Run diagnostics and safe repair (`--repair`, `--dry-run`, `--yes`, `--json`) |
  | `agy-kit config` | Inspect or sync providers and pricing (`providers`, `pricing`, `sync`) |
  | `agy-kit backup` | Export or import settings (`export`, `import`; `--redact`, `--encrypt --passphrase <pw>`) |
  | `agy-kit update` | Preflight or orchestrate update (`check`, `prepare`, `apply`) |
  | `agy-kit migrate` | Journaled migration (`--dry-run`, `--resume`, `--rollback-v1`, `--finalize`, `--json`) |
</details>

---

## Architecture

```mermaid
flowchart LR
  CLI["bin/agy-kit.mjs"] --> Core["src/core"]
  CLI --> Installer["src/installer"]
  CLI --> Features["src/features"]
  Features --> Core
  Native["native/ (Rust + 10 napi crates)"] -. "JS fallback" .-> Core
  Native -. "JS fallback" .-> Features
```

- **Unified Workspace:** `src/` (`core`, `installer`, `cli`, `shared`, `features`), `bin/agy-kit.mjs`, and `native/` share one root `package.json`, TypeScript `^6.0.3`, and `tests/run.mjs`.
- **Standalone Rust Binaries:**
  - `agy-gateway` runs pure Rust by default (`setup`, `config`, `status`, `health`, `stop`, `logs`, detached `start`, HTTP/SQLite, embedded dashboard). Set `AGY_HYBRID_GATEWAY=1` for hybrid mode or `AGY_USE_NODE_GATEWAY=1` to roll back to Node.
  - `agy-kit` (Blood) runs native `install`, `uninstall`, `plugin status`, `config providers|pricing`, `update apply --dry-run`, and read-only `patch` commands (`compat` JSON/export, `asar-info`, `fingerprint`, `ast-check`, `sidebar-check`, `preflight`, explicit `self-test`, `reapply --dry-run`) via sibling `agy-patcher`; `backup`, `migrate`, `doctor`, `init`, `gateway`, `proxy`, `ide`, `mcp`, and AST patch writes delegate to Node (`AGY_USE_NODE_CLI=1` or `AGY_USE_NODE_PATCHER=1` rolls back to Node).
  - `agy-patcher` handles ASAR inspection, compatibility ledger, sidebar checks, and read-only `ast-check` (optional offline `--features ast-oxc` via `oxc_parser`); AST writes stay on Node `runtime-patch.mjs` per ADR-006.
- **Native `napi` Accelerators:** `10` active crates built by `scripts/build-rust-prebuilds.mjs` and `.github/workflows/release.yml` — including `plugin-hotpaths-rs` (protobuf/token decoders, zero-DOM `parseSessionTranscript`, `readJsonlArray`, `transcriptScanLineRanges`, `transcriptBuildSnippet`, and `transcriptFindCodeBlock`) — each retaining a pure JavaScript fallback.

<details>
  <summary><strong>State &amp; Data Paths</strong></summary>

  | Purpose | Environment Override | Default Location |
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

---

## Surviving Antigravity Updates

Upstream Antigravity updates overwrite `resources/app.asar`. Run `agy-kit patch reapply` (or `--reapply` / `--auto`) to detect version and hash drift, skip when already patched, keep older backups intact, refuse to write while Antigravity is running, and roll back automatically if the post-patch self-test fails.

Read **[Patch Survival](docs/wiki/Patch-Survival.md)** for compatibility tables, drift states, and logon triggers.

---

## Development & Verification

```bash
npm install
npm run release:check
npm run build
npm test
```

Every push and pull request to `main` runs tests, lint, typecheck, and headless Chromium **WCAG 2.1 Level A/AA** accessibility audits.

### Blood Native Migration (Phases 0–6, Blood `0.0.26`)

`workspace.blood` (pinned with `blood toolchain use 0.0.26`) contains the complete native Blood port of Phases 0–5 (`blood/agy_shared`, `blood/agy_core`, `blood/agy_cli`, `blood/agy_asar`, `blood/agy_patcher`, `blood/agy_gateway`, `blood/agy_plugin`) and Phase 6 CI verification (`.github/workflows/ci.yml` `blood-verify` job, SHA-256 verified):

```bash
blood check
blood lint
blood test --engine native
# Linux / macOS
blood build agy_cli.main --release -o target/blood/agy-kit
blood build agy_patcher.main --release -o target/blood/agy-patcher
blood build agy_gateway.main --release -o target/blood/agy-gateway
blood build agy_plugin.main --release -o target/blood/agy-plugin
# Windows (PowerShell)
blood build agy_cli.main --release -o target/blood/agy-kit.exe
blood build agy_patcher.main --release -o target/blood/agy-patcher.exe
blood build agy_gateway.main --release -o target/blood/agy-gateway.exe
blood build agy_plugin.main --release -o target/blood/agy-plugin.exe
npm run test:blood-parity
node --test tests/integration/installer-bootstrap.test.mjs
```

- **Ported to Blood (7 packages, 4 release binaries):** shared version/semver/schema/providers/paths (`agy_shared`), core state layout/durable atomic-fs/locks/logging/config/snapshot backup store (`agy_core`), installer registry/journal/planner/rollback/migrate/updater/CLI (`agy_cli` → `agy-kit.exe`), Electron ASAR archive library (`agy_asar`), patcher lifecycle CLI + pure-Blood JS anchor verifier (`agy_patcher` → `agy-patcher.exe`, **45/45** ADR-006 golden fixtures), local gateway control plane + dashboard APIs + Gemini↔OpenAI mapper + plain loopback HTTP forwarding (`ollama`/`vllm`/`lmstudio`, zero TLS) + pure-Blood SQLite 3 WAL storage (`agy_gateway` → `agy-gateway.exe`, `bsqlite` zero-C-dep with live UTC `set_clock_wall_ns`, cross-runtime `node:sqlite` parity; dashboard `/api/status`, `/api/cost`, `/api/sessions`, `/api/search`, `/api/replay`, `/api/providers`, SSE `/api/events`, authenticated generation, persisted request/replay records, `streamGenerateContent` SSE, separate `PROXY_PORT`/`API_PORT` listeners, and `AG_GATEWAY_HOST`/IPv6/`AG_GATEWAY_REMOTE` loopback guard), and plugin backend helpers (`agy_plugin` → `agy-plugin.exe`: `protobuf`, `cache`, `pricing`, `settings` validators, `model_context`, `subagents`, `progress` checklist/retry/update_steps engines, `telemetry-hook` drop-in, stdio JSON-RPC `external-mcp` boundary). Both `install.ps1` and `install.sh` automatically prefer a platform-and-architecture-matched `bin/blood/<os>-<arch>/agy-kit` (or a checkout's `target/blood/agy-kit`) and fall back to the Node CLI (`AGY_USE_NODE_CLI=1` forces Node fallback). `scripts/release.mjs` ships `workspace.blood` + `blood/` sources and, when `target/blood/` is built, stages all 4 prebuilt binaries into `bin/blood/<os>-<arch>/` with SHA-256 entries in the release manifest (`--require-blood` fails closed if they are missing).
- **Retained in JS/TS/Rust/PowerShell (must remain / Decision 1):** Antigravity Electron `app.asar` hooks (`src/features/patcher/src`), Electron CDP sidecar (`sidecars/inspector/main.mjs`, `native-host.mjs`), Chromium DOM/JSX/locales (`src/features/plugin/lib/native-*.js`, `locales/`), static dashboard UI, thin `install.ps1`/`install.sh` bootstraps, S3 JS/TS AST writer (`runtime-patch.mjs`, delegated on `reapply --yes`), audited TLS/crypto/DPAPI credential vault, upstream HTTPS/non-loopback provider forwarding (`native/gateway/src/engine.rs` / `http-pool.ts`; Blood `agy-gateway` returns `501` on `https://`/non-loopback targets), and outbound Direct-API/Codex MCP execution (`external-agent-mcp.mjs`; Blood `agy-plugin external-mcp` returns `NODE_BOUNDARY_REQUIRED`).
- **Remaining limitations:** Blood is pre-alpha `0.0.26` (`blood toolchain install`/`default`/`blood rewrite` unavailable on Windows); `bsqlite` on Windows holds an exclusive `LockFileEx` main lock until writer close by design (documented in `bsqlite/README.md`, single-writer while open), so `agy-gateway` is the only writer process — `open_gateway_db` sets a 5s `busy_timeout` and WAL + `synchronous=NORMAL` so concurrent readers (e.g. `node:sqlite`) still work and a second writer waits/times out instead of corrupting; switching to `DELETE` journal mode to allow multi-process writers was rejected because it drops WAL reader/writer concurrency and crash-safety without a safe gain, so the lock is not bypassed; repo `hooks.json` stays on Node while `installPlugin` rewrites installed telemetry hooks to `bin/blood/<platform>-<arch>/agy-plugin[.exe]` when present (`AGY_USE_NODE_HOOK=1` forces Node, and `postCompactRehydrate: true` delegates to `scripts/telemetry-hook.mjs`); `mcp_config.json` (`external-agent-mcp.mjs`) and `sidecar.json` stay on Node per Decision 1; upstream `anomalyco/blood` `v0.0.26` publishes prebuilt toolchains for `linux-x64`, `linux-arm64`, `win32-x64`, and `darwin-arm64` only (`darwin-x64` / `win32-arm64` fall back to Node; `darwin-arm64` Blood build is best-effort in CI due to macOS arm64 runner capacity timeouts and falls back to Node if cancelled); `blood-verify` is wired into `release-dry-run.needs` and runs on `ubuntu-latest`; original JS/TS/Rust code is retained intact alongside Blood parity suites.

<details>
  <summary><strong>All Development Scripts &amp; Accessibility Audit</strong></summary>

  ```bash
  npm run test:v2                # Core, features, cliUnit, safety, integration
  npm run lint                   # ESLint on patcher TypeScript sources
  npm run typecheck              # TypeScript check on gateway sources
  npm run build:rust             # Build and smoke-test all 10 napi prebuilds
  npm run profile:hotpaths       # Run gateway, patcher, and inspector workload probes
  npm run verify:legacy          # Legacy-name scan (v2 scope)
  npm run verify:sidebar:static  # Read-only check of installed sidebar flag guard
  npm run test:parity            # Rust vs Node patcher CLI + AST golden fixtures
  npm run test:gateway           # Gateway runtime and dashboard tests
  npm run test:patcher           # Patcher, proxy, and preload UI tests
  npm run test:plugin            # Run standalone (shares agy-kit-patch.lock)
  npm run test:ui                # Dashboard and sidecar Playwright UI tests
  npm run test:a11y              # axe-core WCAG 2.1 A/AA audit
  npm run test:all               # Run every suite
  ```

  **Accessibility Audit**

  `npm run test:a11y` audits the Gateway Dashboard (all tabs), login page, and `agy-kit Control Center` sidecar panel in both dark and light themes via `axe-core` in headless Chromium. It writes `a11y-report.json` (override with `A11Y_REPORT_PATH`).

  On UI changes, `.github/workflows/ui-a11y.yml` uploads the `a11y-report` artifact with rule IDs, impacts, and targets in the job summary on failure. The `e2e-ui` job in `.github/workflows/ci.yml` enforces the same audit on `main`.
</details>

---

## Documentation

| Guide | Contents |
| :--- | :--- |
| [Wiki Home](docs/wiki/Home.md) | Overview, capabilities, and requirements |
| [Installation](docs/wiki/Installation.md) | Fresh setup, component installs, uninstall, and migration |
| [CLI Usage & Commands](docs/wiki/CLI-Usage-and-Commands.md) | Workflows and full flag reference |
| [Architecture](docs/wiki/Architecture.md) | Workspace layout (`src/`, `native/`), data paths, and locks |
| [Patch Survival](docs/wiki/Patch-Survival.md) | Update compatibility, drift states, and autostart |
| [Troubleshooting](docs/wiki/Troubleshooting.md) | Recovery, port conflicts, and diagnostics |
| [Security Policy](SECURITY.md) | Vulnerability reporting and security boundaries |
| [Changelog](CHANGELOG.md) | Release history |
| [License](LICENSE) · [Notices](NOTICE) | Apache-2.0 and component MIT notices |

---

<p align="center">
  <a href="LICENSE">Apache-2.0</a> · <a href="NOTICE">MIT Notices</a> · <a href="https://github.com/EEMEEMMEEx/agy-kit/releases">Releases</a> · <a href="CHANGELOG.md">Changelog</a>
</p>
