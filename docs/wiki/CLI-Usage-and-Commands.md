# CLI Usage & Commands

`agy-kit` exposes a unified CLI at `bin/agy-kit.mjs` (Node.js `>= 22.13.0`, ESM). `src/cli/main.mjs` handles `--version`, `install` / `uninstall --dry-run`, and `migrate`; all other commands route through `src/cli/cli.mjs` and `src/cli/handlers.mjs`.

```text
Usage: agy-kit <command> [subcommand] [options]

Global options:
  -h, --help      Show help
  -v, --version   Show version
```

## Command Reference

| Command | Subcommands / Flags | Description |
| :--- | :--- | :--- |
| `init` | `--yes`, `--dry-run`, `--json`, `--skip-migrate`, `--skip-install`, `--provider`, `--api-key`, `--home <dir>`, `--state-dir <dir>` | Guided first-time setup: optional migration, component install, and provider configuration |
| `install` | `--all \| --plugin \| --patch \| --gateway \| --proxy \| --ide \| --autostart`, `--dry-run`, `--json`, `--resources <path>`, `--home <dir>`, `--state-dir <dir>` | Install selected components in dependency order |
| `uninstall` | Same component flags, `--dry-run`, `--json`, `--keep-settings` (default), `--no-keep-settings`, `--purge-data` | Uninstall and restore selected components |
| `plugin` | `install \| uninstall \| status \| sync \| preview \| fork-session` | Manage the Antigravity plugin, sidecar UI, and session branching |
| `patch` | `apply \| check \| restore \| reapply \| self-test \| compat` (`compat show \| export`), `--resources <path>`, `--patch-language-server`, `--json` | Patch, verify, or restore Electron `app.asar` and language server; `reapply` is local-only and idempotent |
| `gateway` | `setup \| start \| stop \| status` | Manage the optional model routing gateway (`:51000`, dashboard `:51001`) |
| `proxy` | `start \| stop \| status` | Manage the local desktop proxy service (`:50999`) |
| `ide` | `check \| apply \| restore \| status \| launch \| mcp` | Configure Antigravity IDE integration and launch flags |
| `mcp` | `model-delegation \| external-agent` | Launch built-in MCP servers |
| `doctor` | `[--repair] [--dry-run] [--yes] [--json]` | Run unified health diagnostics across plugin, patch, and gateway |
| `config` | `providers \| pricing \| sync [--dry-run] [--json]` | Inspect or atomically sync unified providers and pricing to Plugin and Gateway |
| `backup` | `export [file] [--redact] [--encrypt --passphrase <pw>] [--home <dir>] [--json]`<br>`import <file> [--passphrase <pw>] [--dry-run] [--overwrite-redacted] [--no-backup] [--home <dir>] [--json]` | Export or import configuration and state; encrypted backups use AES-256-GCM with scrypt |
| `update` | `check \| prepare \| apply [--dry-run] [--json] [--skip-patch] [--skip-plugin] [--resources <path>]` | Check or run the end-to-end safe update pipeline |
| `migrate` | `[--dry-run] [--resume] [--rollback-v1] [--finalize] [--confirm-db-snapshot-loss] [--migration-id <id>] [--home <dir>] [--state-dir <dir>] [--json]` | Journaled migration of legacy plugin and model-addon installs |

## Common Workflows

### First Run and Health Check

```bash
agy-kit init
agy-kit doctor
agy-kit doctor --repair
```

### Sync Unified Providers and Pricing

```bash
agy-kit config providers
agy-kit config pricing
agy-kit config sync --dry-run
agy-kit config sync
```

### Manage Gateway and Proxy Services

```bash
agy-kit gateway setup
agy-kit gateway start
agy-kit gateway status

agy-kit proxy start
agy-kit proxy status
```

### Encrypted Backup and Restore

```bash
# Export a redacted config bundle, or encrypt it with a passphrase
agy-kit backup export --redact backup.json
agy-kit backup export --encrypt --passphrase <pw> backup.enc

# Preview, then import (redacted fields stay untouched unless overwritten explicitly)
agy-kit backup import backup.enc --passphrase <pw> --dry-run
agy-kit backup import backup.enc --passphrase <pw>
```

Secret fields in exported backups are written as `__REDACTED__`. Import skips those fields by default; pass `--overwrite-redacted` to replace local secret values.

### Safe Patch Lifecycle

```bash
# Check status, apply, or restore the original app.asar
agy-kit patch check
agy-kit patch apply
agy-kit patch restore

# After an Antigravity update: check drift and re-apply idempotently (local-only)
agy-kit patch reapply --check
agy-kit patch reapply
agy-kit patch self-test

# Inspect the local compatibility ledger
agy-kit patch compat show

# Optional per-user logon trigger (hidden Startup-folder launcher)
agy-kit patch reapply --install-autostart
agy-kit patch reapply --autostart-status
agy-kit patch reapply --remove-autostart
```

### Legacy Migration

```bash
agy-kit migrate --dry-run
agy-kit migrate
agy-kit migrate --resume
agy-kit migrate --rollback-v1 --dry-run
agy-kit migrate --finalize
```

## Development Scripts

Run these from the repository root:

```bash
npm install
npm run release:check          # Verify single version source across owned manifests
npm run build                  # shared -> patcher (+ vendor) -> gateway
npm test                       # Unified tests/run.mjs (v2 core, safety, integration, shared, CLI)
npm run test:v2                # v2 suites: characterization, core, features, cliUnit, safety, integration
npm run verify:legacy          # Legacy-name scan (v2 scope)
npm run verify:sidebar:static  # Read-only check of the installed sidebar flag guard
npm run test:parity            # Rust vs Node patcher CLI and AST golden fixtures
npm run test:gateway           # Gateway runtime and dashboard tests
npm run test:patcher           # Patcher, proxy, and preload UI tests
npm run test:plugin            # Plugin, sidecar, and launcher tests
npm run test:ui                # Dashboard and sidecar Playwright UI tests
npm run test:a11y              # axe-core WCAG 2.1 A/AA accessibility audit
npm run test:all               # Run every test suite
```
