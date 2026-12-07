import os from 'node:os';
import path, { posix, win32 } from 'node:path';

export const STATE_HOME_ENV = 'ANTIGRAVITY_ADDON_STATE_DIR';
export const GATEWAY_DATA_ENV = 'AG_GATEWAY_DATA_DIR';
export const APP_DATA_ENV = 'ANTIGRAVITY_APP_DATA_DIR';

function pathModuleFor(platform) {
  return platform === 'win32' ? win32 : posix;
}

export function resolveAbsoluteEnvPath(rawValue, fallback, platform = process.platform) {
  const trimmed = typeof rawValue === 'string' ? rawValue.trim() : '';
  const pathMod = pathModuleFor(platform);
  if (trimmed && pathMod.isAbsolute(trimmed)) return pathMod.normalize(trimmed);
  return fallback;
}

export function antigravityUserDataDir({
  platform = process.platform,
  env = process.env,
  home = os.homedir(),
} = {}) {
  const pathMod = pathModuleFor(platform);
  if (platform === 'win32') {
    const appData = resolveAbsoluteEnvPath(env.APPDATA, pathMod.join(home, 'AppData', 'Roaming'), platform);
    return pathMod.join(appData, 'Antigravity');
  }
  if (platform === 'darwin') {
    return pathMod.join(home, 'Library', 'Application Support', 'Antigravity');
  }
  const xdgConfig = resolveAbsoluteEnvPath(env.XDG_CONFIG_HOME, pathMod.join(home, '.config'), platform);
  return pathMod.join(xdgConfig, 'Antigravity');
}

export function devToolsPortFile(options = {}) {
  const platform = options.platform || process.platform;
  return pathModuleFor(platform).join(antigravityUserDataDir(options), 'DevToolsActivePort');
}

export function geminiRootDir({ home = os.homedir(), platform = process.platform } = {}) {
  return pathModuleFor(platform).join(home, '.gemini');
}

export function appDataDir({ env = process.env, home = os.homedir(), platform = process.platform } = {}) {
  const fallback = pathModuleFor(platform).join(geminiRootDir({ home, platform }), 'antigravity');
  return resolveAbsoluteEnvPath(env[APP_DATA_ENV], fallback, platform);
}

export function kitPaths(options = {}) {
  const platform = options.platform || process.platform;
  const pathMod = pathModuleFor(platform);
  const gemini = geminiRootDir(options);
  const agyData = appDataDir(options);
  return {
    gemini,
    configFile: pathMod.join(gemini, 'config', 'config.json'),
    pluginDir: pathMod.join(gemini, 'config', 'plugins', 'agy-kit'),
    pluginDataDir: pathMod.join(agyData, 'plugin_data', 'agy-kit'),
    sidecarDataDir: pathMod.join(agyData, 'sidecar_data', 'agy-kit'),
    patchLockFile: pathMod.join(agyData, 'agy-kit-patch.lock'),
  };
}

export function legacyPowertoolsPaths(options = {}) {
  const platform = options.platform || process.platform;
  const pathMod = pathModuleFor(platform);
  const gemini = geminiRootDir(options);
  const agyData = appDataDir(options);
  return {
    pluginDir: pathMod.join(gemini, 'config', 'plugins', 'agy-powertools'),
    pluginDataDir: pathMod.join(agyData, 'plugin_data', 'agy-powertools'),
    sidecarDataDir: pathMod.join(agyData, 'sidecar_data', 'agy-powertools'),
  };
}

export function patcherStateHome({
  platform = process.platform,
  env = process.env,
  home = os.homedir(),
  override = '',
} = {}) {
  const pathMod = pathModuleFor(platform);
  if (override && override.trim()) return pathMod.resolve(override.trim());
  const fromEnv = resolveAbsoluteEnvPath(env[STATE_HOME_ENV], '', platform);
  if (fromEnv) return fromEnv;
  if (platform === 'win32') {
    const localAppData = resolveAbsoluteEnvPath(
      env.LOCALAPPDATA,
      pathMod.join(home, 'AppData', 'Local'),
      platform,
    );
    return pathMod.join(localAppData, 'antigravity-add-model');
  }
  if (platform === 'darwin') {
    return pathMod.join(home, 'Library', 'Application Support', 'antigravity-add-model');
  }
  const xdgState = resolveAbsoluteEnvPath(env.XDG_STATE_HOME, pathMod.join(home, '.local', 'state'), platform);
  return pathMod.join(xdgState, 'antigravity-add-model');
}

export function gatewayDataDir({
  platform = process.platform,
  env = process.env,
  home = os.homedir(),
} = {}) {
  const fallback = pathModuleFor(platform).join(appDataDir({ env, home, platform }), 'gateway');
  return resolveAbsoluteEnvPath(env[GATEWAY_DATA_ENV], fallback, platform);
}

export function normalizeNativePath(p) {
  return path.normalize(p);
}
