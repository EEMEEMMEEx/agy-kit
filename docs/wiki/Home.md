# agy-kit Wiki

**agy-kit** is the unified Antigravity toolkit: native plugin UI, sidecar services, CDP telemetry, session branching, an Electron `app.asar` patch engine, local proxy, and an optional model gateway under one CLI and one release pipeline.

Version 2 consolidates the toolkit into one package (`src/` + `native/`) with a two-phase journaled migration for legacy plugin and model-addon installs.

## Quick Start

1. Install with the one-line installer:

   **Windows (PowerShell)**

   ```powershell
   irm https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.ps1 | iex
   ```

   **Linux / macOS / WSL**

   ```sh
   curl -fsSL https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.sh | sh
   ```

2. Verify the installation or launch the guided first-run wizard:

   ```bash
   agy-kit doctor
   agy-kit init
   ```

3. Reopen Antigravity to load updated plugin files. The installer never stops or launches Antigravity.

## Requirements

- **Node.js `>= 22.13.0`** (or Antigravity's bundled `agy-node` runtime)
- **Antigravity `2.33+`** (verified through `2.43.1` on Windows)
- **Platforms:** Windows, macOS, Linux, and WSL2

## Key Capabilities

- **Unified CLI (`agy-kit`)**: One entry point for setup, 6-component installs, plugin management, patching, proxy and gateway services, IDE/MCP integration, encrypted backups, updates, and diagnostics.
- **Control Center Sidecar**: Live status for Model Gateway (`:51000`) and Local Proxy / Patcher (`:50999`) through authenticated `/api/kit-status`.
- **Unified Data Layer**: Shared provider presets, baseline pricing, and overrides projected atomically to Plugin and Gateway by `agy-kit config sync`.
- **Safe Lifecycle & Migration**: Shared `agy-kit-patch.lock` prevents relaunch during patching; the state-schema-3 patch engine refuses drift and rolls back automatically; `agy-kit migrate` moves legacy installs with `--rollback-v1` and `--finalize`.

## Documentation

| Page | What it covers |
| :--- | :--- |
| [[Installation]] | Fresh setup, component installs, upgrades, uninstall, and legacy migration |
| [[CLI Usage & Commands|CLI-Usage-and-Commands]] | Command reference, workflows, and development scripts |
| [[Architecture]] | Single-package layout (`src/`, `native/`), data paths, and coordination |
| [[Patch Survival|Patch-Survival]] | Compatibility table, drift states, exit codes, and autostart |
| [[Troubleshooting]] | Diagnostics, recovery, port conflicts, migration issues, and Git SHA-256 notes |
