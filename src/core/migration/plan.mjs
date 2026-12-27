import fs from 'node:fs';
import path from 'node:path';
import { checkDiskSpace, sha256File, walkTreeManifest } from '../atomic-fs.mjs';
import { resolveStateLayout } from '../state-layout.mjs';
import {
  LEGACY_GATEWAY_CONFIG_FILES,
  LEGACY_IDS,
  LEGACY_PLUGIN_CONFIG_FILES,
  LEGACY_SOURCE_KINDS,
  resolveLegacyPaths,
} from './legacy-vocabulary.mjs';
import { fingerprintSqliteGroup } from './sqlite-snapshot.mjs';

function sameDevice(pathA, pathB) {
  const findExisting = (p) => {
    let cur = path.resolve(p);
    while (!fs.existsSync(cur)) {
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
    return cur;
  };
  try {
    return fs.statSync(findExisting(pathA)).dev === fs.statSync(findExisting(pathB)).dev;
  } catch {
    return true;
  }
}

function readJsonIfExists(filePath) {
  if (!fs.existsSync(filePath)) return { exists: false, value: null, error: null };
  try {
    return { exists: true, value: JSON.parse(fs.readFileSync(filePath, 'utf8')), error: null };
  } catch (err) {
    return { exists: true, value: null, error: err.message };
  }
}

function inspectPatchDeployments(deploymentsDir) {
  const valid = [];
  const recovered = [];
  if (!fs.existsSync(deploymentsDir)) return { exists: false, valid, recovered, totalBytes: 0 };
  let totalBytes = 0;

  for (const name of fs.readdirSync(deploymentsDir).sort()) {
    const depDir = path.join(deploymentsDir, name);
    const stat = fs.lstatSync(depDir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) continue;
    const stateFile = path.join(depDir, 'state.json');
    const stateParsed = readJsonIfExists(stateFile);
    const manifest = walkTreeManifest(depDir, { refuseSymlinks: true });
    totalBytes += manifest.totalBytes;

    if (!stateParsed.exists || stateParsed.error || ![1, 2].includes(stateParsed.value?.schema)) {
      recovered.push({
        id: name,
        dir: depDir,
        reason: stateParsed.error ? 'CORRUPT_STATE_JSON' : !stateParsed.exists ? 'MISSING_STATE_JSON' : 'UNSUPPORTED_SCHEMA',
        treeHash: manifest.treeHash,
        totalBytes: manifest.totalBytes,
      });
    } else {
      valid.push({
        id: name,
        dir: depDir,
        schema: stateParsed.value.schema,
        treeHash: manifest.treeHash,
        fileCount: manifest.fileCount,
        totalBytes: manifest.totalBytes,
      });
    }
  }
  return { exists: true, valid, recovered, totalBytes };
}

function computeConflicts(legacy, layout) {
  const conflicts = [];
  const checkTreeConflict = (srcDir, dstDir, component) => {
    if (!fs.existsSync(srcDir) || !fs.existsSync(dstDir)) return;
    const srcManifest = walkTreeManifest(srcDir, { refuseSymlinks: true });
    const dstManifest = walkTreeManifest(dstDir, { refuseSymlinks: true });
    if (dstManifest.fileCount > 0 && srcManifest.treeHash !== dstManifest.treeHash) {
      conflicts.push({ component, reason: 'DESTINATION_DIFFERS', sourceHash: srcManifest.treeHash, destHash: dstManifest.treeHash });
    }
  };
  checkTreeConflict(legacy.pluginDataDir, layout.pluginStateDir, 'plugin-data');
  checkTreeConflict(legacy.sidecarDataDir, layout.pluginSidecarStateDir, 'plugin-sidecar');

  if (fs.existsSync(legacy.gatewayDbPath) && fs.existsSync(layout.gatewayDbPath)) {
    const srcHash = sha256File(legacy.gatewayDbPath);
    const dstHash = sha256File(layout.gatewayDbPath);
    if (srcHash !== dstHash) {
      conflicts.push({ component: 'gateway-db', reason: 'DESTINATION_DIFFERS', sourceHash: srcHash, destHash: dstHash });
    }
  }
  return conflicts;
}

export function planMigration({
  home,
  platform = process.platform,
  env = process.env,
  stateDirOverride = '',
  patcherStateOverride = '',
  gatewayDataOverride = '',
  appStateHint = 'unknown',
  diskStatfs = fs.statfsSync,
  diskHeadroomRatio,
  diskReserveBytes,
} = {}) {
  const legacy = resolveLegacyPaths({ home, platform, env, patcherStateOverride, gatewayDataOverride });
  const layout = resolveStateLayout({ home, platform, env, override: stateDirOverride });

  const sourceKinds = [];
  const inventory = {};
  const actions = [];
  let estimatedBytes = 0;

  // 1. Legacy plugin install, host registration, data, and sidecar.
  const hostCfg = readJsonIfExists(legacy.hostConfigFile);
  const hasLegacyRegistration = Boolean(hostCfg.value?.plugins?.[LEGACY_IDS.pluginId]);
  const hasPluginInstall = fs.existsSync(legacy.pluginInstallDir);
  const hasPluginData = fs.existsSync(legacy.pluginDataDir);
  const hasSidecarData = fs.existsSync(legacy.sidecarDataDir);
  if (hasLegacyRegistration || hasPluginInstall || hasPluginData || hasSidecarData) {
    sourceKinds.push(LEGACY_SOURCE_KINDS.PLUGIN);
  }

  if (hasPluginInstall) {
    const m = walkTreeManifest(legacy.pluginInstallDir, { refuseSymlinks: true });
    inventory.pluginInstall = { treeHash: m.treeHash, fileCount: m.fileCount, totalBytes: m.totalBytes };
    estimatedBytes += m.totalBytes;
    actions.push({ phase: 'prepare', component: 'plugin-install', op: 'archive-and-stage', bytes: m.totalBytes });
  }
  if (hasPluginData) {
    const m = walkTreeManifest(legacy.pluginDataDir, { refuseSymlinks: true });
    inventory.pluginData = { treeHash: m.treeHash, fileCount: m.fileCount, totalBytes: m.totalBytes };
    estimatedBytes += m.totalBytes;
    const configPresent = LEGACY_PLUGIN_CONFIG_FILES.filter((name) => fs.existsSync(path.join(legacy.pluginDataDir, name)));
    inventory.pluginConfigFiles = configPresent;
    actions.push({ phase: 'prepare', component: 'plugin-data', op: 'stage-copy-and-merge-config', bytes: m.totalBytes });
  }
  if (hasSidecarData) {
    const m = walkTreeManifest(legacy.sidecarDataDir, { refuseSymlinks: true });
    inventory.sidecarData = { treeHash: m.treeHash, fileCount: m.fileCount, totalBytes: m.totalBytes };
    estimatedBytes += m.totalBytes;
    actions.push({ phase: 'prepare', component: 'plugin-sidecar', op: 'stage-copy', bytes: m.totalBytes });
  }
  if (hasLegacyRegistration) {
    inventory.hostConfig = {
      sha256: sha256File(legacy.hostConfigFile),
      hasPluginEntry: true,
    };
    actions.push({ phase: 'commit', component: 'host-registration', op: 'switch-registration', bytes: 0 });
  }

  // 2. Legacy gateway data & WAL-safe SQLite snapshot.
  const hasGatewayDb = fs.existsSync(legacy.gatewayDbPath);
  const hasGatewayEnv = fs.existsSync(legacy.gatewayEnvFile);
  const gatewayConfigsPresent = LEGACY_GATEWAY_CONFIG_FILES.filter((name) =>
    fs.existsSync(path.join(legacy.gatewayRoot, name)),
  );
  if (hasGatewayDb || hasGatewayEnv || gatewayConfigsPresent.length > 0) {
    sourceKinds.push(LEGACY_SOURCE_KINDS.ADDON);
  }
  if (hasGatewayDb) {
    const group = fingerprintSqliteGroup(legacy.gatewayDbPath);
    const dbBytes = Object.values(group.files).reduce((acc, f) => acc + (f?.size || 0), 0);
    inventory.gatewayDb = { groupHash: group.groupHash, bytes: dbBytes, hasWal: Boolean(group.files.wal) };
    estimatedBytes += dbBytes * 2; // rollback snapshot + promoted v2 DB
    actions.push({ phase: 'prepare', component: 'gateway-db', op: 'readonly-vacuum-into-snapshot', bytes: dbBytes });
  }
  if (hasGatewayEnv) {
    const stat = fs.statSync(legacy.gatewayEnvFile);
    inventory.gatewayEnv = { size: stat.size, sha256: sha256File(legacy.gatewayEnvFile) };
    actions.push({ phase: 'prepare', component: 'gateway-env', op: 'import-to-vault', bytes: stat.size });
  }
  if (gatewayConfigsPresent.length > 0) {
    inventory.gatewayConfigFiles = gatewayConfigsPresent;
  }

  // 3. Legacy patch deployments.
  const patchInfo = inspectPatchDeployments(legacy.patchDeploymentsDir);
  if (patchInfo.exists && (patchInfo.valid.length > 0 || patchInfo.recovered.length > 0)) {
    sourceKinds.push(LEGACY_SOURCE_KINDS.PATCH);
    inventory.patchDeployments = {
      valid: patchInfo.valid.map(({ id, schema, treeHash, fileCount, totalBytes }) => ({ id, schema, treeHash, fileCount, totalBytes })),
      recovered: patchInfo.recovered.map(({ id, reason, treeHash, totalBytes }) => ({ id, reason, treeHash, totalBytes })),
    };
    estimatedBytes += patchInfo.totalBytes;
    if (patchInfo.valid.length > 0) {
      actions.push({ phase: 'prepare', component: 'patch-deployments', op: 'relocate-verified', bytes: patchInfo.totalBytes });
    }
    if (patchInfo.recovered.length > 0) {
      actions.push({ phase: 'prepare', component: 'patch-recovered', op: 'quarantine-corrupt', bytes: 0 });
    }
  }

  const nothingToMigrate = sourceKinds.length === 0;
  const conflicts = nothingToMigrate ? [] : computeConflicts(legacy, layout);

  // Disk-space preflight: staging + rollback bundle + promoted copy (double count if cross-volume).
  const crossVolume = !sameDevice(legacy.gatewayRoot, layout.stateRoot) || !sameDevice(legacy.pluginDataDir, layout.stateRoot);
  const stateRequiredBytes = estimatedBytes * (crossVolume ? 3 : 2);
  let diskCheck = { ok: true, checks: [] };
  if (!nothingToMigrate) {
    try {
      diskCheck = checkDiskSpace(
        [{ path: layout.stateRoot, bytes: stateRequiredBytes }],
        {
          statfs: diskStatfs,
          ...(diskHeadroomRatio !== undefined ? { headroomRatio: diskHeadroomRatio } : {}),
          ...(diskReserveBytes !== undefined ? { reserveBytes: diskReserveBytes } : {}),
        },
      );
    } catch (err) {
      diskCheck = { ok: false, code: err.code || 'INSUFFICIENT_DISK_SPACE', error: err.message, checks: err.details || [] };
    }
  }

  return {
    ok: conflicts.length === 0 && diskCheck.ok,
    nothingToMigrate,
    sourceKinds: Array.from(new Set(sourceKinds)).sort(),
    appStateHint,
    inventory,
    conflicts,
    recovered: patchInfo.recovered,
    diskCheck,
    estimatedBytes: stateRequiredBytes,
    actions,
    paths: {
      stateRoot: layout.stateRoot,
      configFile: layout.configFile,
      migrationReceiptFile: layout.migrationReceiptFile,
    },
  };
}
