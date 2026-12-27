import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { atomicWriteFile } from './atomic-fs.mjs';

async function loadSharedAddonSettings() {
  try {
    const mod = await import('./_shared/pure.mjs');
    if (typeof mod?.validateAddonSettingsStrict === 'function' && typeof mod?.mergeAddonSettingsRaw === 'function') {
      return mod;
    }
  } catch {
    // Fallback to monorepo workspace exports when standalone _shared bundle is not built yet.
  }
  return import('@agy-kit/shared/addon-settings');
}

const shared = await loadSharedAddonSettings();
const { ADDON_SETTINGS_FILE, defaultAddonSettings, mergeAddonSettingsRaw, parseAddonSettings, validateAddonSettingsStrict } = shared;

function sha256(text) {
  return createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

export function resolveAddonSettingsPaths({ appDataDir = '', env = process.env, home = homedir() } = {}) {
  const dir = appDataDir || env.ANTIGRAVITY_APP_DATA_DIR || join(home, '.gemini', 'antigravity');
  return {
    appDataDir: dir,
    settingsFile: join(dir, ADDON_SETTINGS_FILE),
    backupFile: join(dir, `${ADDON_SETTINGS_FILE}.bak`),
    modelsFile: join(dir, 'custom_models.json'),
  };
}

/**
 * Extract ONLY saved custom model names from `custom_models.json`.
 * Never returns API keys, headers, URLs, or any other credential-bearing fields.
 */
export function readSavedModelNames(modelsFile) {
  if (!existsSync(modelsFile)) return [];
  try {
    const raw = JSON.parse(readFileSync(modelsFile, 'utf8').replace(/^\uFEFF/, ''));
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.models) ? raw.models : [];
    const names = [];
    for (const item of list) {
      if (item && typeof item === 'object' && typeof item.name === 'string' && item.name.trim()) {
        names.push(item.name.trim());
      }
    }
    return [...new Set(names)];
  } catch {
    return [];
  }
}

export function readAddonSettingsState(options = {}) {
  const paths = resolveAddonSettingsPaths(options);
  const exists = existsSync(paths.settingsFile);
  let rawText = '';
  const warnings = [];
  if (exists) {
    try {
      rawText = readFileSync(paths.settingsFile, 'utf8');
    } catch (error) {
      warnings.push(`Could not read ${ADDON_SETTINGS_FILE}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const settings = exists && rawText ? parseAddonSettings(rawText, (m) => warnings.push(m)) : defaultAddonSettings();
  const savedModelNames = readSavedModelNames(paths.modelsFile);
  return {
    ok: true,
    exists,
    path: paths.settingsFile,
    hash: sha256(rawText),
    settings,
    warnings,
    savedModelNames,
  };
}

export function saveAddonSettings(payload = {}, options = {}) {
  const paths = resolveAddonSettingsPaths(options);
  const exists = existsSync(paths.settingsFile);
  const currentRaw = exists ? readFileSync(paths.settingsFile, 'utf8') : '';
  const currentHash = sha256(currentRaw);

  if (typeof payload.expectedHash === 'string' && payload.expectedHash !== currentHash) {
    return {
      ok: false,
      status: 409,
      conflict: true,
      error: 'addon_settings.json changed on disk since you loaded it. Reload before saving.',
      currentHash,
    };
  }

  const patch = payload.patch && typeof payload.patch === 'object' && !Array.isArray(payload.patch) ? payload.patch : {};
  let merged;
  try {
    merged = mergeAddonSettingsRaw(currentRaw, patch);
  } catch {
    return {
      ok: false,
      status: 400,
      errors: [{ field: 'root', message: 'Existing addon_settings.json is not valid JSON; fix or back it up manually before saving.' }],
      error: 'Existing addon_settings.json is not valid JSON.',
    };
  }

  const savedModelNames = readSavedModelNames(paths.modelsFile);
  // Only cross-check model existence when custom_models.json exists and has models, or when caller forces strict model check.
  const checkModels = options.strictModels ?? (existsSync(paths.modelsFile) ? savedModelNames : undefined);
  const validation = validateAddonSettingsStrict(merged, { savedModelNames: checkModels });
  if (!validation.ok) {
    return {
      ok: false,
      status: 400,
      errors: validation.errors,
      error: validation.errors[0]?.message || 'Validation failed.',
    };
  }

  if (exists) {
    copyFileSync(paths.settingsFile, paths.backupFile);
  }
  const outputText = `${JSON.stringify(validation.value, null, 2)}\n`;
  atomicWriteFile(paths.settingsFile, outputText);
  const warnings = [];
  const settings = parseAddonSettings(outputText, (m) => warnings.push(m));
  return {
    ok: true,
    status: 200,
    path: paths.settingsFile,
    backupPath: exists ? paths.backupFile : null,
    hash: sha256(outputText),
    settings,
    warnings,
    savedModelNames,
  };
}
