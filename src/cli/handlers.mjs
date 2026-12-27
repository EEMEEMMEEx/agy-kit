import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  devToolsPortFile,
  gatewayDataDir,
  getRootDir,
  getKitVersion,
  isLockActive,
  kitPaths,
  legacyPowertoolsPaths,
  patcherStateHome,
  readKitConfig,
  resolveUnifiedPricing,
  syncKitConfigToTargets,
  UNIFIED_PROVIDERS,
} from '../shared/src/index.mjs';
import { migrateInstallation, parseMigrateArgs } from './migrate.mjs';
import { applyKitUpdate, parseUpdateApplyArgs } from './updater.mjs';
import { runInitWizard } from './init-wizard.mjs';
import { exportBackup, importBackup, parseBackupArgs } from './backup.mjs';

export function defaultSpawnNode(scriptPath, args = [], { cwd = getRootDir(), env = process.env } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      cwd,
      env,
      stdio: 'inherit',
      windowsHide: true,
    });
    child.on('error', (err) => {
      console.error(err.message);
      resolve(1);
    });
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

function resolvePackagePath(...parts) {
  return path.join(getRootDir(), 'packages', ...parts);
}

export function createDefaultHandlers({ spawnNode = defaultSpawnNode } = {}) {
  const runScript = (pkg, relScript, args = []) => {
    const scriptPath = resolvePackagePath(pkg, relScript);
    const cwd = resolvePackagePath(pkg);
    return spawnNode(scriptPath, args, { cwd });
  };

  async function pluginHandler(args, { stdout, stderr }) {
    const [sub, ...rest] = args;
    const map = {
      install: 'scripts/install.mjs',
      uninstall: 'scripts/uninstall.mjs',
      sync: 'scripts/sync.mjs',
      preview: 'scripts/native-preview.mjs',
      'fork-session': 'scripts/fork-session.mjs',
    };
    if (sub === 'status') {
      const kit = kitPaths();
      const legacy = legacyPowertoolsPaths();
      const status = {
        kitInstalled: fs.existsSync(path.join(kit.pluginDir, 'plugin.json')),
        legacyPowertoolsInstalled: fs.existsSync(path.join(legacy.pluginDir, 'plugin.json')),
        devToolsPortFileExists: fs.existsSync(devToolsPortFile()),
        patchLockActive: isLockActive(kit.patchLockFile),
      };
      stdout(JSON.stringify(status, null, 2));
      return 0;
    }
    if (!sub || !(sub in map)) {
      stderr('Usage: agy-kit plugin <install|uninstall|status|sync|preview|fork-session> [args...]');
      return 1;
    }
    return runScript('plugin', map[sub], rest);
  }

  async function patchHandler(args, { stdout, stderr }) {
    const [sub, ...rest] = args;
    if (sub === 'apply') return runScript('patcher', 'scripts/deploy.mjs', rest);
    if (sub === 'check') return runScript('patcher', 'scripts/deploy.mjs', ['--check', ...rest]);
    if (sub === 'restore') return runScript('patcher', 'scripts/deploy.mjs', ['--restore', ...rest]);
    if (sub === 'self-test') return runScript('patcher', 'scripts/deploy.mjs', ['--self-test', ...rest]);
    if (sub === 'reapply') return runScript('patcher', 'scripts/reapply.mjs', rest);
    if (sub === 'compat') return compatHandler(rest, { stdout, stderr });
    stderr(
      'Usage: agy-kit patch <apply|check|restore|reapply|self-test|compat> [--resources PATH] [--patch-language-server] [--json]',
    );
    return 1;
  }

  async function compatHandler(args, { stdout, stderr }) {
    const [action = 'show', ...rest] = args;
    if (!['show', 'export'].includes(action)) {
      stderr('Usage: agy-kit patch compat <show|export> [--version VER] [--state-home PATH] [--json]');
      return 1;
    }
    const { readLedger, exportLedgerEntry, formatLedgerEntry } = await import(
      '../features/patcher/scripts/compatibility-ledger.mjs'
    );
    const { stateHome } = await import('../features/patcher/scripts/deploy.mjs');
    let version = null;
    let stateRootOverride = null;
    let jsonOut = action === 'export';
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === '--version' && rest[i + 1]) version = rest[++i];
      else if (rest[i] === '--state-home' && rest[i + 1]) stateRootOverride = rest[++i];
      else if (rest[i] === '--json') jsonOut = true;
    }
    const root = stateHome(stateRootOverride ? { stateHome: stateRootOverride } : {});
    const { ledger, path: file, warning } = readLedger(root);
    const payload = exportLedgerEntry(ledger, version);
    if (jsonOut) {
      stdout(JSON.stringify({ path: file, warning, ...payload }, null, 2));
      return 0;
    }
    const entries = Object.values(payload.entries);
    stdout(`Compatibility ledger: ${file}`);
    if (warning) stdout(`WARNING: ${warning}`);
    if (!entries.length) {
      stdout(version ? `No local verification record for version ${version}.` : 'No local verification records yet.');
      return 0;
    }
    for (const entry of entries) stdout(`  - ${formatLedgerEntry(entry)}`);
    return 0;
  }

  async function gatewayHandler(args) {
    return runScript('patcher', 'scripts/gateway.mjs', args);
  }

  async function proxyHandler(args, { stderr }) {
    const [sub, ...rest] = args;
    if (!sub || !['start', 'stop', 'status'].includes(sub)) {
      stderr('Usage: agy-kit proxy <start|stop|status> [args...]');
      return 1;
    }
    return runScript('patcher', 'scripts/desktop-service.mjs', [sub, ...rest]);
  }

  async function ideHandler(args, { stderr }) {
    const [sub, ...rest] = args;
    if (sub === 'mcp') return runScript('patcher', 'scripts/ide-mcp.mjs', rest);
    if (!sub || !['check', 'apply', 'restore', 'status', 'launch'].includes(sub)) {
      stderr('Usage: agy-kit ide <check|apply|restore|status|launch|mcp> [args...]');
      return 1;
    }
    return runScript('patcher', 'scripts/ide.mjs', [sub, ...rest]);
  }

  async function mcpHandler(args, { stderr }) {
    const [sub, ...rest] = args;
    if (sub === 'model-delegation') return runScript('patcher', 'scripts/model-delegation-mcp.mjs', rest);
    if (sub === 'external-agent') return runScript('plugin', 'scripts/external-agent-mcp.mjs', rest);
    stderr('Usage: agy-kit mcp <model-delegation|external-agent> [args...]');
    return 1;
  }

  async function doctorHandler(args, { stdout }) {
    if (args.includes('--repair')) {
      return runScript('patcher', 'scripts/repair.mjs', args.filter((a) => a !== '--repair'));
    }
    const kit = kitPaths();
    const legacy = legacyPowertoolsPaths();
    const kitPluginInstalled = fs.existsSync(path.join(kit.pluginDir, 'plugin.json'));
    const legacyPowertoolsInstalled = fs.existsSync(path.join(legacy.pluginDir, 'plugin.json'));
    const activePluginId = kitPluginInstalled ? 'agy-kit' : legacyPowertoolsInstalled ? 'agy-powertools' : null;
    const pluginStatus = kitPluginInstalled ? 'installed' : legacyPowertoolsInstalled ? 'legacy-installed' : 'missing';
    const pluginNote =
      pluginStatus === 'legacy-installed'
        ? 'Active via legacy plugin ID agy-powertools (fully supported; run `agy-kit migrate` only if you want to switch IDs).'
        : null;
    stdout(
      JSON.stringify(
        {
          kitPluginInstalled,
          legacyPowertoolsInstalled,
          activePluginId,
          pluginStatus,
          ...(pluginNote ? { pluginNote } : {}),
          patcherStateHome: patcherStateHome(),
          gatewayDataDir: gatewayDataDir(),
          patchLockActive: isLockActive(kit.patchLockFile),
        },
        null,
        2,
      ),
    );
    return runScript('patcher', 'scripts/doctor.mjs', args);
  }

  async function updateHandler(args, { stdout, stderr }) {
    const [sub, ...rest] = args;
    if (sub === 'apply') {
      const opts = parseUpdateApplyArgs(rest);
      const result = await applyKitUpdate(opts);
      if (opts.json) {
        stdout(JSON.stringify(result, null, 2));
      } else {
        const mode = result.dryRun ? '[DRY-RUN] ' : '';
        const summary = result.steps.map((s) => `${s.id}:${s.status}`).join(' -> ');
        stdout(`${mode}agy-kit update apply (${result.ok ? 'OK' : `FAILED at ${result.failedStep}`}): ${summary}`);
      }
      return result.ok ? 0 : 1;
    }
    if (!sub || !['check', 'prepare'].includes(sub)) {
      stderr('Usage: agy-kit update <check|prepare|apply> [args...]');
      return 1;
    }
    return runScript('patcher', 'scripts/update-preflight.mjs', [sub, ...rest]);
  }

  async function installHandler(args, io) {
    const reapplyFlags = ['--reapply', '--auto', '--check', '--install-autostart', '--remove-autostart', '--autostart-status'];
    if (args.some((a) => reapplyFlags.includes(a))) {
      if (args.includes('--all') || args.includes('--plugin') || args.includes('--gateway')) {
        io.stderr(
          '--reapply/--auto/--check/autostart flags only check or re-apply the app patch and cannot be combined with --all, --plugin or --gateway. Run a normal full install separately if needed.',
        );
        return 1;
      }
      const reapplyArgs = args.filter((a) => !['--reapply', '--auto', '--patch'].includes(a));
      return runScript('patcher', 'scripts/reapply.mjs', reapplyArgs);
    }
    const wantsPlugin = args.includes('--plugin');
    const wantsPatch = args.includes('--patch');
    const wantsGateway = args.includes('--gateway');
    const wantsAll = args.includes('--all') || (!wantsPlugin && !wantsPatch && !wantsGateway);
    const installPluginComponent = wantsAll || wantsPlugin;
    const installPatchComponent = wantsAll || wantsPatch;
    const componentCount = [installPluginComponent, installPatchComponent, wantsGateway].filter(Boolean).length;
    const deferPluginSuccess = componentCount > 1;
    const passthrough = args.filter((a) => !['--all', '--plugin', '--patch', '--gateway'].includes(a));

    if (installPluginComponent) {
      const pluginArgs = ['install', ...passthrough];
      if (deferPluginSuccess) pluginArgs.push('--quiet');
      const code = await pluginHandler(pluginArgs, io);
      if (code !== 0) return code;
    }
    if (installPatchComponent) {
      const code = await patchHandler(['apply', ...passthrough], io);
      if (code !== 0) return code;
    }
    if (wantsGateway) {
      const code = await gatewayHandler(['setup', ...passthrough], io);
      if (code !== 0) return code;
    }
    if (deferPluginSuccess && installPluginComponent) {
      io.stdout(`Installed Agy Kit ${getKitVersion()}.`);
      io.stdout('Reopen Antigravity to finish. The installer did not close it.');
    }
    return 0;
  }

  async function uninstallHandler(args, io) {
    const wantsPlugin = args.includes('--plugin');
    const wantsPatch = args.includes('--patch');
    const wantsAll = args.includes('--all') || (!wantsPlugin && !wantsPatch);
    const passthrough = args.filter((a) => !['--all', '--plugin', '--patch'].includes(a));

    if (wantsAll || wantsPatch) {
      const code = await patchHandler(['restore', ...passthrough], io);
      if (code !== 0) return code;
    }
    if (wantsAll || wantsPlugin) {
      const code = await pluginHandler(['uninstall', ...passthrough], io);
      if (code !== 0) return code;
    }
    return 0;
  }

  async function migrateHandler(args, { stdout }) {
    const opts = parseMigrateArgs(args);
    const result = migrateInstallation(opts);
    if (opts.json) {
      stdout(JSON.stringify(result, null, 2));
      return 0;
    }
    if (result.nothingToMigrate) {
      stdout('No legacy agy-powertools or antigravity-add-model installation found. Nothing to migrate.');
      return 0;
    }
    const mode = result.dryRun ? '[DRY-RUN] ' : '';
    stdout(
      `${mode}agy-kit migration summary:\n` +
        `  - agy-powertools: detected=${result.powertools.detected}, copied=${result.powertools.copied}, skipped=${result.powertools.skipped}, configUpdated=${result.powertools.configUpdated}\n` +
        `  - antigravity-add-model: detected=${result.addModel.detected}, preservedInPlace=${result.addModel.preservedInPlace}, deployments=${result.addModel.deploymentCount}, gatewayFiles=${result.addModel.gatewayFileCount}`,
    );
    return 0;
  }

  async function configHandler(args, { stdout, stderr }) {
    const [sub, ...rest] = args;
    const asJson = rest.includes('--json');
    if (sub === 'providers') {
      if (asJson) {
        stdout(JSON.stringify(UNIFIED_PROVIDERS, null, 2));
      } else {
        stdout(UNIFIED_PROVIDERS.map((p) => `${p.id.padEnd(13)} ${p.label} (${p.apiFormat})`).join('\n'));
      }
      return 0;
    }
    if (sub === 'pricing') {
      const model = rest.find((a) => !a.startsWith('-')) || '';
      const pIdx = rest.indexOf('--provider');
      const provider = pIdx >= 0 ? rest[pIdx + 1] : '';
      const cfg = readKitConfig();
      const resolved = resolveUnifiedPricing({ model, provider, overrides: cfg.pricingOverrides });
      stdout(JSON.stringify(resolved, null, 2));
      return resolved ? 0 : 1;
    }
    if (sub === 'sync') {
      const dryRun = rest.includes('--dry-run');
      const hIdx = rest.indexOf('--home');
      const home = hIdx >= 0 ? rest[hIdx + 1] : undefined;
      const result = syncKitConfigToTargets({ home, dryRun });
      stdout(JSON.stringify(result, null, 2));
      return 0;
    }
    stderr('Usage: agy-kit config <providers|pricing <model>|sync [--dry-run]> [--json]');
    return 1;
  }

  async function initHandler(args, io) {
    const res = await runInitWizard(args, {
      stdout: io.stdout,
      stderr: io.stderr,
      runInstall: installHandler,
    });
    return res.exitCode ?? (res.ok ? 0 : 1);
  }

  async function backupHandler(args, { stdout, stderr }) {
    const opts = parseBackupArgs(args);
    if (opts.sub !== 'export' && opts.sub !== 'import') {
      stderr(
        'Usage:\n' +
          '  agy-kit backup export [file] [--redact] [--encrypt --passphrase <pw>] [--home <dir>] [--json]\n' +
          '  agy-kit backup import <file> [--passphrase <pw>] [--dry-run] [--overwrite-redacted] [--no-backup] [--home <dir>] [--json]',
      );
      return 1;
    }
    try {
      const effectiveEnv = opts.home
        ? { ...process.env, ANTIGRAVITY_APP_DATA_DIR: '', AG_GATEWAY_DATA_DIR: '' }
        : process.env;
      if (opts.sub === 'export') {
        const result = exportBackup({
          outputFile: opts.file,
          redact: opts.redact,
          encrypt: opts.encrypt,
          passphrase: opts.passphrase,
          home: opts.home,
          env: effectiveEnv,
        });
        if (opts.json) {
          stdout(JSON.stringify(result, null, 2));
        } else {
          const extra = result.redacted ? `, redacted=${result.redactedCount}` : '';
          stdout(
            `Exported agy-kit backup (${result.mode}${extra}) -> ${result.outputFile}\n` +
              `  Included (${result.included.length}): ${result.included.join(', ') || 'none'}`,
          );
        }
        return 0;
      }

      const result = importBackup({
        inputFile: opts.file,
        passphrase: opts.passphrase,
        dryRun: opts.dryRun,
        overwriteRedacted: opts.overwriteRedacted,
        noBackup: opts.noBackup,
        home: opts.home,
        env: effectiveEnv,
      });
      if (opts.json) {
        stdout(JSON.stringify(result, null, 2));
      } else {
        const prefix = result.dryRun ? '[DRY-RUN] ' : '';
        stdout(
          `${prefix}Imported agy-kit backup (${result.mode}) <- ${result.inputFile}\n` +
            `  Restored (${result.restored.length}): ${result.restored.map((r) => r.key).join(', ') || 'none'}`,
        );
      }
      return 0;
    } catch (err) {
      stderr(`agy-kit backup ${opts.sub} failed: ${err.message}`);
      return 1;
    }
  }

  return {
    init: initHandler,
    install: installHandler,
    uninstall: uninstallHandler,
    plugin: pluginHandler,
    patch: patchHandler,
    gateway: gatewayHandler,
    proxy: proxyHandler,
    ide: ideHandler,
    mcp: mcpHandler,
    doctor: doctorHandler,
    config: configHandler,
    backup: backupHandler,
    update: updateHandler,
    migrate: migrateHandler,
  };
}
