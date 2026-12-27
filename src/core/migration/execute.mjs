import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertWithinRoot,
  atomicWriteFileSync,
  fsyncDirSafe,
  renameWithRetry,
  sha256Buffer,
  sha256File,
  walkTreeManifest,
} from '../atomic-fs.mjs';
import { loadConfig, saveConfig, createDefaultConfig } from '../config.mjs';
import { withLock } from '../locks.mjs';
import { SENSITIVE_KEY_RE } from '../logging.mjs';
import { PLUGIN_ID, resolveStateLayout } from '../state-layout.mjs';
import {
  LEGACY_GATEWAY_CONFIG_FILES,
  LEGACY_IDS,
  LEGACY_PLUGIN_CONFIG_FILES,
  LEGACY_VAULT_NAMES,
  resolveLegacyPaths,
} from './legacy-vocabulary.mjs';
import { planMigration } from './plan.mjs';
import {
  RECEIPT_PHASES,
  beginJournalIntent,
  completeJournalIntent,
  createReceipt,
  loadReceipt,
  saveReceiptAtomic,
} from './receipts.mjs';
import {
  computeLogicalDatabaseBaseline,
  fingerprintSqliteGroup,
  removeSqliteGroupFiles,
  snapshotSqliteReadOnly,
} from './sqlite-snapshot.mjs';

function copyTreeVerified(srcDir, dstDir) {
  const manifest = walkTreeManifest(srcDir, { refuseSymlinks: true });
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of manifest.entries) {
    const src = assertWithinRoot(manifest.root, path.join(manifest.root, entry.path));
    const dst = assertWithinRoot(dstDir, path.join(dstDir, entry.path));
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    if (process.platform !== 'win32') {
      try { fs.chmodSync(dst, entry.mode); } catch {}
    }
    if (sha256File(dst) !== entry.sha256) {
      const err = new Error(`COPY_VERIFY_FAILED: Hash mismatch copying ${entry.path}`);
      err.code = 'COPY_VERIFY_FAILED';
      throw err;
    }
  }
  return manifest;
}

function hashFileOrNull(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const stat = fs.lstatSync(filePath);
  if (stat.isDirectory()) return walkTreeManifest(filePath, { refuseSymlinks: true }).treeHash;
  return sha256File(filePath);
}

function stripSecretsDeep(value, extractedSecrets, keyPrefix) {
  if (Array.isArray(value)) {
    return value.map((item, idx) => stripSecretsDeep(item, extractedSecrets, `${keyPrefix}.${idx}`));
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_RE.test(k) && typeof v === 'string' && v.trim()) {
        extractedSecrets.push({ refId: `${keyPrefix}.${k}`, value: v });
      } else {
        out[k] = stripSecretsDeep(v, extractedSecrets, `${keyPrefix}.${k}`);
      }
    }
    return out;
  }
  return value;
}

function parseDotEnv(content) {
  const entries = [];
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (val) entries.push({ key, value: val });
  }
  return entries;
}

function makeVaultRefId(rawKey) {
  return `cred-${sha256Buffer(rawKey).slice(0, 16)}`;
}

function buildRollbackBundle(legacy, layout, migrationId, stagingDir, stagedSqlite, vault, storage) {
  const bundle = layout.rollbackBundlePaths(migrationId);
  const stageBundleDir = path.join(stagingDir, 'rollback-bundle');
  fs.mkdirSync(stageBundleDir, { recursive: true });
  const entries = [];

  const recordFile = (relPath, srcPath) => {
    const dst = assertWithinRoot(stageBundleDir, path.join(stageBundleDir, relPath));
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(srcPath, dst);
    const sha256 = sha256File(dst);
    const size = fs.statSync(dst).size;
    entries.push({ path: relPath, size, sha256 });
  };

  if (fs.existsSync(legacy.hostConfigFile)) {
    recordFile('host-config.json', legacy.hostConfigFile);
  }
  if (fs.existsSync(legacy.pluginDataDir)) {
    for (const name of LEGACY_PLUGIN_CONFIG_FILES) {
      const p = path.join(legacy.pluginDataDir, name);
      if (fs.existsSync(p)) recordFile(`plugin-configs/${name}`, p);
    }
  }
  if (fs.existsSync(legacy.gatewayRoot)) {
    for (const name of LEGACY_GATEWAY_CONFIG_FILES) {
      const p = path.join(legacy.gatewayRoot, name);
      if (fs.existsSync(p)) recordFile(`gateway-configs/${name}`, p);
    }
  }
  if (fs.existsSync(legacy.gatewayEnvFile)) {
    recordFile('gateway.env', legacy.gatewayEnvFile);
  }
  if (fs.existsSync(legacy.pluginInstallDir)) {
    const m = copyTreeVerified(legacy.pluginInstallDir, path.join(stageBundleDir, 'plugin-install'));
    for (const e of m.entries) {
      entries.push({ path: `plugin-install/${e.path}`, size: e.size, sha256: e.sha256 });
    }
  }
  if (stagedSqlite) {
    recordFile('gateway.db', stagedSqlite.snapshotPath);
  }
  if (vault && typeof vault.exportProtectedSnapshot === 'function') {
    const protectedSnap = vault.exportProtectedSnapshot();
    const target = path.join(stageBundleDir, 'vault-snapshot.json');
    atomicWriteFileSync(target, `${JSON.stringify(protectedSnap, null, 2)}\n`, { mode: 0o600 });
    entries.push({ path: 'vault-snapshot.json', size: fs.statSync(target).size, sha256: sha256File(target) });
  }
  if (storage?.available && typeof storage.readLegacy === 'function') {
    const storageDump = storage.readLegacy();
    const target = path.join(stageBundleDir, 'storage-snapshot.json');
    atomicWriteFileSync(target, `${JSON.stringify(storageDump, null, 2)}\n`, { mode: 0o600 });
    entries.push({ path: 'storage-snapshot.json', size: fs.statSync(target).size, sha256: sha256File(target) });
  }

  entries.sort((a, b) => a.path.localeCompare(b.path));
  const manifest = {
    schema: 1,
    migrationId,
    createdAt: new Date().toISOString(),
    treeHash: sha256Buffer(JSON.stringify(entries.map((e) => [e.path, e.size, e.sha256]))),
    entries,
  };
  atomicWriteFileSync(path.join(stageBundleDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });

  fs.mkdirSync(path.dirname(bundle.dir), { recursive: true });
  renameWithRetry(stageBundleDir, bundle.dir);
  fsyncDirSafe(path.dirname(bundle.dir));
  return { bundle, manifest };
}

function resolveComponentTarget(component, legacy, layout) {
  switch (component) {
    case 'config': return layout.configFile;
    case 'plugin-data': return layout.pluginStateDir;
    case 'plugin-sidecar': return layout.pluginSidecarStateDir;
    case 'gateway-db': return layout.gatewayDbPath;
    case 'host-registration': return legacy.hostConfigFile;
    case 'plugin-install': return layout.host.pluginInstallDir;
    case 'plugin-manifest': return path.join(layout.host.pluginInstallDir, 'plugin.json');
    default: return null;
  }
}

function undoPreparedMigration(receiptFile, receipt, legacy, layout, vault) {
  const bundle = layout.rollbackBundlePaths(receipt.migrationId);
  const journal = [...(receipt.journal || [])].reverse();

  for (const entry of journal) {
    if (entry.status === 'deferred' || entry.status === 'reverted') continue;

    if (entry.component === 'vault' && vault) {
      const targetKey = `${PLUGIN_ID}-${entry.id}`;
      const current = vault.get(targetKey);
      const currentDigest = current !== null && current !== undefined ? sha256Buffer(String(current)) : null;
      if (currentDigest !== null && entry.expectedDigest && currentDigest !== entry.expectedDigest) {
        const err = new Error(`EXTERNAL_EDIT_CONFLICT: Vault entry ${entry.id} changed externally before rollback`);
        err.code = 'EXTERNAL_EDIT_CONFLICT';
        throw err;
      }
      if (!entry.priorExisted && current !== null && current !== undefined) {
        vault.delete(targetKey);
      }
      entry.status = 'reverted';
      saveReceiptAtomic(receiptFile, receipt);
      continue;
    }

    const targetPath = resolveComponentTarget(entry.component, legacy, layout);
    if (!targetPath) {
      entry.status = 'reverted';
      saveReceiptAtomic(receiptFile, receipt);
      continue;
    }

    const liveDigest = hashFileOrNull(targetPath);
    if (liveDigest !== null && liveDigest !== entry.priorDigest && entry.expectedDigest && liveDigest !== entry.expectedDigest) {
      const err = new Error(`EXTERNAL_EDIT_CONFLICT: Target for "${entry.component}" modified externally`);
      err.code = 'EXTERNAL_EDIT_CONFLICT';
      throw err;
    }

    if (!entry.priorExisted) {
      if (fs.existsSync(targetPath)) fs.rmSync(targetPath, { recursive: true, force: true });
    } else if (entry.undoRef) {
      const undoFile = assertWithinRoot(bundle.dir, path.join(bundle.dir, entry.undoRef));
      if (!fs.existsSync(undoFile)) {
        const err = new Error(`UNDO_REF_MISSING: Cannot restore ${entry.component} without ${entry.undoRef}`);
        err.code = 'UNDO_REF_MISSING';
        throw err;
      }
      atomicWriteFileSync(targetPath, fs.readFileSync(undoFile), { mode: 0o600 });
    }
    entry.status = 'reverted';
    saveReceiptAtomic(receiptFile, receipt);
  }

  const stagingDir = path.join(layout.stateRoot, `.migration-${receipt.migrationId}`);
  if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true });

  receipt.phase = RECEIPT_PHASES.ABORTED_ROLLED_BACK;
  saveReceiptAtomic(receiptFile, receipt);
  return { ok: true, phase: receipt.phase, migrationId: receipt.migrationId, undone: journal.length };
}

function runCleanupPhase(receiptFile, receipt, legacy, layout, vault, storage, onHook) {
  const remaining = [];
  const blocked = [...(receipt.cleanupBlocked || [])];

  for (const item of receipt.cleanupPending || []) {
    if (onHook) onHook('before_cleanup_item', { item, receipt });

    let srcPath = null;
    let currentHash = null;
    if (item.kind === 'plugin-data') srcPath = legacy.pluginDataDir;
    else if (item.kind === 'plugin-sidecar') srcPath = legacy.sidecarDataDir;
    else if (item.kind === 'plugin-install') srcPath = legacy.pluginInstallDir;
    else if (item.kind === 'gateway-env') srcPath = legacy.gatewayEnvFile;
    else if (item.kind === 'gateway-db') srcPath = legacy.gatewayDbPath;
    else if (item.kind === 'staging') srcPath = path.join(layout.stateRoot, `.migration-${receipt.migrationId}`);

    if (item.kind === 'vault') {
      if (!vault) {
        remaining.push(item);
        continue;
      }
      const oldCandidates = (typeof vault.listLegacy === 'function' ? vault.listLegacy() : [])
        .filter((k) => makeVaultRefId(k) === item.refId);
      const oldKey = oldCandidates[0] || null;
      const oldVal = oldKey ? vault.get(oldKey) : null;
      const oldHash = oldVal !== null && oldVal !== undefined ? sha256Buffer(String(oldVal)) : null;
      const newVal = vault.get(`${PLUGIN_ID}-${item.refId}`);
      const newHash = newVal !== null && newVal !== undefined ? sha256Buffer(String(newVal)) : null;
      if (oldHash !== null && oldHash !== item.expectedHash) {
        blocked.push({ id: item.id, kind: item.kind, reason: 'SOURCE_CHANGED_AFTER_SNAPSHOT' });
        continue;
      }
      if (newHash !== item.expectedHash) {
        blocked.push({ id: item.id, kind: item.kind, reason: 'DESTINATION_VERIFY_FAILED' });
        continue;
      }
      if (oldKey && oldHash !== null) vault.delete(oldKey);
      if (onHook) onHook('after_cleanup_item', { item, receipt });
      continue;
    }

    if (item.kind === 'storage') {
      if (!storage?.available) {
        remaining.push(item);
        continue;
      }
      if (typeof storage.deleteLegacy === 'function') storage.deleteLegacy();
      if (onHook) onHook('after_cleanup_item', { item, receipt });
      continue;
    }

    if (!srcPath || !fs.existsSync(srcPath)) continue;

    if (item.kind === 'gateway-db') {
      currentHash = fingerprintSqliteGroup(srcPath).groupHash;
    } else if (item.kind === 'staging') {
      currentHash = item.expectedHash;
    } else {
      currentHash = hashFileOrNull(srcPath);
    }

    if (item.expectedHash && currentHash !== item.expectedHash) {
      blocked.push({ id: item.id, kind: item.kind, reason: 'SOURCE_CHANGED_AFTER_SNAPSHOT' });
      continue;
    }

    if (item.kind === 'gateway-db') {
      removeSqliteGroupFiles(srcPath);
    } else {
      fs.rmSync(srcPath, { recursive: true, force: true });
    }
    if (onHook) onHook('after_cleanup_item', { item, receipt });
  }

  receipt.cleanupPending = remaining;
  receipt.cleanupBlocked = blocked;
  if (remaining.length === 0 && blocked.length === 0) {
    receipt.phase = RECEIPT_PHASES.COMPLETED;
  }
  saveReceiptAtomic(receiptFile, receipt);

  return {
    ok: blocked.length === 0,
    phase: receipt.phase,
    migrationId: receipt.migrationId,
    cleanupPending: receipt.cleanupPending,
    cleanupBlocked: receipt.cleanupBlocked,
    rollbackSnapshotId: receipt.rollbackSnapshotId,
  };
}

export function reconcileOrResumeMigration(options = {}) {
  const layout = resolveStateLayout({
    home: options.home,
    platform: options.platform,
    env: options.env,
    override: options.stateDirOverride || '',
  });
  const legacy = resolveLegacyPaths({
    home: options.home,
    platform: options.platform,
    env: options.env,
    patcherStateOverride: options.patcherStateOverride || '',
    gatewayDataOverride: options.gatewayDataOverride || '',
  });

  const receipt = loadReceipt(layout.migrationReceiptFile);
  if (!receipt) return { ok: true, phase: null, nothingToResume: true };
  if (receipt.phase === RECEIPT_PHASES.COMPLETED) {
    return { ok: true, phase: receipt.phase, migrationId: receipt.migrationId, idempotent: true };
  }
  if (receipt.phase === RECEIPT_PHASES.PREPARED) {
    return undoPreparedMigration(
      layout.migrationReceiptFile,
      receipt,
      legacy,
      layout,
      options.vault || null,
    );
  }
  if (receipt.phase === RECEIPT_PHASES.COMMITTED) {
    return runCleanupPhase(
      layout.migrationReceiptFile,
      receipt,
      legacy,
      layout,
      options.vault || null,
      options.storage || null,
      options.onHook || null,
    );
  }
  return { ok: true, phase: receipt.phase, migrationId: receipt.migrationId };
}

export async function executeMigration(options = {}) {
  if (options.dryRun) {
    return { dryRun: true, ...planMigration(options) };
  }

  const layout = resolveStateLayout({
    home: options.home,
    platform: options.platform,
    env: options.env,
    override: options.stateDirOverride || '',
  });
  const legacy = resolveLegacyPaths({
    home: options.home,
    platform: options.platform,
    env: options.env,
    patcherStateOverride: options.patcherStateOverride || '',
    gatewayDataOverride: options.gatewayDataOverride || '',
  });

  // Pre-lock disk-space preflight so low-disk refusal leaves zero directories in stateRoot.
  if (!fs.existsSync(layout.migrationReceiptFile)) {
    const preflightPlan = planMigration(options);
    if (!preflightPlan.diskCheck.ok) {
      const err = new Error(preflightPlan.diskCheck.error || 'INSUFFICIENT_DISK_SPACE');
      err.code = 'INSUFFICIENT_DISK_SPACE';
      err.details = preflightPlan.diskCheck;
      throw err;
    }
  }

  return withLock(layout.lockPath('migration'), async () => {
    const quiescence = options.runtimeCheck ? options.runtimeCheck() : { quiescent: true, active: [] };
    if (!quiescence.quiescent) {
      const err = new Error(`RUNTIME_NOT_QUIESCENT: Stop active runtimes first (${(quiescence.active || []).join(', ')})`);
      err.code = 'RUNTIME_NOT_QUIESCENT';
      throw err;
    }

    const existingReceipt = loadReceipt(layout.migrationReceiptFile);
    if (existingReceipt) {
      if (
        existingReceipt.phase === RECEIPT_PHASES.PREPARED ||
        existingReceipt.phase === RECEIPT_PHASES.COMMITTED
      ) {
        return reconcileOrResumeMigration(options);
      }
      if (existingReceipt.phase === RECEIPT_PHASES.COMPLETED) {
        return { ok: true, phase: existingReceipt.phase, migrationId: existingReceipt.migrationId, idempotent: true };
      }
    }

    const plan = planMigration(options);
    if (!plan.diskCheck.ok) {
      const err = new Error(plan.diskCheck.error || 'INSUFFICIENT_DISK_SPACE');
      err.code = 'INSUFFICIENT_DISK_SPACE';
      err.details = plan.diskCheck;
      throw err;
    }
    if (plan.conflicts.length > 0) {
      const err = new Error(`MIGRATION_CONFLICT: ${JSON.stringify(plan.conflicts)}`);
      err.code = 'MIGRATION_CONFLICT';
      err.conflicts = plan.conflicts;
      throw err;
    }
    if (plan.nothingToMigrate) {
      return { ok: true, nothingToMigrate: true, phase: null };
    }

    const migrationId = options.migrationId || `mig-${Date.now()}-${randomUUID().slice(0, 8)}`;
    const stagingDir = path.join(layout.stateRoot, `.migration-${migrationId}`);
    const onHook = options.onHook || null;
    const vault = options.vault || null;
    const storage = options.storage || null;

    fs.mkdirSync(stagingDir, { recursive: true });
    let stagedSqlite = null;
    let secretQueue = [];

    try {
      // Phase 1: Stage & verify everything privately (zero live writes yet).
      if (fs.existsSync(legacy.gatewayDbPath)) {
        stagedSqlite = snapshotSqliteReadOnly(
          legacy.gatewayDbPath,
          path.join(stagingDir, 'gateway.db'),
        );
      }

      const mergedConfig = createDefaultConfig();
      if (fs.existsSync(legacy.pluginDataDir)) {
        for (const name of LEGACY_PLUGIN_CONFIG_FILES) {
          const filePath = path.join(legacy.pluginDataDir, name);
          if (!fs.existsSync(filePath)) continue;
          const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
          const clean = stripSecretsDeep(parsed, secretQueue, `plugin.${name}`);
          if (name === 'settings.json') mergedConfig.plugin = { ...mergedConfig.plugin, ...clean };
          else if (name === 'kit-config.json') mergedConfig.routing = { ...mergedConfig.routing, ...clean };
          else if (name === 'ai-providers.json') mergedConfig.routing = { ...mergedConfig.routing, providers: clean };
          else if (name === 'kit-custom-models.json') mergedConfig.models = { ...mergedConfig.models, custom: clean };
          else if (name === 'pricing.json') mergedConfig.routing = { ...mergedConfig.routing, pricing: clean };
        }
      }
      if (fs.existsSync(legacy.gatewayRoot)) {
        for (const name of LEGACY_GATEWAY_CONFIG_FILES) {
          const filePath = path.join(legacy.gatewayRoot, name);
          if (!fs.existsSync(filePath)) continue;
          const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
          mergedConfig.gateway[name.replace(/\.json$/, '')] = stripSecretsDeep(parsed, secretQueue, `gateway.${name}`);
        }
      }
      if (fs.existsSync(legacy.gatewayEnvFile)) {
        const envEntries = parseDotEnv(fs.readFileSync(legacy.gatewayEnvFile, 'utf8'));
        for (const entry of envEntries) {
          secretQueue.push({ refId: makeVaultRefId(`env:${entry.key}`), value: entry.value, legacyKey: entry.key });
        }
      }

      // Build vault copy queue from adapter if available.
      const vaultEntries = [];
      if (vault && typeof vault.listLegacy === 'function') {
        for (const legacyKey of vault.listLegacy()) {
          if (!legacyKey.startsWith(LEGACY_VAULT_NAMES.accountPrefix) &&
              !legacyKey.startsWith(LEGACY_VAULT_NAMES.sshAccountPrefix) &&
              !legacyKey.startsWith(LEGACY_VAULT_NAMES.secretPrefix)) {
            continue;
          }
          const value = vault.get(legacyKey);
          if (value === null || value === undefined) continue;
          vaultEntries.push({
            refId: makeVaultRefId(legacyKey),
            legacyKey,
            value: String(value),
          });
        }
      }
      for (const s of secretQueue) {
        vaultEntries.push({
          refId: makeVaultRefId(s.refId),
          legacyKey: null,
          value: String(s.value),
        });
      }

      const stagedConfigFile = path.join(stagingDir, 'config.json');
      saveConfig(stagedConfigFile, mergedConfig);
      const stagedConfigHash = sha256File(stagedConfigFile);

      // Save pre-cutover rollback bundle BEFORE persisting prepared receipt.
      buildRollbackBundle(legacy, layout, migrationId, stagingDir, stagedSqlite, vault, storage);

      const receipt = createReceipt({
        migrationId,
        sourceKinds: plan.sourceKinds,
        rollbackSnapshotId: migrationId,
        hostState: plan.appStateHint,
        sourceInventory: plan.inventory,
        dbCutoverBaseline: stagedSqlite ? stagedSqlite.baseline : null,
      });

      if (onHook) onHook('before_prepared', { receipt });
      saveReceiptAtomic(layout.migrationReceiptFile, receipt);
      if (onHook) onHook('after_prepared', { receipt });

      const cleanupPending = [];

      // Journaled live step helper.
      const runStep = (id, component, op, targetPath, undoRef, expectedDigest, action) => {
        const priorExisted = Boolean(targetPath && fs.existsSync(targetPath));
        const priorDigest = priorExisted ? hashFileOrNull(targetPath) : null;
        if (onHook) onHook('before_intent', { id, component, receipt });
        beginJournalIntent(layout.migrationReceiptFile, receipt, {
          id,
          component,
          op,
          priorExisted,
          priorDigest,
          undoRef,
          expectedDigest,
        });
        if (onHook) onHook('after_intent', { id, component, receipt });
        const actualDigest = action();
        if (onHook) onHook('after_write', { id, component, receipt });
        completeJournalIntent(layout.migrationReceiptFile, receipt, id, {
          status: 'done',
          actualDigest: actualDigest || expectedDigest,
        });
        if (onHook) onHook('after_readback', { id, component, receipt });
      };

      // Promote config.json.
      runStep('promote-config', 'config', 'write', layout.configFile, null, stagedConfigHash, () => {
        saveConfig(layout.configFile, mergedConfig);
        return sha256File(layout.configFile);
      });

      // Promote plugin data & sidecar data (copy-verified, sources remain intact).
      if (fs.existsSync(legacy.pluginDataDir)) {
        const expected = plan.inventory.pluginData.treeHash;
        runStep('promote-plugin-data', 'plugin-data', 'copy-dir', layout.pluginStateDir, null, expected, () => {
          const m = copyTreeVerified(legacy.pluginDataDir, layout.pluginStateDir);
          return m.treeHash;
        });
        cleanupPending.push({ id: 'cleanup-plugin-data', kind: 'plugin-data', expectedHash: expected });
      }
      if (fs.existsSync(legacy.sidecarDataDir)) {
        const expected = plan.inventory.sidecarData.treeHash;
        runStep('promote-sidecar-data', 'plugin-sidecar', 'copy-dir', layout.pluginSidecarStateDir, null, expected, () => {
          const m = copyTreeVerified(legacy.sidecarDataDir, layout.pluginSidecarStateDir);
          return m.treeHash;
        });
        cleanupPending.push({ id: 'cleanup-sidecar-data', kind: 'plugin-sidecar', expectedHash: expected });
      }

      // Relocate patch deployments (valid + recovered quarantined).
      if (plan.inventory.patchDeployments) {
        for (const dep of plan.inventory.patchDeployments.valid) {
          const depSrc = path.join(legacy.patchDeploymentsDir, dep.id);
          const depTarget = layout.patchDeploymentPaths(dep.id).stateDir;
          runStep(`promote-patch-${dep.id}`, 'patch-deployment', 'copy-dir', depTarget, null, dep.treeHash, () => {
            const m = copyTreeVerified(depSrc, depTarget);
            return m.treeHash;
          });
        }
        for (const rec of plan.inventory.patchDeployments.recovered) {
          const recSrc = path.join(legacy.patchDeploymentsDir, rec.id);
          const recTarget = path.join(layout.patchRecoveredDir, rec.id);
          runStep(`quarantine-patch-${rec.id}`, 'patch-recovered', 'copy-dir', recTarget, null, rec.treeHash, () => {
            const m = copyTreeVerified(recSrc, recTarget);
            return m.treeHash;
          });
        }
      }

      // Promote WAL-safe SQLite snapshot.
      if (stagedSqlite) {
        runStep('promote-gateway-db', 'gateway-db', 'promote-file', layout.gatewayDbPath, null, stagedSqlite.sha256, () => {
          fs.mkdirSync(layout.gatewayDbDir, { recursive: true });
          renameWithRetry(stagedSqlite.snapshotPath, layout.gatewayDbPath);
          fsyncDirSafe(layout.gatewayDbDir);
          return sha256File(layout.gatewayDbPath);
        });
        cleanupPending.push({
          id: 'cleanup-gateway-db',
          kind: 'gateway-db',
          expectedHash: plan.inventory.gatewayDb.groupHash,
        });
      }
      if (fs.existsSync(legacy.gatewayEnvFile)) {
        cleanupPending.push({
          id: 'cleanup-gateway-env',
          kind: 'gateway-env',
          expectedHash: plan.inventory.gatewayEnv.sha256,
        });
      }

      // Copy secrets to new vault targets & verify readback (old vault targets stay untouched!).
      if (vault && vaultEntries.length > 0) {
        for (const item of vaultEntries) {
          const newTarget = `${PLUGIN_ID}-${item.refId}`;
          const expectedDigest = sha256Buffer(item.value);
          const prior = vault.get(newTarget);
          const priorExisted = prior !== null && prior !== undefined;
          const priorDigest = priorExisted ? sha256Buffer(String(prior)) : null;

          if (onHook) onHook('before_intent', { id: item.refId, component: 'vault', receipt });
          beginJournalIntent(layout.migrationReceiptFile, receipt, {
            id: item.refId,
            component: 'vault',
            op: 'copy-secret',
            priorExisted,
            priorDigest,
            undoRef: null,
            expectedDigest,
          });
          if (onHook) onHook('after_intent', { id: item.refId, component: 'vault', receipt });

          vault.put(newTarget, item.value);
          const readback = vault.get(newTarget);
          if (readback !== item.value) {
            throw new Error(`VAULT_READBACK_FAILED: Readback verification failed for ${item.refId}`);
          }
          if (onHook) onHook('after_write', { id: item.refId, component: 'vault', receipt });

          completeJournalIntent(layout.migrationReceiptFile, receipt, item.refId, {
            status: 'done',
            actualDigest: sha256Buffer(String(readback)),
          });
          if (onHook) onHook('after_readback', { id: item.refId, component: 'vault', receipt });

          if (item.legacyKey) {
            cleanupPending.push({
              id: `cleanup-vault-${item.refId}`,
              kind: 'vault',
              refId: item.refId,
              expectedHash: expectedDigest,
            });
          }
        }
      }

      // Browser-local storage: defer ENTIRE operation if UI context unavailable.
      if (storage && storage.available) {
        const legacyData = storage.readLegacy();
        const expectedDigest = sha256Buffer(JSON.stringify(legacyData));
        runStep('copy-storage', 'storage', 'copy-keys', null, 'storage-snapshot.json', expectedDigest, () => {
          storage.writeCanonical(legacyData);
          const check = storage.readCanonical();
          const digest = sha256Buffer(JSON.stringify(check));
          if (digest !== expectedDigest) throw new Error('STORAGE_READBACK_FAILED');
          return digest;
        });
        cleanupPending.push({ id: 'cleanup-storage-keys', kind: 'storage', deferred: false });
      } else {
        beginJournalIntent(layout.migrationReceiptFile, receipt, {
          id: 'copy-storage',
          component: 'storage',
          op: 'copy-keys',
          priorExisted: false,
          note: 'UI storage unavailable; deferred to bootstrap',
        });
        completeJournalIntent(layout.migrationReceiptFile, receipt, 'copy-storage', {
          status: 'deferred',
        });
      }

      // Stage new plugin package directory (old plugin dir stays untouched!).
      if (fs.existsSync(legacy.pluginInstallDir)) {
        const expected = plan.inventory.pluginInstall.treeHash;
        runStep('stage-plugin-install', 'plugin-install', 'copy-dir', layout.host.pluginInstallDir, null, expected, () => {
          const m = copyTreeVerified(legacy.pluginInstallDir, layout.host.pluginInstallDir);
          return m.treeHash;
        });
        const stagedManifestPath = path.join(layout.host.pluginInstallDir, 'plugin.json');
        if (fs.existsSync(stagedManifestPath)) {
          try {
            const rawManifest = JSON.parse(fs.readFileSync(stagedManifestPath, 'utf8'));
            if (rawManifest && typeof rawManifest === 'object' && rawManifest.name === LEGACY_IDS.pluginId) {
              const nextManifestText = `${JSON.stringify({ ...rawManifest, name: PLUGIN_ID }, null, 2)}\n`;
              const expectedManifestDigest = sha256Buffer(nextManifestText);
              runStep('normalize-plugin-manifest', 'plugin-manifest', 'write', stagedManifestPath, 'plugin-install/plugin.json', expectedManifestDigest, () => {
                atomicWriteFileSync(stagedManifestPath, nextManifestText, { mode: 0o644 });
                return sha256File(stagedManifestPath);
              });
            }
          } catch {
            // Preserve unparseable manifest bytes as copied; plugin installer validates separately.
          }
        }
        cleanupPending.push({ id: 'cleanup-plugin-install', kind: 'plugin-install', expectedHash: expected });
      }

      // Verify all non-deferred journal entries completed before switching host registration.
      const incomplete = receipt.journal.filter((j) => j.status !== 'done' && j.status !== 'deferred');
      if (incomplete.length > 0) {
        const err = new Error(`JOURNAL_INCOMPLETE: ${incomplete.map((j) => j.id).join(', ')}`);
        err.code = 'JOURNAL_INCOMPLETE';
        throw err;
      }

      // Phase 2: Switch host registration atomically & commit.
      if (fs.existsSync(legacy.hostConfigFile) && plan.inventory.hostConfig?.hasPluginEntry) {
        const rawHost = JSON.parse(fs.readFileSync(legacy.hostConfigFile, 'utf8'));
        const nextHost = structuredClone(rawHost);
        nextHost.plugins = nextHost.plugins && typeof nextHost.plugins === 'object' ? nextHost.plugins : {};
        const oldEntry = nextHost.plugins[LEGACY_IDS.pluginId];
        nextHost.plugins[PLUGIN_ID] = { ...(oldEntry || {}), enabled: true };
        delete nextHost.plugins[LEGACY_IDS.pluginId];
        const nextHostText = `${JSON.stringify(nextHost, null, 2)}\n`;
        const expectedDigest = sha256Buffer(nextHostText);

        runStep('switch-host-registration', 'host-registration', 'write', legacy.hostConfigFile, 'host-config.json', expectedDigest, () => {
          atomicWriteFileSync(legacy.hostConfigFile, nextHostText, { mode: 0o600 });
          return sha256File(legacy.hostConfigFile);
        });
      }

      // Post-switch invariant checks before commit.
      loadConfig(layout.configFile, { allowMissing: false });
      if (stagedSqlite) {
        const postBaseline = computeLogicalDatabaseBaseline(layout.gatewayDbPath);
        if (postBaseline.databaseDigest !== stagedSqlite.baseline.databaseDigest) {
          throw new Error('POST_SWITCH_DB_VERIFY_FAILED');
        }
      }

      cleanupPending.push({ id: 'cleanup-staging', kind: 'staging', expectedHash: migrationId });

      if (onHook) onHook('before_committed', { receipt });
      receipt.phase = RECEIPT_PHASES.COMMITTED;
      receipt.commitTimestamp = new Date().toISOString();
      receipt.cleanupPending = cleanupPending;
      saveReceiptAtomic(layout.migrationReceiptFile, receipt);
      if (onHook) onHook('after_committed', { receipt });

      // Phase 3: Idempotent post-commit cleanup with source fingerprint recheck.
      return runCleanupPhase(layout.migrationReceiptFile, receipt, legacy, layout, vault, storage, onHook);
    } catch (error) {
      // Never delete sources on pre-commit failure; leave prepared receipt for safe restart undo.
      throw error;
    }
  }, { purpose: 'agy-kit-migration' });
}

export function finalizeMigration({
  home,
  platform = process.platform,
  env = process.env,
  stateDirOverride = '',
  migrationId = '',
} = {}) {
  const layout = resolveStateLayout({ home, platform, env, override: stateDirOverride });
  const receipt = loadReceipt(layout.migrationReceiptFile);
  if (!receipt) {
    const err = new Error('MIGRATION_RECEIPT_MISSING: No migration receipt to finalize');
    err.code = 'MIGRATION_RECEIPT_MISSING';
    throw err;
  }
  if (receipt.phase !== RECEIPT_PHASES.COMPLETED && receipt.phase !== RECEIPT_PHASES.ROLLED_BACK) {
    const err = new Error(`FINALIZE_REFUSED: Cannot finalize migration in phase "${receipt.phase}"`);
    err.code = 'FINALIZE_REFUSED';
    throw err;
  }
  const targetId = migrationId || receipt.rollbackSnapshotId;
  const bundle = layout.rollbackBundlePaths(targetId);
  if (fs.existsSync(bundle.dir)) {
    fs.rmSync(bundle.dir, { recursive: true, force: true });
  }
  receipt.finalizedAt = new Date().toISOString();
  saveReceiptAtomic(layout.migrationReceiptFile, receipt);
  return { ok: true, finalized: true, migrationId: targetId, removedBundle: bundle.dir };
}
