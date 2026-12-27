import os from 'node:os';
import { posix, win32 } from 'node:path';

export const PROGRAM_HOME_ENV = 'AGY_KIT_HOME';
export const STATE_DIR_ENV = 'AGY_KIT_STATE_DIR';
export const APP_DATA_DIR_ENV = 'AGY_KIT_APP_DATA_DIR';
export const PLUGIN_ID = 'agy-kit';

const SAFE_SEGMENT_RE = /^[A-Za-z0-9._-]+$/;

function pathModuleFor(platform) {
  return platform === 'win32' ? win32 : posix;
}

export function resolveAbsoluteEnvPath(rawValue, fallback, platform = process.platform) {
  const trimmed = typeof rawValue === 'string' ? rawValue.trim() : '';
  const pathMod = pathModuleFor(platform);
  if (trimmed && pathMod.isAbsolute(trimmed)) return pathMod.normalize(trimmed);
  return fallback;
}

export function assertSafeId(value, label = 'id') {
  const clean = String(value ?? '').trim();
  if (!clean || clean === '.' || clean === '..' || !SAFE_SEGMENT_RE.test(clean)) {
    const err = new Error(`INVALID_PATH_SEGMENT: Unsafe ${label} "${clean}"`);
    err.code = 'INVALID_PATH_SEGMENT';
    throw err;
  }
  return clean;
}

export function resolveProgramHome({
  platform = process.platform,
  env = process.env,
  home = os.homedir(),
  override = '',
} = {}) {
  const pathMod = pathModuleFor(platform);
  const direct = resolveAbsoluteEnvPath(override, '', platform);
  if (direct) return direct;
  const fallback = pathMod.join(home, `.${PLUGIN_ID}`);
  return resolveAbsoluteEnvPath(env[PROGRAM_HOME_ENV], fallback, platform);
}

export function resolveStateRoot({
  platform = process.platform,
  env = process.env,
  home = os.homedir(),
  override = '',
} = {}) {
  const pathMod = pathModuleFor(platform);
  const direct = resolveAbsoluteEnvPath(override, '', platform);
  if (direct) return direct;
  const fromEnv = resolveAbsoluteEnvPath(env[STATE_DIR_ENV], '', platform);
  if (fromEnv) return fromEnv;
  if (platform === 'win32') {
    const localAppData = resolveAbsoluteEnvPath(
      env.LOCALAPPDATA,
      pathMod.join(home, 'AppData', 'Local'),
      platform,
    );
    return pathMod.join(localAppData, PLUGIN_ID);
  }
  if (platform === 'darwin') {
    return pathMod.join(home, 'Library', 'Application Support', PLUGIN_ID);
  }
  const xdgState = resolveAbsoluteEnvPath(
    env.XDG_STATE_HOME,
    pathMod.join(home, '.local', 'state'),
    platform,
  );
  return pathMod.join(xdgState, PLUGIN_ID);
}

export function resolveHostPaths({
  platform = process.platform,
  env = process.env,
  home = os.homedir(),
} = {}) {
  const pathMod = pathModuleFor(platform);
  const geminiRoot = pathMod.join(home, '.gemini');
  const defaultAppData = pathMod.join(geminiRoot, 'antigravity');
  const appDataDir = resolveAbsoluteEnvPath(env[APP_DATA_DIR_ENV], defaultAppData, platform);
  return {
    geminiRoot,
    hostConfigFile: pathMod.join(geminiRoot, 'config', 'config.json'),
    pluginInstallDir: pathMod.join(geminiRoot, 'config', 'plugins', PLUGIN_ID),
    appDataDir,
  };
}

export function resolveStateLayout(options = {}) {
  const platform = options.platform || process.platform;
  const pathMod = pathModuleFor(platform);
  const programHome = resolveProgramHome(options);
  const stateRoot = resolveStateRoot(options);
  const host = resolveHostPaths(options);

  const stateDir = pathMod.join(stateRoot, 'state');
  const pluginStateDir = pathMod.join(stateDir, 'plugin');
  const gatewayStateDir = pathMod.join(stateDir, 'gateway');
  const gatewayDbDir = pathMod.join(gatewayStateDir, 'data');
  const patchStateDir = pathMod.join(stateDir, 'patch');
  const ideStateDir = pathMod.join(stateDir, 'ide');

  const backupsDir = pathMod.join(stateRoot, 'backups');
  const patchBackupsDir = pathMod.join(backupsDir, 'patches');
  const logsDir = pathMod.join(stateRoot, 'logs');
  const runDir = pathMod.join(stateRoot, 'run');

  return {
    platform,
    programHome,
    stateRoot,
    host,
    configFile: pathMod.join(stateRoot, 'config.json'),
    stateDir,
    pluginStateDir,
    pluginSidecarStateDir: pathMod.join(pluginStateDir, 'sidecar'),
    gatewayStateDir,
    gatewayDbDir,
    gatewayDbPath: pathMod.join(gatewayDbDir, 'gateway.db'),
    gatewayCertsDir: pathMod.join(gatewayStateDir, 'certs'),
    gatewayAuthDir: pathMod.join(gatewayStateDir, 'auth'),
    patchStateDir,
    ideStateDir,
    autostartFile: pathMod.join(stateDir, 'autostart.json'),
    backupsDir,
    pluginBackupsDir: pathMod.join(backupsDir, 'plugin'),
    configBackupsDir: pathMod.join(backupsDir, 'config'),
    rollbackV1Dir: pathMod.join(backupsDir, 'rollback-v1'),
    patchBackupsDir,
    patchRecoveredDir: pathMod.join(patchBackupsDir, 'recovered'),
    logsDir,
    logFile: pathMod.join(logsDir, `${PLUGIN_ID}.jsonl`),
    runDir,
    migrationReceiptFile: pathMod.join(stateRoot, 'migration.json'),
    lockPath(scope) {
      return pathMod.join(runDir, `${assertSafeId(scope, 'lock scope')}.lock`);
    },
    patchDeploymentPaths(deploymentId) {
      const safeId = assertSafeId(deploymentId, 'deployment id');
      return {
        stateDir: pathMod.join(patchStateDir, safeId),
        stateFile: pathMod.join(patchStateDir, safeId, 'state.json'),
        backupsDir: pathMod.join(patchBackupsDir, safeId),
      };
    },
    rollbackBundlePaths(migrationId) {
      const safeId = assertSafeId(migrationId, 'migration id');
      const dir = pathMod.join(backupsDir, 'rollback-v1', safeId);
      return {
        dir,
        manifestFile: pathMod.join(dir, 'manifest.json'),
        dbSnapshotFile: pathMod.join(dir, 'gateway.db'),
      };
    },
  };
}
