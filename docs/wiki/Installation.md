# Installation

## Prerequisites

- **Node.js `>= 22.13.0`** (verified automatically by the installers and CLI)
- **Antigravity `2.33+`** (verified through `2.43.1` on Windows)
- **Platforms:** Windows, macOS, Linux, and WSL2
- If Node.js is not on `PATH`, `install.sh` and `install.ps1` fall back to Antigravity's bundled `agy-node` runtime once Antigravity has been launched at least once.

## Quick Install

The one-line installer downloads the latest verified release, validates `SHA256SUMS.txt`, extracts into `AGY_KIT_HOME` (`~/.agy-kit` by default), and runs `agy-kit install`. It never stops or launches Antigravity.

### Windows (PowerShell)

```powershell
irm https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.ps1 | iex
```

### Linux / macOS / WSL

```sh
curl -fsSL https://raw.githubusercontent.com/EEMEEMMEEx/agy-kit/main/install.sh | sh
```

Verify the installation or start the guided first-run wizard:

```bash
agy-kit doctor
agy-kit init
```

### Local Clone Install

```powershell
# Windows (PowerShell)
git clone https://github.com/EEMEEMMEEx/agy-kit.git
cd agy-kit
.\install.ps1 --all
```

```sh
# Linux / macOS / WSL
git clone https://github.com/EEMEEMMEEx/agy-kit.git
cd agy-kit
./install.sh --all
```

Install selected components instead of everything:

```powershell
.\install.ps1 --plugin
.\install.ps1 --patch
.\install.ps1 --gateway
```

```sh
./install.sh --plugin
./install.sh --patch
./install.sh --gateway
```

Or select any combination through the CLI (preview first with `--dry-run`):

```bash
agy-kit install --all
agy-kit install --plugin --patch --gateway --proxy --ide --autostart
agy-kit install --all --dry-run
```

Components have dependencies: `gateway` requires `plugin`, `ide` requires `proxy`, and `autostart` requires `patch`.

## Upgrading from Legacy Installations

If a legacy plugin or model-addon installation is present, run the journaled migration before or after installing:

```bash
# Preview planned changes without writing to disk
npx agy-kit migrate --dry-run

# Apply the two-phase journaled migration
npx agy-kit migrate
```

What migration changes:

- Consolidates legacy plugin data into `~/.gemini/antigravity/plugin_data/agy-kit`, backs up configuration, and disables the legacy plugin entry so duplicate sidecars do not run.
- Captures a read-only SQLite snapshot, relocates verified patch deployments and gateway data into the unified state root (`AGY_KIT_STATE_DIR`), and writes a migration receipt (`migration.json`).
- Retains a rollback bundle under `<StateRoot>/backups/rollback-v1/<id>/`.

Recovery and completion:

```bash
# Resume an interrupted migration
npx agy-kit migrate --resume

# Roll back to v1 state before finalizing (preview first)
npx agy-kit migrate --rollback-v1 --dry-run
npx agy-kit migrate --rollback-v1

# Remove the rollback bundle once the upgrade is verified
npx agy-kit migrate --finalize
```

If live v2 gateway writes diverged from the original snapshot, `--rollback-v1` refuses to overwrite them unless `--confirm-db-snapshot-loss` is passed.

## Updating agy-kit

Use the update orchestrator to restore patches, pull updates, rebuild, reinstall the plugin, and re-apply patches under the shared patch lock:

```bash
agy-kit update check
agy-kit update apply --dry-run
agy-kit update apply
```

## After an Antigravity Update

Antigravity updates replace `resources\app.asar`, which removes the patch until it is applied again. Use the local-only reapply workflow; it never downloads, never stops or launches Antigravity, and never deletes older backups:

```powershell
# Read-only drift and status check
.\install.ps1 --reapply --check
agy-kit patch reapply --check

# Close Antigravity, then re-apply (idempotent: skips when already current)
.\install.ps1 --reapply
agy-kit patch reapply

# Optional per-user logon trigger (hidden Startup-folder launcher, no admin)
.\install.ps1 --reapply --install-autostart
.\install.ps1 --reapply --autostart-status
.\install.ps1 --reapply --remove-autostart
```

`--reapply` restores from the verified pristine backup for repeated patches of the same version, creates a fresh backup for a new Antigravity version, and runs a post-patch self-test that rolls back on failure. If Antigravity is still running, it exits with code `3` and writes nothing.

See [[Patch Survival|Patch-Survival]] for the compatibility table, drift states, exit codes, and autostart details.

## Uninstalling

### Windows (PowerShell)

```powershell
.\install.ps1 -Mode Uninstall --all
```

### Linux / macOS / WSL

```sh
./install.sh --uninstall --all
```

Or through the CLI:

```bash
agy-kit uninstall --all
agy-kit uninstall --all --dry-run
agy-kit uninstall --all --no-keep-settings
agy-kit uninstall --all --purge-data
```

Settings are preserved by default. `--no-keep-settings` drops saved settings, and `--purge-data` also removes retained user data. Reinstalling keeps saved settings unless one of those flags was used.
