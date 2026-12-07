import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  atomicWriteFileSync,
  gatewayDataDir,
  getKitVersion,
  kitPaths,
  legacyPowertoolsPaths,
  patcherStateHome,
} from '../../shared/src/index.mjs';

function readJsonSafe(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function listFilesRecursive(rootDir, rel = '') {
  const results = [];
  const current = rel ? path.join(rootDir, rel) : rootDir;
  if (!fs.existsSync(current)) return results;
  for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
    const childRel = rel ? path.join(rel, entry.name) : entry.name;
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(rootDir, childRel));
    } else if (entry.isFile()) {
      results.push(childRel);
    }
  }
  return results;
}

export function detectLegacyInstallations({
  home = os.homedir(),
  platform = process.platform,
  env = process.env,
  patcherStateOverride = '',
} = {}) {
  const kit = kitPaths({ home, platform, env });
  const legacy = legacyPowertoolsPaths({ home, platform, env });
  const patchHome = patcherStateHome({ home, platform, env, override: patcherStateOverride });
  const gatewayDir = gatewayDataDir({ home, platform, env });

  const config = readJsonSafe(kit.configFile, {});
  const legacyPluginConfig = config?.plugins?.['agy-powertools'] ?? null;
  const legacyPluginInstalled = fs.existsSync(path.join(legacy.pluginDir, 'plugin.json'));
  const legacyPluginDataFiles = listFilesRecursive(legacy.pluginDataDir);

  const deploymentsDir = path.join(patchHome, 'deployments');
  const patchDeployments = fs.existsSync(deploymentsDir)
    ? fs.readdirSync(deploymentsDir).filter((name) => {
        try {
          return fs.statSync(path.join(deploymentsDir, name)).isDirectory();
        } catch {
          return false;
        }
      })
    : [];
  const gatewayFiles = listFilesRecursive(gatewayDir);

  return {
    kit,
    legacy,
    powertools: {
      detected: Boolean(legacyPluginInstalled || legacyPluginConfig || legacyPluginDataFiles.length > 0),
      pluginInstalled: legacyPluginInstalled,
      pluginConfigEntry: legacyPluginConfig,
      dataFileCount: legacyPluginDataFiles.length,
      dataFiles: legacyPluginDataFiles,
    },
    addModel: {
      detected: Boolean(patchDeployments.length > 0 || gatewayFiles.length > 0),
      patcherStateHome: patchHome,
      deploymentCount: patchDeployments.length,
      deployments: patchDeployments,
      gatewayDataDir: gatewayDir,
      gatewayFileCount: gatewayFiles.length,
    },
  };
}

export function migrateInstallation({
  home = os.homedir(),
  platform = process.platform,
  env = process.env,
  patcherStateOverride = '',
  dryRun = false,
  force = false,
} = {}) {
  const detected = detectLegacyInstallations({ home, platform, env, patcherStateOverride });
  const { kit, legacy, powertools, addModel } = detected;
  const actions = [];
  const copiedFiles = [];
  const skippedFiles = [];

  if (!powertools.detected && !addModel.detected) {
    return {
      ok: true,
      dryRun,
      version: getKitVersion(),
      nothingToMigrate: true,
      powertools: { detected: false, copied: 0, skipped: 0, configUpdated: false },
      addModel: { detected: false, preservedInPlace: false, deploymentCount: 0, gatewayFileCount: 0 },
      actions,
    };
  }

  // 1. Copy legacy agy-powertools plugin_data into plugin_data/agy-kit without clobbering existing files.
  if (powertools.dataFiles.length > 0) {
    for (const rel of powertools.dataFiles) {
      const src = path.join(legacy.pluginDataDir, rel);
      const dst = path.join(kit.pluginDataDir, rel);
      const dstExists = fs.existsSync(dst);
      if (dstExists && !force) {
        skippedFiles.push(rel);
        continue;
      }
      actions.push({ type: 'copy-plugin-data', src, dst });
      copiedFiles.push(rel);
      if (!dryRun) {
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(src, dst);
      }
    }
  }

  // 2. Update ~/.gemini/config/config.json: disable legacy agy-powertools entry and ensure agy-kit entry exists.
  let configUpdated = false;
  if (powertools.detected && fs.existsSync(kit.configFile)) {
    const config = readJsonSafe(kit.configFile, null);
    if (config && typeof config === 'object') {
      const plugins = config.plugins && typeof config.plugins === 'object' ? { ...config.plugins } : {};
      const legacyEntry = plugins['agy-powertools'];
      const kitEntry = plugins['agy-kit'];
      const needsDisableLegacy = legacyEntry && legacyEntry.enabled !== false;
      const needsRegisterKit = !kitEntry;

      if (needsDisableLegacy || needsRegisterKit) {
        configUpdated = true;
        actions.push({
          type: 'update-config-json',
          configFile: kit.configFile,
          disableLegacy: Boolean(needsDisableLegacy),
          registerKit: Boolean(needsRegisterKit),
        });
        if (!dryRun) {
          const backupPath = path.join(kit.pluginDataDir, 'backups', 'config.pre-migrate.json');
          if (!fs.existsSync(backupPath)) {
            atomicWriteFileSync(backupPath, fs.readFileSync(kit.configFile, 'utf8'));
          }
          if (needsRegisterKit) {
            plugins['agy-kit'] = {
              ...(legacyEntry && typeof legacyEntry === 'object' ? legacyEntry : {}),
              enabled: legacyEntry?.enabled ?? true,
              migratedFrom: 'agy-powertools',
            };
          }
          if (needsDisableLegacy) {
            plugins['agy-powertools'] = {
              ...legacyEntry,
              enabled: false,
              migratedTo: 'agy-kit',
            };
          }
          const nextConfig = { ...config, plugins };
          atomicWriteFileSync(kit.configFile, `${JSON.stringify(nextConfig, null, 2)}\n`);
        }
      }
    }
  }

  // 3. Preserve antigravity-add-model backups & gateway data in-place (zero risk to existing app.asar restore points).
  if (addModel.detected) {
    actions.push({
      type: 'preserve-add-model-in-place',
      patcherStateHome: addModel.patcherStateHome,
      deploymentCount: addModel.deploymentCount,
      gatewayDataDir: addModel.gatewayDataDir,
      gatewayFileCount: addModel.gatewayFileCount,
    });
  }

  // 4. Write migration receipt (non-dry-run only).
  const receiptPath = path.join(kit.pluginDataDir, 'migration-receipt.json');
  const receipt = {
    schema: 1,
    migratedAt: new Date().toISOString(),
    kitVersion: getKitVersion(),
    powertools: {
      detected: powertools.detected,
      legacyPluginDir: legacy.pluginDir,
      legacyDataDir: legacy.pluginDataDir,
      copiedFiles: copiedFiles.length,
      skippedFiles: skippedFiles.length,
      configUpdated,
    },
    addModel: {
      detected: addModel.detected,
      preservedInPlace: addModel.detected,
      patcherStateHome: addModel.patcherStateHome,
      deploymentCount: addModel.deploymentCount,
      gatewayDataDir: addModel.gatewayDataDir,
      gatewayFileCount: addModel.gatewayFileCount,
    },
  };
  if (!dryRun) {
    atomicWriteFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
  }

  return {
    ok: true,
    dryRun,
    version: getKitVersion(),
    nothingToMigrate: false,
    receiptPath,
    powertools: {
      detected: powertools.detected,
      copied: copiedFiles.length,
      skipped: skippedFiles.length,
      configUpdated,
    },
    addModel: {
      detected: addModel.detected,
      preservedInPlace: addModel.detected,
      deploymentCount: addModel.deploymentCount,
      gatewayFileCount: addModel.gatewayFileCount,
    },
    actions,
  };
}

export function parseMigrateArgs(argv = []) {
  const opts = { dryRun: false, json: false, force: false, home: undefined, patcherStateOverride: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--force') opts.force = true;
    else if (arg === '--home' && argv[i + 1]) {
      opts.home = argv[i + 1];
      i += 1;
    } else if (arg === '--state-dir' && argv[i + 1]) {
      opts.patcherStateOverride = argv[i + 1];
      i += 1;
    }
  }
  return opts;
}
