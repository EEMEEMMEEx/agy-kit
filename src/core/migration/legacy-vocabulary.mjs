import os from 'node:os';
import { posix, win32 } from 'node:path';

/**
 * ONLY source file in the repository permitted to contain legacy identifiers,
 * paths, env keys, markers, vault prefixes, and storage keys for one-time
 * migration and local v2 -> v1 rollback.
 */

export const LEGACY_SOURCE_KINDS = Object.freeze({
  PLUGIN: 'legacy-plugin',
  ADDON: 'legacy-addon',
  PATCH: 'legacy-patch',
});

export const LEGACY_IDS = Object.freeze({
  pluginId: 'agy-powertools',
  patchStateDirName: 'antigravity-add-model',
  gatewayPackageName: '@vahapogut/antigravity-model-gateway',
  gatewayDirName: 'gateway',
});

export const LEGACY_ENV_KEYS = Object.freeze({
  pluginVersion: 'AGY_POWERTOOLS_VERSION',
  pluginProxySpec: 'AGY_POWERTOOLS_PROXY_SPEC',
  pluginDataDir: 'AGY_POWERTOOLS_DATA_DIR',
  pluginNoPrompt: 'AGY_POWERTOOLS_NO_PROMPT',
  patchStateDir: 'ANTIGRAVITY_ADDON_STATE_DIR',
  gatewayDataDir: 'AG_GATEWAY_DATA_DIR',
  appDataDir: 'ANTIGRAVITY_APP_DATA_DIR',
});

export const LEGACY_MARKERS = Object.freeze({
  runtimeMarker: '/* antigravity-model-patch: vendor-runtime-v1 */',
  inAppStateDir: '.antigravity-model-patch',
  proxyMarker: 'antigravity-proxy.json',
  hookKey: 'agy-powertools-telemetry',
  mcpServerKey: 'agy-powertools_external',
  directLauncher: 'agy-powertools-direct-launcher',
  launcherMarker: '.agy-powertools-launcher',
});

export const LEGACY_VAULT_NAMES = Object.freeze({
  accountPrefix: 'agy-powertools-account',
  sshAccountPrefix: 'agy-powertools-ssh-account',
  secretPrefix: 'agy-powertools-secret',
  userName: 'agy-powertools',
});

export const LEGACY_STORAGE_KEYS = Object.freeze({
  rootAttr: 'data-agy-powertools-root',
  pageTestId: 'agy-powertools-page',
  languageKey: 'agy-powertools-language',
  storagePrefix: 'agy-powertools:',
  customCssKey: 'agy-powertools-custom-css',
  globalPrefix: '__agyPowertools',
  accountPrefix: 'agy-powertools:account:',
});

export const LEGACY_PLUGIN_CONFIG_FILES = Object.freeze([
  'settings.json',
  'kit-config.json',
  'ai-providers.json',
  'kit-custom-models.json',
  'pricing.json',
]);

export const LEGACY_GATEWAY_CONFIG_FILES = Object.freeze([
  'models.json',
  'pricing.json',
]);

export const LEGACY_LITERAL_SCAN_RE =
  /agy[-_ ]?powertools|antigravity[-_ ]?add[-_ ]?model|ANTIGRAVITY_ADDON_STATE_DIR|AG_GATEWAY_DATA_DIR|antigravity-model-patch/i;

function pathModuleFor(platform) {
  return platform === 'win32' ? win32 : posix;
}

function resolveAbsEnv(raw, fallback, platform) {
  const pathMod = pathModuleFor(platform);
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (trimmed && pathMod.isAbsolute(trimmed)) return pathMod.normalize(trimmed);
  return fallback;
}

export function resolveLegacyPaths({
  home = os.homedir(),
  platform = process.platform,
  env = process.env,
  patcherStateOverride = '',
  gatewayDataOverride = '',
} = {}) {
  const pathMod = pathModuleFor(platform);
  const geminiRoot = pathMod.join(home, '.gemini');
  const defaultAppData = pathMod.join(geminiRoot, 'antigravity');
  const appDataDir = resolveAbsEnv(env[LEGACY_ENV_KEYS.appDataDir], defaultAppData, platform);

  const patchStateFallback = (() => {
    if (platform === 'win32') {
      const localAppData = resolveAbsEnv(env.LOCALAPPDATA, pathMod.join(home, 'AppData', 'Local'), platform);
      return pathMod.join(localAppData, LEGACY_IDS.patchStateDirName);
    }
    if (platform === 'darwin') {
      return pathMod.join(home, 'Library', 'Application Support', LEGACY_IDS.patchStateDirName);
    }
    const xdgState = resolveAbsEnv(env.XDG_STATE_HOME, pathMod.join(home, '.local', 'state'), platform);
    return pathMod.join(xdgState, LEGACY_IDS.patchStateDirName);
  })();

  const patchStateRoot = patcherStateOverride
    ? pathMod.resolve(patcherStateOverride)
    : resolveAbsEnv(env[LEGACY_ENV_KEYS.patchStateDir], patchStateFallback, platform);

  const gatewayRoot = gatewayDataOverride
    ? pathMod.resolve(gatewayDataOverride)
    : resolveAbsEnv(
      env[LEGACY_ENV_KEYS.gatewayDataDir],
      pathMod.join(appDataDir, LEGACY_IDS.gatewayDirName),
      platform,
    );

  const pluginDataFallback = pathMod.join(appDataDir, 'plugin_data', LEGACY_IDS.pluginId);
  const pluginDataDir = resolveAbsEnv(env[LEGACY_ENV_KEYS.pluginDataDir], pluginDataFallback, platform);

  return {
    geminiRoot,
    hostConfigFile: pathMod.join(geminiRoot, 'config', 'config.json'),
    appDataDir,
    pluginInstallDir: pathMod.join(geminiRoot, 'config', 'plugins', LEGACY_IDS.pluginId),
    pluginDataDir,
    sidecarDataDir: pathMod.join(appDataDir, 'sidecar_data', LEGACY_IDS.pluginId),
    gatewayRoot,
    gatewayDbPath: pathMod.join(gatewayRoot, 'data', 'gateway.db'),
    gatewayEnvFile: pathMod.join(gatewayRoot, '.env'),
    gatewayCertsDir: pathMod.join(gatewayRoot, 'certs'),
    gatewayAuthDir: pathMod.join(gatewayRoot, 'auth'),
    patchStateRoot,
    patchDeploymentsDir: pathMod.join(patchStateRoot, 'deployments'),
  };
}

export function mapLegacyEnvToCanonical(env = {}) {
  const mapped = {};
  if (env[LEGACY_ENV_KEYS.pluginVersion]) mapped.AGY_KIT_VERSION = env[LEGACY_ENV_KEYS.pluginVersion];
  if (env[LEGACY_ENV_KEYS.pluginProxySpec]) mapped.AGY_KIT_PROXY_SPEC = env[LEGACY_ENV_KEYS.pluginProxySpec];
  if (env[LEGACY_ENV_KEYS.pluginDataDir]) mapped.AGY_KIT_DATA_DIR = env[LEGACY_ENV_KEYS.pluginDataDir];
  if (env[LEGACY_ENV_KEYS.pluginNoPrompt]) mapped.AGY_KIT_NO_PROMPT = env[LEGACY_ENV_KEYS.pluginNoPrompt];
  if (env[LEGACY_ENV_KEYS.patchStateDir]) mapped.AGY_KIT_STATE_DIR = env[LEGACY_ENV_KEYS.patchStateDir];
  if (env[LEGACY_ENV_KEYS.appDataDir]) mapped.AGY_KIT_APP_DATA_DIR = env[LEGACY_ENV_KEYS.appDataDir];
  return mapped;
}

export function buildIsolatedEnv(home, baseEnv = process.env, platform = process.platform) {
  if (!home) return baseEnv;
  const pathMod = pathModuleFor(platform);
  const resolvedHome = pathMod.resolve(home);
  const isInside = (value) => {
    if (!value) return false;
    const rel = pathMod.relative(resolvedHome, pathMod.resolve(value));
    return !rel.startsWith('..') && !pathMod.isAbsolute(rel);
  };
  const next = { ...baseEnv };
  for (const key of [
    'LOCALAPPDATA',
    'APPDATA',
    'XDG_STATE_HOME',
    'XDG_CONFIG_HOME',
    ...Object.values(LEGACY_ENV_KEYS),
  ]) {
    if (next[key] && !isInside(next[key])) delete next[key];
  }
  return next;
}

export function containsLegacyLiteral(value) {
  if (typeof value === 'string') return LEGACY_LITERAL_SCAN_RE.test(value);
  if (Array.isArray(value)) return value.some((item) => containsLegacyLiteral(item));
  if (value && typeof value === 'object') {
    return Object.entries(value).some(([k, v]) => LEGACY_LITERAL_SCAN_RE.test(k) || containsLegacyLiteral(v));
  }
  return false;
}
