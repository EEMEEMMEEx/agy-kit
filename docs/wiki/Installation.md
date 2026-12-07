# Installation

## Prerequisites

- **Node.js `>= 22.13.0`** (verified automatically by the installers and CLI)
- If Node.js is not on `PATH`, `install.sh` and `install.ps1` automatically fall back to Antigravity's bundled `agy-node` runtime once Antigravity has been launched at least once.

## Quick Install

Clone the repository and run the platform installer:

### Windows (PowerShell)

```powershell
git clone https://github.com/EEMEEMMEEx/agy-kit.git
cd agy-kit
.\install.ps1 --all
```

To install individual components instead of everything:

```powershell
.\install.ps1 --plugin
.\install.ps1 --patch
.\install.ps1 --gateway
```

### Linux / macOS / WSL

```sh
git clone https://github.com/EEMEEMMEEx/agy-kit.git
cd agy-kit
./install.sh --all
```

Component-specific install:

```sh
./install.sh --plugin
./install.sh --patch
./install.sh --gateway
```

## Upgrading from Legacy Installations

If you previously installed `agy-powertools`, `antigravity-add-model`, or both, run the non-destructive migration engine before or after installing:

```bash
# Preview migration steps without writing to disk
npx agy-kit migrate --dry-run

# Execute migration
npx agy-kit migrate
```

What migration preserves:

- Copies `agy-powertools` data into `~/.gemini/antigravity/plugin_data/agy-kit`, backs up `config.json`, and disables the legacy plugin entry so duplicate sidecars never run simultaneously.
- Preserves `antigravity-add-model` `app.asar` backups (`ANTIGRAVITY_ADDON_STATE_DIR`) and gateway SQLite history (`AG_GATEWAY_DATA_DIR`) in-place so `agy-kit patch restore` and `agy-kit gateway` continue working immediately.

## Updating agy-kit

Use the built-in update orchestrator to safely restore patches, pull updates, rebuild, reinstall the plugin, and re-apply patches under the shared patch lock:

```bash
agy-kit update check
agy-kit update apply --dry-run
agy-kit update apply
```

## Uninstalling

### Windows (PowerShell)

```powershell
.\install.ps1 -Mode Uninstall --all
```

### Linux / macOS / WSL

```sh
./install.sh --uninstall --all
```

Or via the CLI directly:

```bash
agy-kit uninstall --all
```
