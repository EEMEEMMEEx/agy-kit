import { getKitVersion } from '../core/version.mjs';
import {
  buildIsolatedEnv,
  executeMigration,
  finalizeMigration,
  planMigration,
  reconcileOrResumeMigration,
  rollbackToV1,
} from '../core/migration/index.mjs';
import { COMPONENT_ORDER, planInstall, planUninstall } from '../installer/index.mjs';
import { runCli as runLegacyCli } from '../../packages/cli/src/cli.mjs';

function parseFlags(argv) {
  const flags = {
    json: false,
    dryRun: false,
    all: false,
    resume: false,
    rollbackV1: false,
    finalize: false,
    confirmDbSnapshotLoss: false,
    keepSettings: true,
    purgeData: false,
    home: undefined,
    stateDir: '',
    resources: '',
    migrationId: '',
    components: [],
  };
  const rest = [];

  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i];
    if (tok === '--json') flags.json = true;
    else if (tok === '--dry-run') flags.dryRun = true;
    else if (tok === '--all') flags.all = true;
    else if (tok === '--resume') flags.resume = true;
    else if (tok === '--rollback-v1') flags.rollbackV1 = true;
    else if (tok === '--finalize') flags.finalize = true;
    else if (tok === '--confirm-db-snapshot-loss') flags.confirmDbSnapshotLoss = true;
    else if (tok === '--purge-data') flags.purgeData = true;
    else if (tok === '--no-keep-settings') flags.keepSettings = false;
    else if (tok === '--keep-settings') flags.keepSettings = true;
    else if (tok === '--home' && i + 1 < argv.length) flags.home = argv[++i];
    else if (tok.startsWith('--home=')) flags.home = tok.slice('--home='.length);
    else if (tok === '--state-dir' && i + 1 < argv.length) flags.stateDir = argv[++i];
    else if (tok.startsWith('--state-dir=')) flags.stateDir = tok.slice('--state-dir='.length);
    else if (tok === '--resources' && i + 1 < argv.length) flags.resources = argv[++i];
    else if (tok.startsWith('--resources=')) flags.resources = tok.slice('--resources='.length);
    else if (tok === '--migration-id' && i + 1 < argv.length) flags.migrationId = argv[++i];
    else if (tok.startsWith('--migration-id=')) flags.migrationId = tok.slice('--migration-id='.length);
    else if (['--plugin', '--patch', '--gateway', '--proxy', '--ide', '--autostart'].includes(tok)) {
      flags.components.push(tok.slice(2));
    } else {
      rest.push(tok);
    }
  }
  return { flags, rest };
}

function emit(result, { json, stdout }) {
  if (json) {
    stdout(JSON.stringify(result));
  } else {
    stdout(JSON.stringify(result, null, 2));
  }
}

export async function runUnifiedCli(
  argv = [],
  { stdout = console.log, stderr = console.error } = {},
) {
  const [command, ...args] = argv;
  if (command === '-v' || command === '--version' || command === 'version') {
    stdout(`agy-kit v${getKitVersion()}`);
    return 0;
  }

  const { flags } = parseFlags(args);
  const scopedEnv = flags.home ? buildIsolatedEnv(flags.home, process.env) : process.env;

  if (command === 'install' && flags.dryRun) {
    const components = flags.all || flags.components.length === 0 ? COMPONENT_ORDER : flags.components;
    const plan = planInstall({
      components,
      home: flags.home,
      env: scopedEnv,
      stateDirOverride: flags.stateDir,
      resources: flags.resources,
    });
    emit(plan, { json: flags.json, stdout });
    return plan.ok ? 0 : 1;
  }

  if (command === 'uninstall' && flags.dryRun) {
    const components = flags.all || flags.components.length === 0 ? COMPONENT_ORDER : flags.components;
    const plan = planUninstall({
      components,
      home: flags.home,
      env: scopedEnv,
      stateDirOverride: flags.stateDir,
      resources: flags.resources,
      keepSettings: flags.keepSettings,
      purgeData: flags.purgeData,
    });
    emit(plan, { json: flags.json, stdout });
    return plan.ok ? 0 : 1;
  }

  if (command === 'migrate') {
    try {
      if (flags.rollbackV1) {
        const res = await rollbackToV1({
          home: flags.home,
          env: scopedEnv,
          stateDirOverride: flags.stateDir,
          migrationId: flags.migrationId,
          dryRun: flags.dryRun,
          confirmDbSnapshotLoss: flags.confirmDbSnapshotLoss,
        });
        emit(res, { json: flags.json, stdout });
        return res.ok ? 0 : 1;
      }
      if (flags.finalize) {
        const res = finalizeMigration({
          home: flags.home,
          env: scopedEnv,
          stateDirOverride: flags.stateDir,
          migrationId: flags.migrationId,
        });
        emit(res, { json: flags.json, stdout });
        return res.ok ? 0 : 1;
      }
      if (flags.resume) {
        const res = reconcileOrResumeMigration({
          home: flags.home,
          env: scopedEnv,
          stateDirOverride: flags.stateDir,
        });
        emit(res, { json: flags.json, stdout });
        return res.ok ? 0 : 1;
      }
      if (flags.dryRun) {
        const res = planMigration({
          home: flags.home,
          env: scopedEnv,
          stateDirOverride: flags.stateDir,
        });
        emit(res, { json: flags.json, stdout });
        return res.ok ? 0 : 1;
      }
    } catch (err) {
      if (flags.json) {
        stdout(JSON.stringify({ ok: false, code: err.code || 'MIGRATE_ERROR', error: err.message }));
      } else {
        stderr(`${err.code || 'ERROR'}: ${err.message}`);
      }
      return 1;
    }
    const res = await executeMigration({
      home: flags.home,
      env: scopedEnv,
      stateDirOverride: flags.stateDir,
    });
    emit(res, { json: flags.json, stdout });
    return res.ok ? 0 : 1;
  }

  return runLegacyCli(argv, { stdout, stderr });
}
