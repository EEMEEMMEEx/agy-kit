import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  LEGACY_IDS,
  LEGACY_LITERAL_SCAN_RE,
  LEGACY_VAULT_NAMES,
  RECEIPT_PHASES,
  computeLogicalDatabaseBaseline,
  diffLogicalDatabases,
  executeMigration,
  finalizeMigration,
  fingerprintSqliteGroup,
  loadReceipt,
  planMigration,
  reconcileOrResumeMigration,
  rollbackToV1,
  snapshotSqliteReadOnly,
} from '../../src/core/migration/index.mjs';
import { createSnapshot, loadConfig, resolveStateLayout, sha256File, walkTreeManifest } from '../../src/core/index.mjs';

function makeFixture(prefix = 'agy-kit-mig-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const home = path.join(root, 'home');
  const stateDir = path.join(root, 'state');
  const patchStateDir = path.join(root, 'legacy-patch-state');
  fs.mkdirSync(home, { recursive: true });
  return { root, home, stateDir, patchStateDir, env: {} };
}

function writeFile(target, content) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, 'utf8');
}

function makeMemoryVault(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    listLegacy: () => Array.from(store.keys()),
    get: (k) => (store.has(k) ? store.get(k) : null),
    put: (k, v) => { store.set(k, v); },
    delete: (k) => { store.delete(k); },
    exportProtectedSnapshot: () =>
      Array.from(store.entries())
        .filter(([k]) => k.startsWith(LEGACY_VAULT_NAMES.accountPrefix) || k.startsWith(LEGACY_VAULT_NAMES.secretPrefix))
        .map(([legacyKey, value]) => ({ legacyKey, value })),
  };
}

function createWalDatabase(dbPath, rows = [[1, 'alpha'], [2, 'beta']]) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const conn = new DatabaseSync(dbPath);
  conn.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
  conn.exec('CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY, label TEXT);');
  const ins = conn.prepare('INSERT INTO items (id, label) VALUES (?, ?)');
  for (const [id, label] of rows) ins.run(id, label);
  return conn;
}

function populateLegacyFixture(fx) {
  const hostConfig = path.join(fx.home, '.gemini', 'config', 'config.json');
  const pluginDir = path.join(fx.home, '.gemini', 'config', 'plugins', LEGACY_IDS.pluginId);
  const pluginDataDir = path.join(fx.home, '.gemini', 'antigravity', 'plugin_data', LEGACY_IDS.pluginId);
  const sidecarDir = path.join(fx.home, '.gemini', 'antigravity', 'sidecar_data', LEGACY_IDS.pluginId);
  const gwDir = path.join(fx.home, '.gemini', 'antigravity', LEGACY_IDS.gatewayDirName);
  const gwDb = path.join(gwDir, 'data', 'gateway.db');
  const depDir = path.join(fx.patchStateDir, 'deployments', 'dep01');
  const badDepDir = path.join(fx.patchStateDir, 'deployments', 'bad01');

  writeFile(hostConfig, JSON.stringify({ plugins: { [LEGACY_IDS.pluginId]: { enabled: true }, other: { enabled: true } } }));
  writeFile(path.join(pluginDir, 'plugin.json'), JSON.stringify({ name: LEGACY_IDS.pluginId, version: '1.41.6' }));
  writeFile(path.join(pluginDataDir, 'settings.json'), JSON.stringify({ language: 'th', theme: 'dark', apiKey: 'sk-inline-secret-123456' }));
  writeFile(path.join(pluginDataDir, 'pricing.json'), JSON.stringify({ custom: { modelA: 1.5 } }));
  writeFile(path.join(sidecarDir, 'cache.json'), JSON.stringify({ ok: true }));
  writeFile(path.join(gwDir, 'models.json'), JSON.stringify({ _routing_mode: 'priority-chain' }));
  writeFile(path.join(gwDir, '.env'), 'PROVIDER_TOKEN=secret-env-token-999\n');
  writeFile(path.join(depDir, 'state.json'), JSON.stringify({ schema: 2, version: '1.41.6' }));
  writeFile(path.join(depDir, 'backup.bin'), 'original-backup-bytes');
  writeFile(path.join(badDepDir, 'state.json'), '{corrupt');

  const conn = createWalDatabase(gwDb);
  conn.close();

  return { hostConfig, pluginDir, pluginDataDir, sidecarDir, gwDir, gwDb, depDir, badDepDir };
}

test('WAL-safe read-only SQLite snapshot captures uncheckpointed WAL rows without mutating source', () => {
  const fx = makeFixture('agy-kit-wal-');
  const writer = createWalDatabase(path.join(fx.root, 'gateway.db'), [[1, 'one'], [2, 'two']]);
  try {
    const src = path.join(fx.root, 'gateway.db');
    const dst = path.join(fx.root, 'staged.db');
    const before = fingerprintSqliteGroup(src);
    assert.ok(before.files.wal && before.files.wal.size > 0);

    const snap = snapshotSqliteReadOnly(src, dst);
    const after = fingerprintSqliteGroup(src);
    assert.equal(after.files.db.sha256, before.files.db.sha256);
    assert.equal(after.files.wal.sha256, before.files.wal.sha256);
    assert.equal(snap.tableCounts.items, 2);

    const check = new DatabaseSync(dst, { readOnly: true });
    const rows = check.prepare('SELECT id, label FROM items ORDER BY id').all();
    check.close();
    assert.deepEqual(rows.map((r) => ({ id: r.id, label: r.label })), [
      { id: 1, label: 'one' },
      { id: 2, label: 'two' },
    ]);

    // Corrupt source with WAL fails closed and leaves source hashes untouched.
    const corrupt = path.join(fx.root, 'corrupt.db');
    fs.writeFileSync(corrupt, 'not-a-sqlite-database');
    fs.writeFileSync(`${corrupt}-wal`, 'wal-bytes');
    const corruptBefore = fingerprintSqliteGroup(corrupt);
    assert.throws(() => snapshotSqliteReadOnly(corrupt, path.join(fx.root, 'bad-snap.db')), {
      code: 'SQLITE_SNAPSHOT_FAILED',
    });
    assert.deepEqual(fingerprintSqliteGroup(corrupt).files, corruptBefore.files);
    assert.equal(fs.existsSync(path.join(fx.root, 'bad-snap.db')), false);
  } finally {
    writer.close();
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('logical DB diff detects insert, update, delete, equal-count replacement, schema drift, and missing baseline', () => {
  const fx = makeFixture('agy-kit-dbdiff-');
  try {
    const dbPath = path.join(fx.root, 'db.sqlite');
    const c1 = createWalDatabase(dbPath, [[1, 'a'], [2, 'b']]);
    c1.close();
    const base = computeLogicalDatabaseBaseline(dbPath);

    assert.equal(diffLogicalDatabases(null, base).reason, 'MISSING_BASELINE');
    assert.equal(diffLogicalDatabases(base, base).equal, true);

    // Insert
    const c2 = new DatabaseSync(dbPath);
    c2.prepare('INSERT INTO items (id, label) VALUES (?, ?)').run(3, 'c');
    c2.close();
    const insDiff = diffLogicalDatabases(base, computeLogicalDatabaseBaseline(dbPath));
    assert.equal(insDiff.equal, false);
    assert.equal(insDiff.summary.inserted, 1);

    // Equal-count replacement (update row 2, delete 3)
    const c3 = new DatabaseSync(dbPath);
    c3.prepare('DELETE FROM items WHERE id = 3').run();
    c3.prepare('UPDATE items SET label = ? WHERE id = 2').run('b-edited');
    c3.close();
    const updDiff = diffLogicalDatabases(base, computeLogicalDatabaseBaseline(dbPath));
    assert.equal(updDiff.equal, false);
    assert.equal(updDiff.summary.updated, 1);

    // Delete
    const c4 = new DatabaseSync(dbPath);
    c4.prepare('DELETE FROM items WHERE id = 1').run();
    c4.close();
    const delDiff = diffLogicalDatabases(base, computeLogicalDatabaseBaseline(dbPath));
    assert.equal(delDiff.equal, false);
    assert.equal(delDiff.summary.deleted, 1);

    // Schema drift
    const c5 = new DatabaseSync(dbPath);
    c5.exec('ALTER TABLE items ADD COLUMN extra TEXT;');
    c5.close();
    const schDiff = diffLogicalDatabases(base, computeLogicalDatabaseBaseline(dbPath));
    assert.equal(schDiff.equal, false);
    assert.equal(schDiff.schemaChanged, true);
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('dry-run and disk-space preflight perform zero writes', async () => {
  const fx = makeFixture('agy-kit-dry-');
  try {
    populateLegacyFixture(fx);
    const beforeTree = walkTreeManifest(fx.home).treeHash;

    const dry = await executeMigration({
      home: fx.home,
      env: fx.env,
      stateDirOverride: fx.stateDir,
      patcherStateOverride: fx.patchStateDir,
      dryRun: true,
    });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.ok, true);
    assert.equal(walkTreeManifest(fx.home).treeHash, beforeTree);
    assert.equal(fs.existsSync(fx.stateDir), false);

    // Insufficient disk space fails closed before staging dir creation.
    await assert.rejects(
      () => executeMigration({
        home: fx.home,
        env: fx.env,
        stateDirOverride: fx.stateDir,
        patcherStateOverride: fx.patchStateDir,
        diskStatfs: () => ({ bsize: 4096, bavail: 1 }),
      }),
      { code: 'INSUFFICIENT_DISK_SPACE' },
    );
    assert.equal(fs.existsSync(fx.stateDir), false);
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('full two-phase migration produces neutral receipt, preserves rollback bundle until finalize, and is idempotent', async () => {
  const fx = makeFixture('agy-kit-full-');
  try {
    const paths = populateLegacyFixture(fx);
    const vaultKey = `${LEGACY_VAULT_NAMES.accountPrefix}-main`;
    const vault = makeMemoryVault({ [vaultKey]: 'super-secret-oauth-token' });
    const storageData = { lang: 'th' };
    const storage = {
      available: true,
      readLegacy: () => ({ ...storageData }),
      writeCanonical: (d) => { storage.canonical = { ...d }; },
      readCanonical: () => storage.canonical,
      deleteLegacy: () => { storage.legacyDeleted = true; },
    };

    const res = await executeMigration({
      home: fx.home,
      env: fx.env,
      stateDirOverride: fx.stateDir,
      patcherStateOverride: fx.patchStateDir,
      vault,
      storage,
      appStateHint: 'original',
    });
    assert.equal(res.ok, true);
    assert.equal(res.phase, RECEIPT_PHASES.COMPLETED);

    const layout = resolveStateLayout({ home: fx.home, override: fx.stateDir });
    const cfg = loadConfig(layout.configFile);
    assert.equal(cfg.schema, 2);
    assert.equal(cfg.plugin.language, 'th');
    assert.equal(cfg.plugin.apiKey, undefined);

    const hostCfg = JSON.parse(fs.readFileSync(paths.hostConfig, 'utf8'));
    assert.equal(hostCfg.plugins['agy-kit'].enabled, true);
    assert.equal(hostCfg.plugins[LEGACY_IDS.pluginId], undefined);
    assert.equal(hostCfg.plugins.other.enabled, true);

    assert.equal(fs.existsSync(path.join(layout.patchDeploymentPaths('dep01').stateDir, 'state.json')), true);
    assert.equal(fs.existsSync(path.join(layout.patchRecoveredDir, 'bad01')), true);
    assert.equal(vault.get(vaultKey), null);
    assert.equal(storage.legacyDeleted, true);

    // Receipt must contain ZERO legacy literals.
    const rawReceipt = fs.readFileSync(layout.migrationReceiptFile, 'utf8');
    assert.equal(LEGACY_LITERAL_SCAN_RE.test(rawReceipt), false);

    // Rollback bundle persists after completion (single retention policy: --finalize only).
    const bundle = layout.rollbackBundlePaths(res.rollbackSnapshotId);
    assert.equal(fs.existsSync(bundle.manifestFile), true);

    // Second run is strictly idempotent.
    const second = await executeMigration({
      home: fx.home,
      env: fx.env,
      stateDirOverride: fx.stateDir,
      patcherStateOverride: fx.patchStateDir,
      vault,
      storage,
    });
    assert.equal(second.idempotent, true);

    // Explicit finalize removes rollback bundle.
    const fin = finalizeMigration({ home: fx.home, env: fx.env, stateDirOverride: fx.stateDir });
    assert.equal(fin.finalized, true);
    assert.equal(fs.existsSync(bundle.dir), false);
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('crash before commit reconciles journal back to intact legacy; crash during cleanup resumes idempotently', async () => {
  // Case A: Crash right after intent write (before live switch).
  const fxA = makeFixture('agy-kit-crash-pre-');
  try {
    const paths = populateLegacyFixture(fxA);
    const vaultKey = `${LEGACY_VAULT_NAMES.accountPrefix}-1`;
    const vault = makeMemoryVault({ [vaultKey]: 'tok-1' });
    const origHostHash = sha256File(paths.hostConfig);

    await assert.rejects(
      () => executeMigration({
        home: fxA.home,
        env: fxA.env,
        stateDirOverride: fxA.stateDir,
        patcherStateOverride: fxA.patchStateDir,
        vault,
        onHook: (stage, ctx) => {
          if (stage === 'after_intent' && ctx.component === 'host-registration') {
            throw new Error('INJECTED_CRASH_BEFORE_HOST_SWITCH');
          }
        },
      }),
      /INJECTED_CRASH_BEFORE_HOST_SWITCH/,
    );

    // Restart twice — reconciles cleanly back to untouched legacy state.
    const rec1 = reconcileOrResumeMigration({
      home: fxA.home,
      env: fxA.env,
      stateDirOverride: fxA.stateDir,
      patcherStateOverride: fxA.patchStateDir,
      vault,
    });
    assert.equal(rec1.phase, RECEIPT_PHASES.ABORTED_ROLLED_BACK);
    assert.equal(sha256File(paths.hostConfig), origHostHash);
    assert.equal(vault.get(vaultKey), 'tok-1');
    assert.equal(fs.existsSync(paths.pluginDataDir), true);
    assert.equal(fs.existsSync(paths.gwDb), true);

    const rec2 = reconcileOrResumeMigration({
      home: fxA.home,
      env: fxA.env,
      stateDirOverride: fxA.stateDir,
      patcherStateOverride: fxA.patchStateDir,
      vault,
    });
    assert.equal(rec2.phase, RECEIPT_PHASES.ABORTED_ROLLED_BACK);
  } finally {
    fs.rmSync(fxA.root, { recursive: true, force: true });
  }

  // Case B: Crash during Phase 3 cleanup resumes to completed.
  const fxB = makeFixture('agy-kit-crash-clean-');
  try {
    populateLegacyFixture(fxB);
    const vaultKey = `${LEGACY_VAULT_NAMES.accountPrefix}-2`;
    const vault = makeMemoryVault({ [vaultKey]: 'tok-2' });
    let crashed = false;

    await assert.rejects(
      () => executeMigration({
        home: fxB.home,
        env: fxB.env,
        stateDirOverride: fxB.stateDir,
        patcherStateOverride: fxB.patchStateDir,
        vault,
        onHook: (stage) => {
          if (stage === 'after_cleanup_item' && !crashed) {
            crashed = true;
            throw new Error('INJECTED_CRASH_CLEANUP');
          }
        },
      }),
      /INJECTED_CRASH_CLEANUP/,
    );

    const layout = resolveStateLayout({ home: fxB.home, override: fxB.stateDir });
    assert.equal(loadReceipt(layout.migrationReceiptFile).phase, RECEIPT_PHASES.COMMITTED);

    const resumed = reconcileOrResumeMigration({
      home: fxB.home,
      env: fxB.env,
      stateDirOverride: fxB.stateDir,
      patcherStateOverride: fxB.patchStateDir,
      vault,
    });
    assert.equal(resumed.phase, RECEIPT_PHASES.COMPLETED);
  } finally {
    fs.rmSync(fxB.root, { recursive: true, force: true });
  }
});

test('concurrent source modification after Phase 1 blocks Phase 3 deletion and preserves newer source', async () => {
  const fx = makeFixture('agy-kit-conc-');
  try {
    const paths = populateLegacyFixture(fx);
    const vault = makeMemoryVault();
    const res = await executeMigration({
      home: fx.home,
      env: fx.env,
      stateDirOverride: fx.stateDir,
      patcherStateOverride: fx.patchStateDir,
      vault,
      onHook: (stage) => {
        if (stage === 'before_committed') {
          fs.writeFileSync(path.join(paths.pluginDataDir, 'settings.json'), JSON.stringify({ language: 'en' }));
        }
      },
    });
    assert.equal(res.ok, false);
    assert.equal(res.phase, RECEIPT_PHASES.COMMITTED);
    assert.equal(res.cleanupBlocked.some((b) => b.kind === 'plugin-data' && b.reason === 'SOURCE_CHANGED_AFTER_SNAPSHOT'), true);
    assert.equal(fs.existsSync(path.join(paths.pluginDataDir, 'settings.json')), true);
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('v2 -> v1 rollback guards DB drift, blocks unverified patch state, recovers from crashes, and restores v1', async () => {
  const fx = makeFixture('agy-kit-rb-');
  try {
    const paths = populateLegacyFixture(fx);
    const vaultKey = `${LEGACY_VAULT_NAMES.accountPrefix}-rb`;
    const vault = makeMemoryVault({ [vaultKey]: 'rb-secret' });

    const mig = await executeMigration({
      home: fx.home,
      env: fx.env,
      stateDirOverride: fx.stateDir,
      patcherStateOverride: fx.patchStateDir,
      vault,
    });
    assert.equal(mig.phase, RECEIPT_PHASES.COMPLETED);
    const layout = resolveStateLayout({ home: fx.home, override: fx.stateDir });
    const migratedManifest = JSON.parse(fs.readFileSync(path.join(layout.host.pluginInstallDir, 'plugin.json'), 'utf8'));
    assert.equal(migratedManifest.name, 'agy-kit');

    // Refuse blind v1 downgrade over v2-patched app without verified original backup.
    await assert.rejects(
      () => rollbackToV1({
        home: fx.home,
        env: fx.env,
        stateDirOverride: fx.stateDir,
        patcherStateOverride: fx.patchStateDir,
        vault,
        appPatchState: { status: 'new-patched', hasVerifiedOriginalBackup: false },
      }),
      { code: 'ROLLBACK_PATCH_UNVERIFIED' },
    );

    // Mutate v2 DB with an equal-count edit -> rollback must refuse without confirmDbSnapshotLoss.
    const v2Db = new DatabaseSync(layout.gatewayDbPath);
    v2Db.prepare('UPDATE items SET label = ? WHERE id = 1').run('edited-in-v2');
    v2Db.close();

    await assert.rejects(
      () => rollbackToV1({
        home: fx.home,
        env: fx.env,
        stateDirOverride: fx.stateDir,
        patcherStateOverride: fx.patchStateDir,
        vault,
      }),
      { code: 'DB_DRIFT_REQUIRES_CONFIRM' },
    );

    // Inject crash before rollback-committed -> reconcile restores intact v2.
    await assert.rejects(
      () => rollbackToV1({
        home: fx.home,
        env: fx.env,
        stateDirOverride: fx.stateDir,
        patcherStateOverride: fx.patchStateDir,
        vault,
        confirmDbSnapshotLoss: true,
        onHook: (stage, ctx) => {
          if (stage === 'after_rollback_intent' && ctx.component === 'restore-host-config') {
            throw new Error('INJECTED_ROLLBACK_CRASH');
          }
        },
      }),
      /INJECTED_ROLLBACK_CRASH/,
    );
    const undone = await rollbackToV1({
      home: fx.home,
      env: fx.env,
      stateDirOverride: fx.stateDir,
      patcherStateOverride: fx.patchStateDir,
      vault,
    });
    assert.equal(undone.phase, RECEIPT_PHASES.COMPLETED);
    assert.equal(undone.rolledBackToV2, true);
    assert.equal(JSON.parse(fs.readFileSync(paths.hostConfig, 'utf8')).plugins['agy-kit'].enabled, true);

    // Confirmed rollback completes cleanly back to v1 and archives v2 DB.
    const rb = await rollbackToV1({
      home: fx.home,
      env: fx.env,
      stateDirOverride: fx.stateDir,
      patcherStateOverride: fx.patchStateDir,
      vault,
      confirmDbSnapshotLoss: true,
    });
    assert.equal(rb.ok, true);
    assert.equal(rb.phase, RECEIPT_PHASES.ROLLED_BACK);
    assert.equal(JSON.parse(fs.readFileSync(paths.hostConfig, 'utf8')).plugins[LEGACY_IDS.pluginId].enabled, true);
    assert.equal(vault.get(vaultKey), 'rb-secret');
    assert.equal(fs.existsSync(paths.gwDb), true);
    assert.equal(
      fs.existsSync(path.join(layout.configBackupsDir, `v2-pre-rollback-${mig.rollbackSnapshotId}`, 'gateway.db')),
      true,
    );
    // Rollback receipt itself stays free of legacy literals.
    assert.equal(LEGACY_LITERAL_SCAN_RE.test(fs.readFileSync(layout.migrationReceiptFile, 'utf8')), false);
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('only legacy-vocabulary.mjs contains legacy literals inside src/core/migration', () => {
  const migDir = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../../src/core/migration');
  for (const name of fs.readdirSync(migDir)) {
    if (name === 'legacy-vocabulary.mjs') continue;
    const text = fs.readFileSync(path.join(migDir, name), 'utf8');
    assert.equal(LEGACY_LITERAL_SCAN_RE.test(text), false, `Unexpected legacy literal in ${name}`);
  }
});

test('external edit blocks blind pre-commit undo and rollback cleanup crash resumes to rolled-back', async () => {
  // External edit conflict during pre-commit crash recovery.
  const fxE = makeFixture('agy-kit-extedit-');
  try {
    populateLegacyFixture(fxE);
    const layout = resolveStateLayout({ home: fxE.home, override: fxE.stateDir });
    await assert.rejects(
      () => executeMigration({
        home: fxE.home,
        env: fxE.env,
        stateDirOverride: fxE.stateDir,
        patcherStateOverride: fxE.patchStateDir,
        onHook: (stage, ctx) => {
          if (stage === 'after_readback' && ctx.component === 'config') {
            throw new Error('INJECTED_CRASH_AFTER_CONFIG');
          }
        },
      }),
      /INJECTED_CRASH_AFTER_CONFIG/,
    );
    fs.writeFileSync(layout.configFile, '{"schema":2,"ui":{"note":"user-edit"}}\n');
    assert.throws(
      () => reconcileOrResumeMigration({
        home: fxE.home,
        env: fxE.env,
        stateDirOverride: fxE.stateDir,
        patcherStateOverride: fxE.patchStateDir,
      }),
      { code: 'EXTERNAL_EDIT_CONFLICT' },
    );
  } finally {
    fs.rmSync(fxE.root, { recursive: true, force: true });
  }

  // Crash during rollback post-commit cleanup resumes idempotently to rolled-back.
  const fxR = makeFixture('agy-kit-rbclean-');
  try {
    populateLegacyFixture(fxR);
    const vaultKey = `${LEGACY_VAULT_NAMES.accountPrefix}-rc`;
    const vault = makeMemoryVault({ [vaultKey]: 'rc-secret' });
    await executeMigration({
      home: fxR.home,
      env: fxR.env,
      stateDirOverride: fxR.stateDir,
      patcherStateOverride: fxR.patchStateDir,
      vault,
    });
    let crashed = false;
    await assert.rejects(
      () => rollbackToV1({
        home: fxR.home,
        env: fxR.env,
        stateDirOverride: fxR.stateDir,
        patcherStateOverride: fxR.patchStateDir,
        vault,
        onHook: (stage) => {
          if (stage === 'after_rollback_cleanup_item' && !crashed) {
            crashed = true;
            throw new Error('INJECTED_RB_CLEANUP_CRASH');
          }
        },
      }),
      /INJECTED_RB_CLEANUP_CRASH/,
    );
    const layout = resolveStateLayout({ home: fxR.home, override: fxR.stateDir });
    assert.equal(loadReceipt(layout.migrationReceiptFile).phase, RECEIPT_PHASES.ROLLBACK_COMMITTED);
    const resumed = await rollbackToV1({
      home: fxR.home,
      env: fxR.env,
      stateDirOverride: fxR.stateDir,
      patcherStateOverride: fxR.patchStateDir,
      vault,
    });
    assert.equal(resumed.phase, RECEIPT_PHASES.ROLLED_BACK);
  } finally {
    fs.rmSync(fxR.root, { recursive: true, force: true });
  }
});
