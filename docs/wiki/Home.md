# Welcome to the agy-kit Wiki

**agy-kit** is the unified Antigravity toolkit providing a native plugin UI, sidecar, CDP telemetry, session branching, an Electron `app.asar` patcher, a local proxy, and an optional model gateway under one CLI, one design system, and one release pipeline. It replaces the legacy **agy-powertools** and **antigravity-add-model** projects.

## Key Capabilities

- **Unified CLI (`agy-kit`)**: Single entry point for installing, patching, managing the plugin sidecar, running the local proxy and model routing gateway, configuring IDE/MCP integrations, and running diagnostics.
- **Control Center Sidecar**: Live status for the Model Gateway (`:51000`) and Local Proxy / Patcher (`:50999`) with authenticated `/api/kit-status` telemetry.
- **Unified Data Layer**: Shared provider presets, baseline model pricing, and user overrides (`kit-config.json`) projected atomically to both Plugin and Gateway.
- **Safe Lifecycle & Migration**: Shared `agy-kit-patch.lock` prevents Antigravity auto-relaunch during patching, and `agy-kit migrate` upgrades legacy installs non-destructively.

## Requirements

- **Node.js `>= 22.13.0`** (or Antigravity's bundled `agy-node` runtime)
- Supported platforms: **Windows**, **macOS**, **Linux**, and **WSL**

## Documentation Pages

- [[Installation]] — Fresh setup, uninstallation, and migrating from legacy `agy-powertools` / `antigravity-add-model`
- [[CLI Usage & Commands|CLI-Usage-and-Commands]] — Complete reference for all `agy-kit` commands and flags
- [[Architecture]] — Monorepo workspaces, unified data layer, storage paths, and lock coordination
- [[Troubleshooting]] — Diagnostics, recovery, port conflicts, and SHA-256 Git repository notes
