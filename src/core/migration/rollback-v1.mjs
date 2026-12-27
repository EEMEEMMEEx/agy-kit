import fs from 'node:fs';
import path from 'node:path';
import {
  assertWithinRoot,
  atomicWriteFileSync,
  checkDiskSpace,
  fsyncDirSafe,
  sha256Buffer,
  sha256File,
  walkTreeManifest,
} from '../atomic-fs.mjs';
import { withLock } from '../locks.mjs';
import { PLUGIN_ID, resolveStateLayout } from '../state-layout.mjs';
import {
  LEGACY_GATEWAY_CONFIG_FILES,
  LEGACY_PLUGIN_CONFIG_FILES,
  resolveLegacyPaths,
} from './legacy-vocabulary.mjs';
import {
  RECEIPT_PHASES,
  beginJournalIntent,
  completeJournalIntent,
  loadReceipt,
  saveReceiptAtomic,
} from './receipts.mjs';
import {
  computeLogicalDatabaseBaseline,
  diffLogicalDatabases,
  removeSqliteGroupFiles,
  snapshotSqliteReadOnly,
} from './sqlite-snapshot.mjs';

function hashFileOrNull(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  if (fs.lstatSync(filePath).isDirectory()) return walkTreeManifest(filePath, { refuseSymlinks: true }).treeHash;
  return sha256File(filePath);
}

function verifyRollbackBundle(bundleDir) {
  const manifestPath = path.join(bundleDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    const err = new Error(`ROLLBACK_BUNDLE_MISSING: No rollback bundle at ${bundleDir}`);
    err.code = 'ROLLBACK_BUNDLE_MISSING';
    throw err;
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (manifest?.schema !== 1 || !Array.isArray(manifest.entries)) {
    const err = new Error('ROLLBACK_BUNDLE_CORRUPT: Invalid rollback bundle manifest');
    err.code = 'ROLLBACK_BUNDLE_CORRUPT';
    throw err;
  }
  for (const entry of manifest.entries) {
    const full = assertWithinRoot(bundleDir, path.join(bundleDir, entry.path));
    if (!fs.existsSync(full) || sha256File(full) !== entry.sha256) {
      const err = new Error(`ROLLBACK_BUNDLE_CORRUPT: Integrity check failed for ${entry.path}`);
      err.code = 'ROLLBACK_BUNDLE_CORRUPT';
      throw err;
    }
  }
  return manifest;
}

function copyTreeVerified(srcDir, dstDir) {
  const manifest = walkTreeManifest(srcDir, { refuseSymlinks: true });
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of manifest.entries) {
    const src = assertWithinRoot(manifest.root, path.join(manifest.root, entry.path));
    const dst = assertWithinRoot(dstDir, path.join(dstDir, entry.path));
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    if (sha256File(dst) !== entry.sha256) {
      const err = new Error(`ROLLBACK_COPY_MISMATCH: Hash mismatch restoring ${entry.path}`);
      err.code = 'ROLLBACK_COPY_MISMATCH';
      throw err;
    }
  }
  return manifest;
}

function resolveRollbackTarget(component, legacy, layout) {
  switch (component) {
    case 'restore-host-config': return legacy.hostConfigFile;
    case 'restore-gateway-db': return legacy.gatewayDbPath;
    case 'restore-plugin-install': return legacy.pluginInstallDir;
    default:
      if (component.startsWith('restore-plugin-cfg:')) {
        return path.join(legacy.pluginDataDir, component.slice('restore-plugin-cfg:'.length));
      }
      if (component.startsWith('restore-gateway-cfg:')) {
        return path.join(legacy.gatewayRoot, component.slice('restore-gateway-cfg:'.length));
      }
      return null;
  }
}

function undoPreparedRollback(receiptFile, receipt, legacy, layout, v2ArchiveDir, vault) {
  const journal = [...(receipt.rollbackJournal || [])].reverse();
  for (const entry of journal) {
    if (entry.status === 'reverted' || entry.status === 'deferred') continue;
    if (entry.component === 'restore-vault' && vault) {
      if (!entry.priorExisted) {
        const bundle = layout.rollbackBundlePaths(receipt.rollbackSnapshotId || receipt.migrationId);
        const vaultSnapPath = path.join(bundle.dir, 'vault-snapshot.json');
        const snapEntries = fs.existsSync(vaultSnapPath) ? JSON.parse(fs.readFileSync(vaultSnapPath, 'utf8')) : [];
        const match = (Array.isArray(snapEntries) ? snapEntries : []).find(
          (item) => `vault-${sha256Buffer(item.legacyKey).slice(0, 12)}` === entry.id,
        );
        if (match) {
          const current = vault.get(match.legacyKey);
          const curHash = current !== null && current !== undefined ? sha256Buffer(String(current)) : null;
          if (curHash !== null && entry.expectedDigest && curHash !== entry.expectedDigest) {
            const err = new Error('EXTERNAL_EDIT_CONFLICT: Legacy vault entry changed externally during rollback undo');
            err.code = 'EXTERNAL_EDIT_CONFLICT';
            throw err;
          }
          if (curHash !== null) vault.delete(match.legacyKey);
        }
      }
      entry.status = 'reverted';
      saveReceiptAtomic(receiptFile, receipt);
      continue;
    }

    const targetPath = resolveRollbackTarget(entry.component, legacy, layout);
    if (!targetPath) {
      entry.status = 'reverted';
      saveReceiptAtomic(receiptFile, receipt);
      continue;
    }

    const liveDigest = hashFileOrNull(targetPath);
    if (liveDigest !== null && liveDigest !== entry.priorDigest && entry.expectedDigest && liveDigest !== entry.expectedDigest) {
      const err = new Error(`EXTERNAL_EDIT_CONFLICT: Rollback target "${entry.component}" modified externally`);
      err.code = 'EXTERNAL_EDIT_CONFLICT';
      throw err;
    }
    if (!entry.priorExisted) {
      if (fs.existsSync(targetPath)) fs.rmSync(targetPath, { recursive: true, force: true });
    } else if (entry.undoRef) {
      const undoFile = assertWithinRoot(v2ArchiveDir, path.join(v2ArchiveDir, entry.undoRef));
      if (!fs.existsSync(undoFile)) {
        const err = new Error(`UNDO_REF_MISSING: Missing v2 undo file ${entry.undoRef}`);
        err.code = 'UNDO_REF_MISSING';
        throw err;
      }
      atomicWriteFileSync(targetPath, fs.readFileSync(undoFile), { mode: 0o600 });
    }
    entry.status = 'reverted';
    saveReceiptAtomic(receiptFile, receipt);
  }
  receipt.phase = RECEIPT_PHASES.COMPLETED;
  saveReceiptAtomic(receiptFile, receipt);
  return { ok: true, phase: receipt.phase, migrationId: receipt.migrationId, rolledBackToV2: true };
}

function runRollbackCleanup(receiptFile, receipt, layout, vault, storage, onHook) {
  const remaining = [];
  const blocked = [...(receipt.rollbackCleanupBlocked || [])];

  for (const item of receipt.rollbackCleanupPending || []) {
    if (onHook) onHook('before_rollback_cleanup_item', { item, receipt });
    if (item.kind === 'v2-plugin-install') {
      const target = layout.host.pluginInstallDir;
      if (fs.existsSync(target)) {
        const liveHash = hashFileOrNull(target);
        if (item.expectedHash && liveHash !== item.expectedHash) {
          blocked.push({ id: item.id, kind: item.kind, reason: 'TARGET_CHANGED_BEFORE_CLEANUP' });
          continue;
        }
        fs.rmSync(target, { recursive: true, force: true });
      }
    } else if (item.kind === 'v2-vault') {
      if (!vault) {
        remaining.push(item);
        continue;
      }
      const key = `${PLUGIN_ID}-${item.refId}`;
      const val = vault.get(key);
      if (val !== null && val !== undefined) {
        if (item.expectedHash && sha256Buffer(String(val)) !== item.expectedHash) {
          blocked.push({ id: item.id, kind: item.kind, reason: 'TARGET_CHANGED_BEFORE_CLEANUP' });
          continue;
        }
        vault.delete(key);
      }
    } else if (item.kind === 'v2-storage') {
      if (!storage?.available) {
        remaining.push(item);
        continue;
      }
      if (typeof storage.deleteCanonical === 'function') storage.deleteCanonical();
    }
    if (onHook) onHook('after_rollback_cleanup_item', { item, receipt });
  }

  receipt.rollbackCleanupPending = remaining;
  receipt.rollbackCleanupBlocked = blocked;
  if (remaining.length === 0 && blocked.length === 0) {
    receipt.phase = RECEIPT_PHASES.ROLLED_BACK;
  }
  saveReceiptAtomic(receiptFile, receipt);

  return {
    ok: blocked.length === 0,
    phase: receipt.phase,
    migrationId: receipt.migrationId,
    rollbackCleanupPending: receipt.rollbackCleanupPending,
    rollbackCleanupBlocked: receipt.rollbackCleanupBlocked,
  };
}

export async function rollbackToV1(options = {}) {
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

  return withLock(layout.lockPath('migration'), async () => {
    const quiescence = options.runtimeCheck ? options.runtimeCheck() : { quiescent: true, active: [] };
    if (!quiescence.quiescent) {
      const err = new Error(`RUNTIME_NOT_QUIESCENT: Stop active runtimes first (${(quiescence.active || []).join(', ')})`);
      err.code = 'RUNTIME_NOT_QUIESCENT';
      throw err;
    }

    const receipt = loadReceipt(layout.migrationReceiptFile);
    if (!receipt) {
      const err = new Error('MIGRATION_RECEIPT_MISSING: No migration receipt found');
      err.code = 'MIGRATION_RECEIPT_MISSING';
      throw err;
    }

    const migrationId = options.migrationId || receipt.rollbackSnapshotId || receipt.migrationId;
    const v2ArchiveDir = path.join(layout.configBackupsDir, `v2-pre-rollback-${migrationId}`);

    if (receipt.phase === RECEIPT_PHASES.ROLLBACK_PREPARED) {
      return undoPreparedRollback(
        layout.migrationReceiptFile,
        receipt,
        legacy,
        layout,
        v2ArchiveDir,
        options.vault || null,
      );
    }
    if (receipt.phase === RECEIPT_PHASES.ROLLBACK_COMMITTED) {
      return runRollbackCleanup(
        layout.migrationReceiptFile,
        receipt,
        layout,
        options.vault || null,
        options.storage || null,
        options.onHook || null,
      );
    }
    if (receipt.phase === RECEIPT_PHASES.ROLLED_BACK) {
      return { ok: true, phase: receipt.phase, migrationId, idempotent: true };
    }

    // Refuse blind downgrade over v2-patched app bytes without verified original backup.
    if (options.appPatchState?.status === 'new-patched' && !options.appPatchState.hasVerifiedOriginalBackup) {
      const err = new Error('ROLLBACK_PATCH_UNVERIFIED: Refusing v1 downgrade over v2-patched app without verified original backup');
      err.code = 'ROLLBACK_PATCH_UNVERIFIED';
      throw err;
    }

    if (receipt.finalizedAt) {
      const err = new Error('ROLLBACK_BUNDLE_MISSING: Migration was finalized and rollback bundle was removed');
      err.code = 'ROLLBACK_BUNDLE_MISSING';
      throw err;
    }

    const bundle = layout.rollbackBundlePaths(migrationId);
    const manifest = verifyRollbackBundle(bundle.dir);
    const estimatedBytes = manifest.entries.reduce((sum, e) => sum + e.size, 0) * 2;
    checkDiskSpace([{ path: layout.stateRoot, bytes: estimatedBytes }], {
      ...(options.diskStatfs ? { statfs: options.diskStatfs } : {}),
    });

    // Archive current v2 DB (read-only WAL-safe) & compare logical digest against cutover baseline.
    let dbDiff = null;
    let v2DbArchivePath = null;
    if (fs.existsSync(layout.gatewayDbPath)) {
      fs.mkdirSync(v2ArchiveDir, { recursive: true });
      v2DbArchivePath = path.join(v2ArchiveDir, 'gateway.db');
      if (fs.existsSync(v2DbArchivePath)) {
        fs.rmSync(v2DbArchivePath, { force: true });
      }
      snapshotSqliteReadOnly(layout.gatewayDbPath, v2DbArchivePath);
      const currentV2Baseline = computeLogicalDatabaseBaseline(v2DbArchivePath);
      dbDiff = diffLogicalDatabases(receipt.dbCutoverBaseline, currentV2Baseline);
      if (!dbDiff.equal && !options.confirmDbSnapshotLoss) {
        const err = new Error(
          `DB_DRIFT_REQUIRES_CONFIRM: v2 database diverged (${dbDiff.reason}); archive preserved at ${v2DbArchivePath}`,
        );
        err.code = 'DB_DRIFT_REQUIRES_CONFIRM';
        err.diff = dbDiff;
        err.archivePath = v2DbArchivePath;
        throw err;
      }
    }

    if (options.dryRun) {
      return {
        ok: true,
        dryRun: true,
        migrationId,
        bundleDir: bundle.dir,
        dbDiff,
        v2DbArchivePath,
        entries: manifest.entries.length,
      };
    }

    const onHook = options.onHook || null;
    const vault = options.vault || null;
    const storage = options.storage || null;

    // Archive v2 config.json and current host config before any live restore.
    fs.mkdirSync(v2ArchiveDir, { recursive: true });
    if (fs.existsSync(layout.configFile)) {
      atomicWriteFileSync(path.join(v2ArchiveDir, 'config.json'), fs.readFileSync(layout.configFile), { mode: 0o600 });
    }
    if (fs.existsSync(legacy.hostConfigFile)) {
      atomicWriteFileSync(path.join(v2ArchiveDir, 'host-config.json'), fs.readFileSync(legacy.hostConfigFile), { mode: 0o600 });
    }

    if (onHook) onHook('before_rollback_prepared', { receipt });
    receipt.phase = RECEIPT_PHASES.ROLLBACK_PREPARED;
    receipt.rollbackJournal = [];
    saveReceiptAtomic(layout.migrationReceiptFile, receipt);
    if (onHook) onHook('after_rollback_prepared', { receipt });

    const runStep = (id, component, targetPath, undoRef, expectedDigest, fn) => {
      const priorExisted = Boolean(targetPath && fs.existsSync(targetPath));
      const priorDigest = priorExisted ? hashFileOrNull(targetPath) : null;
      if (onHook) onHook('before_rollback_intent', { id, component, receipt });
      beginJournalIntent(
        layout.migrationReceiptFile,
        receipt,
        { id, component, op: 'restore', priorExisted, priorDigest, undoRef, expectedDigest },
        'rollbackJournal',
      );
      if (onHook) onHook('after_rollback_intent', { id, component, receipt });
      const actualDigest = fn();
      if (onHook) onHook('after_rollback_write', { id, component, receipt });
      completeJournalIntent(layout.migrationReceiptFile, receipt, id, {
        status: 'done',
        actualDigest: actualDigest || expectedDigest,
        journalKey: 'rollbackJournal',
      });
      if (onHook) onHook('after_rollback_readback', { id, component, receipt });
    };

    // 1. Restore split v1 config files.
    for (const name of LEGACY_PLUGIN_CONFIG_FILES) {
      const src = path.join(bundle.dir, 'plugin-configs', name);
      if (!fs.existsSync(src)) continue;
      const dst = path.join(legacy.pluginDataDir, name);
      const expected = sha256File(src);
      runStep(`restore-plugin-cfg-${name}`, `restore-plugin-cfg:${name}`, dst, null, expected, () => {
        atomicWriteFileSync(dst, fs.readFileSync(src), { mode: 0o600 });
        return sha256File(dst);
      });
    }
    for (const name of LEGACY_GATEWAY_CONFIG_FILES) {
      const src = path.join(bundle.dir, 'gateway-configs', name);
      if (!fs.existsSync(src)) continue;
      const dst = path.join(legacy.gatewayRoot, name);
      const expected = sha256File(src);
      runStep(`restore-gateway-cfg-${name}`, `restore-gateway-cfg:${name}`, dst, null, expected, () => {
        atomicWriteFileSync(dst, fs.readFileSync(src), { mode: 0o600 });
        return sha256File(dst);
      });
    }

    // 2. Restore verified pre-cutover SQLite snapshot (clearing stale sidecars on target).
    if (fs.existsSync(bundle.dbSnapshotFile)) {
      const expected = sha256File(bundle.dbSnapshotFile);
      runStep('restore-gateway-db', 'restore-gateway-db', legacy.gatewayDbPath, null, expected, () => {
        fs.mkdirSync(path.dirname(legacy.gatewayDbPath), { recursive: true });
        removeSqliteGroupFiles(legacy.gatewayDbPath);
        atomicWriteFileSync(legacy.gatewayDbPath, fs.readFileSync(bundle.dbSnapshotFile), { mode: 0o600 });
        fsyncDirSafe(path.dirname(legacy.gatewayDbPath));
        computeLogicalDatabaseBaseline(legacy.gatewayDbPath);
        return sha256File(legacy.gatewayDbPath);
      });
    }

    // 3. Repopulate legacy vault targets from snapshot or v2 vault.
    const rollbackCleanupPending = [];
    const vaultSnapPath = path.join(bundle.dir, 'vault-snapshot.json');
    if (vault && fs.existsSync(vaultSnapPath)) {
      const snapEntries = JSON.parse(fs.readFileSync(vaultSnapPath, 'utf8'));
      for (const item of Array.isArray(snapEntries) ? snapEntries : []) {
        const expected = sha256Buffer(String(item.value));
        const id = `vault-${sha256Buffer(item.legacyKey).slice(0, 12)}`;
        const prior = vault.get(item.legacyKey);
        beginJournalIntent(
          layout.migrationReceiptFile,
          receipt,
          {
            id,
            component: 'restore-vault',
            op: 'restore-secret',
            priorExisted: prior !== null && prior !== undefined,
            priorDigest: prior !== null && prior !== undefined ? sha256Buffer(String(prior)) : null,
            undoRef: null,
            expectedDigest: expected,
          },
          'rollbackJournal',
        );
        vault.put(item.legacyKey, item.value);
        const back = vault.get(item.legacyKey);
        if (back !== item.value) throw new Error('ROLLBACK_VAULT_READBACK_FAILED');
        completeJournalIntent(layout.migrationReceiptFile, receipt, id, {
          status: 'done',
          actualDigest: sha256Buffer(String(back)),
          journalKey: 'rollbackJournal',
        });
        if (item.refId) {
          rollbackCleanupPending.push({ id: `cleanup-v2-vault-${item.refId}`, kind: 'v2-vault', refId: item.refId, expectedHash: expected });
        }
      }
    }

    // 4. Restore plugin install directory.
    const bundledPluginDir = path.join(bundle.dir, 'plugin-install');
    if (fs.existsSync(bundledPluginDir)) {
      const expected = walkTreeManifest(bundledPluginDir, { refuseSymlinks: true }).treeHash;
      runStep('restore-plugin-install', 'restore-plugin-install', legacy.pluginInstallDir, null, expected, () => {
        const m = copyTreeVerified(bundledPluginDir, legacy.pluginInstallDir);
        return m.treeHash;
      });
      if (fs.existsSync(layout.host.pluginInstallDir)) {
        rollbackCleanupPending.push({
          id: 'cleanup-v2-plugin-install',
          kind: 'v2-plugin-install',
          expectedHash: hashFileOrNull(layout.host.pluginInstallDir),
        });
      }
    }

    // 5. Restore localStorage if available, otherwise defer cleanly.
    const storageSnapPath = path.join(bundle.dir, 'storage-snapshot.json');
    if (fs.existsSync(storageSnapPath)) {
      if (storage?.available) {
        const snap = JSON.parse(fs.readFileSync(storageSnapPath, 'utf8'));
        const expected = sha256Buffer(JSON.stringify(snap));
        runStep('restore-storage', 'restore-storage', null, null, expected, () => {
          storage.writeLegacy(snap);
          return sha256Buffer(JSON.stringify(storage.readLegacy()));
        });
        rollbackCleanupPending.push({ id: 'cleanup-v2-storage', kind: 'v2-storage' });
      } else {
        beginJournalIntent(
          layout.migrationReceiptFile,
          receipt,
          { id: 'restore-storage', component: 'restore-storage', op: 'restore-keys', note: 'Deferred to UI bootstrap' },
          'rollbackJournal',
        );
        completeJournalIntent(layout.migrationReceiptFile, receipt, 'restore-storage', {
          status: 'deferred',
          journalKey: 'rollbackJournal',
        });
      }
    }

    // 6. Switch host registration back to legacy snapshot.
    const bundledHostCfg = path.join(bundle.dir, 'host-config.json');
    if (fs.existsSync(bundledHostCfg)) {
      const expected = sha256File(bundledHostCfg);
      runStep('restore-host-config', 'restore-host-config', legacy.hostConfigFile, 'host-config.json', expected, () => {
        atomicWriteFileSync(legacy.hostConfigFile, fs.readFileSync(bundledHostCfg), { mode: 0o600 });
        return sha256File(legacy.hostConfigFile);
      });
    }

    // Commit rollback BEFORE deleting v2 plugin install dir / vault / storage entries.
    if (onHook) onHook('before_rollback_committed', { receipt });
    receipt.phase = RECEIPT_PHASES.ROLLBACK_COMMITTED;
    receipt.rollbackCleanupPending = rollbackCleanupPending;
    saveReceiptAtomic(layout.migrationReceiptFile, receipt);
    if (onHook) onHook('after_rollback_committed', { receipt });

    return runRollbackCleanup(layout.migrationReceiptFile, receipt, layout, vault, storage, onHook);
  }, { purpose: 'agy-kit-rollback-v1' });
}
