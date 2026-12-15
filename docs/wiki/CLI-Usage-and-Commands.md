# CLI Usage & Commands

`agy-kit` exposes a unified CLI (`packages/cli/bin/agy-kit.mjs`).

```text
Usage: agy-kit <command> [subcommand] [options]

Global Options:
  -h, --help      Show help
  -v, --version   Show version
```

## Command Reference

| Command | Subcommands / Flags | Description |
| :--- | :--- | :--- |
| `install` | `--all \| --plugin \| --patch \| --gateway` | Install selected `agy-kit` components |
| `uninstall` | `--all \| --plugin \| --patch` | Uninstall and restore selected components |
| `plugin` | `install \| uninstall \| status \| sync \| preview \| fork-session` | Manage the Antigravity plugin, sidecar UI, and session branching |
| `patch` | `apply \| check \| restore \| reapply \| self-test` | Patch, verify or restore Electron `app.asar` and language server; `reapply` is local-only/idempotent |
| `gateway` | `setup \| start \| stop \| status` | Manage the optional model routing gateway (`:51000`) and dashboard |
| `proxy` | `start \| stop \| status` | Manage the local desktop proxy service (`:50999`) |
| `ide` | `check \| apply \| restore \| status \| launch \| mcp` | Configure Antigravity IDE integration and launch flags |
| `mcp` | `model-delegation \| external-agent` | Launch built-in MCP servers |
| `doctor` | `[--repair]` | Run unified health diagnostics across plugin, patch, and gateway |
| `config` | `providers \| pricing \| sync` | Inspect or atomically sync unified providers & pricing to Plugin + Gateway |
| `update` | `check \| prepare \| apply [--dry-run] [--json] [--skip-patch] [--skip-plugin]` | Check or execute end-to-end safe updates |
| `migrate` | `[--dry-run] [--json]` | Non-destructively migrate legacy `agy-powertools` / `antigravity-add-model` setups |

## Common Workflows

### Health Check & Auto-Repair

```bash
agy-kit doctor
agy-kit doctor --repair
```

### Sync Unified Providers & Pricing

```bash
agy-kit config providers
agy-kit config pricing
agy-kit config sync
```

### Manage Gateway & Proxy Services

```bash
agy-kit gateway setup
agy-kit gateway start
agy-kit gateway status

agy-kit proxy start
agy-kit proxy status
```

### Safe Patch Lifecycle

```bash
# Check current patch status
agy-kit patch check

# Apply Electron app.asar patch
agy-kit patch apply

# Restore original unpatched Electron app.asar
agy-kit patch restore

# After an Antigravity update: detect drift and re-apply idempotently (local-only)
agy-kit patch reapply
agy-kit patch reapply --check
agy-kit patch self-test

# Optional per-user logon trigger (hidden Startup-folder launcher)
agy-kit patch reapply --install-autostart
agy-kit patch reapply --autostart-status
agy-kit patch reapply --remove-autostart
```

### Development Scripts (from Repository Root)

```bash
npm install
npm run release:check   # Verify single-source version sync
npm run build           # Build patcher + gateway TypeScript packages
npm test                # Run shared + CLI tests
npm run test:gateway    # Run gateway runtime & dashboard tests
npm run test:patcher    # Run patcher, proxy & preload UI tests
npm run test:plugin     # Run plugin, sidecar & launcher tests
npm run test:all        # Run all workspace test suites
```
