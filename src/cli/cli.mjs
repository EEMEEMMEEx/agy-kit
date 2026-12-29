import { assertNodeVersion, getKitVersion } from '../shared/src/index.mjs';
import { createDefaultHandlers } from './handlers.mjs';

export const COMMANDS = Object.freeze({
  init: 'Interactive first-time setup wizard (modules, API keys, migrate, config sync)',
  install: 'Install agy-kit components (--all | --plugin | --patch | --gateway)',
  uninstall: 'Uninstall agy-kit components (--all | --plugin | --patch)',
  plugin: 'Manage Antigravity plugin & sidecar (install|uninstall|status|sync|preview|fork-session)',
  patch: 'Manage app.asar & language server patch (apply|check|restore|reapply|self-test|compat|asar-info|fingerprint|ast-check|sidebar-check|preflight)',
  gateway: 'Manage optional model routing gateway (setup|start|stop|status)',
  proxy: 'Manage local desktop proxy service (start|stop|status)',
  ide: 'Manage IDE settings & launch integration (check|apply|restore|status|launch|mcp)',
  mcp: 'Run MCP servers (model-delegation|external-agent)',
  doctor: 'Run unified health diagnostics (--repair)',
  config: 'Manage unified providers & pricing (providers|pricing|sync)',
  backup: 'Export or import agy-kit configs across machines (export|import)',
  update: 'Check, prepare, or apply agy-kit updates (check|prepare|apply)',
  migrate: 'Migrate existing agy-kit or agy-kit installs (--dry-run)',
});

export function formatHelp() {
  const version = getKitVersion();
  const lines = [
    `agy-kit v${version} — Unified Antigravity Toolkit`,
    '',
    'Usage: agy-kit <command> [subcommand] [options]',
    '',
    'Commands:',
  ];
  for (const [name, desc] of Object.entries(COMMANDS)) {
    lines.push(`  ${name.padEnd(11)} ${desc}`);
  }
  lines.push('', 'Global Options:', '  -h, --help      Show help', '  -v, --version   Show version');
  return lines.join('\n');
}

export async function runCli(
  argv = [],
  { stdout = console.log, stderr = console.error, handlers = createDefaultHandlers() } = {},
) {
  assertNodeVersion();
  const [command, ...rest] = argv;

  if (!command || command === '-h' || command === '--help' || command === 'help') {
    stdout(formatHelp());
    return 0;
  }

  if (command === '-v' || command === '--version' || command === 'version') {
    stdout(`agy-kit v${getKitVersion()}`);
    return 0;
  }

  if (!(command in COMMANDS)) {
    stderr(`Unknown command: ${command}\nRun "agy-kit --help" for usage.`);
    return 1;
  }

  const handler = handlers[command];
  if (typeof handler === 'function') {
    return (await handler(rest, { stdout, stderr })) ?? 0;
  }

  stderr(`Command "${command}" is registered in agy-kit CLI and scheduled for Phase 2–4 wiring.`);
  return 2;
}
