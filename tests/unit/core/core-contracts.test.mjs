import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CONFIG_SCHEMA_VERSION,
  CONFIG_SECTIONS,
  PATCH_STATE_SCHEMA_VERSION,
  PRODUCT_NAME,
  acquireLock,
  assertSafeId,
  assertWithinRoot,
  atomicWriteFileSync,
  checkDiskSpace,
  checkVersionMatches,
  createDefaultConfig,
  createLogger,
  createSnapshot,
  formatUserAgent,
  getKitTag,
  getKitVersion,
  isLockActive,
  listSnapshots,
  loadConfig,
  readLogTail,
  redactLogValue,
  renderGeneratedVersionModule,
  resolveStateLayout,
  saveConfig,
  validateConfig,
  verifySnapshot,
  walkTreeManifest,
  withLock,
} from '../../../src/core/index.mjs';

test('version contract resolves single authoritative root package.json without drift', () => {
  const version = getKitVersion({ fresh: true });
  assert.equal(PRODUCT_NAME, 'agy-kit');
  assert.equal(CONFIG_SCHEMA_VERSION, 2);
  assert.equal(PATCH_STATE_SCHEMA_VERSION, 3);
  assert.match(version, /^\d+\.\d+\.\d+/);
  assert.equal(getKitTag(), `v${version}`);
  assert.equal(formatUserAgent('agy-kit-gateway'), `agy-kit-gateway/${version}`);
  assert.equal(checkVersionMatches(version, ` ${version} `), true);
  assert.equal(checkVersionMatches(version, '0.0.0'), false);

  const generated = renderGeneratedVersionModule('2.0.0');
  assert.match(generated, /export const KIT_VERSION = "2\.0\.0";/);
  assert.throws(() => renderGeneratedVersionModule('not-semver'), /VERSION_INVALID/);
});

test('state layout resolves unified cross-platform paths and blocks traversal ids', () => {
  const win = resolveStateLayout({
    platform: 'win32',
    home: 'C:\\Users\\demo',
    env: { LOCALAPPDATA: 'C:\\Users\\demo\\AppData\\Local' },
  });
  assert.equal(win.stateRoot, 'C:\\Users\\demo\\AppData\\Local\\agy-kit');
  assert.equal(win.configFile, 'C:\\Users\\demo\\AppData\\Local\\agy-kit\\config.json');
  assert.equal(win.gatewayDbPath, 'C:\\Users\\demo\\AppData\\Local\\agy-kit\\state\\gateway\\data\\gateway.db');
  assert.equal(win.logFile, 'C:\\Users\\demo\\AppData\\Local\\agy-kit\\logs\\agy-kit.jsonl');
  assert.equal(win.rollbackV1Dir, 'C:\\Users\\demo\\AppData\\Local\\agy-kit\\backups\\rollback-v1');
  assert.equal(win.host.pluginInstallDir, 'C:\\Users\\demo\\.gemini\\config\\plugins\\agy-kit');

  const mac = resolveStateLayout({ platform: 'darwin', home: '/Users/demo', env: {} });
  assert.equal(mac.stateRoot, '/Users/demo/Library/Application Support/agy-kit');

  const linux = resolveStateLayout({ platform: 'linux', home: '/home/demo', env: {} });
  assert.equal(linux.stateRoot, '/home/demo/.local/state/agy-kit');

  const override = resolveStateLayout({
    platform: 'linux',
    home: '/home/demo',
    env: { AGY_KIT_STATE_DIR: '/custom/state', AGY_KIT_HOME: '/custom/bin' },
  });
  assert.equal(override.stateRoot, '/custom/state');
  assert.equal(override.programHome, '/custom/bin');

  // Relative env override must be ignored safely.
  const relIgnored = resolveStateLayout({
    platform: 'linux',
    home: '/home/demo',
    env: { AGY_KIT_STATE_DIR: 'relative/path' },
  });
  assert.equal(relIgnored.stateRoot, '/home/demo/.local/state/agy-kit');

  assert.throws(() => assertSafeId('../escape', 'id'), { code: 'INVALID_PATH_SEGMENT' });
  assert.throws(() => win.patchDeploymentPaths('a/b'), { code: 'INVALID_PATH_SEGMENT' });
  assert.equal(win.rollbackBundlePaths('mig-001').manifestFile.endsWith('rollback-v1\\mig-001\\manifest.json'), true);
});

test('config schema v2 rejects secrets, unsafe keys, unknown sections, and corrupt files', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-core-cfg-'));
  try {
    const cfgPath = path.join(tmp, 'config.json');
    assert.deepEqual(loadConfig(cfgPath), createDefaultConfig());
    assert.deepEqual(CONFIG_SECTIONS, ['plugin', 'models', 'routing', 'gateway', 'proxy', 'patch', 'ui']);

    const valid = createDefaultConfig();
    valid.ui = { language: 'th', theme: 'dark' };
    valid.gateway = { apiKey: '[REDACTED]' };
    saveConfig(cfgPath, valid);
    assert.deepEqual(loadConfig(cfgPath).ui, { language: 'th', theme: 'dark' });

    const withSecret = createDefaultConfig();
    withSecret.gateway = { apiKey: 'sk-live-secret-1234567890' };
    assert.equal(validateConfig(withSecret).ok, false);
    assert.throws(() => saveConfig(cfgPath, withSecret), { code: 'CONFIG_INVALID' });

    const badSection = { ...createDefaultConfig(), unexpected: {} };
    assert.equal(validateConfig(badSection).ok, false);

    const polluted = JSON.parse('{"schema":2,"plugin":{"__proto__":{"polluted":true}}}');
    assert.equal(validateConfig(polluted).ok, false);

    const corruptPath = path.join(tmp, 'corrupt.json');
    fs.writeFileSync(corruptPath, '{bad-json');
    assert.throws(() => loadConfig(corruptPath), { code: 'CONFIG_CORRUPT' });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('atomic-fs, disk preflight, and unified lock enforce safety invariants', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-core-fs-'));
  try {
    const file = path.join(tmp, 'nested', 'state.json');
    atomicWriteFileSync(file, '{"ok":true}\n');
    assert.equal(fs.readFileSync(file, 'utf8'), '{"ok":true}\n');
    assert.throws(() => assertWithinRoot(tmp, path.join(tmp, '..', 'outside.txt')), { code: 'PATH_TRAVERSAL' });

    // Disk space preflight passes with ample space and fails closed when space is short.
    const okSpace = checkDiskSpace([{ path: tmp, bytes: 1024 }], {
      statfs: () => ({ bsize: 4096, bavail: 100_000 }),
    });
    assert.equal(okSpace.ok, true);
    assert.throws(
      () => checkDiskSpace([{ path: path.join(tmp, 'new-sub'), bytes: 1024 }], {
        statfs: () => ({ bsize: 4096, bavail: 10 }),
      }),
      { code: 'INSUFFICIENT_DISK_SPACE' },
    );

    const lockPath = path.join(tmp, 'migration.lock');
    const seen = await withLock(lockPath, async (h) => {
      assert.equal(isLockActive(h.lockPath), true);
      assert.throws(() => acquireLock(lockPath), { code: 'LOCK_BUSY' });
      return 42;
    }, { purpose: 'migration-test' });
    assert.equal(seen, 42);
    assert.equal(isLockActive(lockPath), false);

    // Dead PID stale lock recovers cleanly.
    const staleLock = path.join(tmp, 'stale.lock');
    fs.writeFileSync(staleLock, JSON.stringify({ pid: 99999999, createdAt: Date.now() }));
    const recovered = acquireLock(staleLock, { purpose: 'recover-test' });
    assert.equal(isLockActive(staleLock), true);
    recovered.release();
    assert.equal(isLockActive(staleLock), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('unified logger redacts secrets, rotates files, and filters tails by scope/event', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-core-log-'));
  try {
    const logFile = path.join(tmp, 'logs', 'agy-kit.jsonl');
    const log = createLogger({ logFile, scope: 'migration', maxBytes: 240, maxFiles: 3 });

    const rec = log.info('vault.copy', 'Copied Bearer supersecretvalue123', {
      apiKey: 'sk-1234567890abcdef',
      nested: { note: 'key AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz01' },
    });
    assert.equal(rec.msg.includes('supersecretvalue123'), false);
    assert.equal(rec.meta.apiKey, '[REDACTED]');
    assert.equal(rec.meta.nested.note.includes('AIza'), false);
    assert.deepEqual(redactLogValue({ token: 'abc' }), { token: '[REDACTED]' });

    const child = log.child('sqlite');
    for (let i = 0; i < 6; i += 1) {
      child.info('snapshot.step', `step-${i}`, { i });
    }
    assert.equal(fs.existsSync(`${logFile}.1`), true);
    const tail = readLogTail(logFile, { scope: 'migration:sqlite', event: 'snapshot.step', limit: 2 });
    assert.equal(tail.length <= 2 && tail.length >= 1, true);
    assert.equal(tail.every((r) => r.scope === 'migration:sqlite'), true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('backup store verifies tree hashes, deduplicates identical snapshots, and blocks conflicts', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-core-bak-'));
  try {
    const source = path.join(tmp, 'src');
    const backups = path.join(tmp, 'backups');
    fs.mkdirSync(path.join(source, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(source, 'a.json'), '{"v":1}\n');
    fs.writeFileSync(path.join(source, 'sub', 'b.txt'), 'hello');

    const tree = walkTreeManifest(source);
    assert.equal(tree.fileCount, 2);

    const first = createSnapshot(source, backups, { id: 'snap-1', kind: 'rollback-v1', meta: { tag: 'pre' } });
    assert.equal(first.deduplicated, false);
    assert.equal(verifySnapshot(first.snapshotDir).ok, true);

    const dup = createSnapshot(source, backups, { id: 'snap-1', kind: 'rollback-v1' });
    assert.equal(dup.deduplicated, true);

    fs.writeFileSync(path.join(source, 'a.json'), '{"v":2}\n');
    assert.throws(
      () => createSnapshot(source, backups, { id: 'snap-1', kind: 'rollback-v1' }),
      { code: 'BACKUP_CONFLICT' },
    );

    const list = listSnapshots(backups);
    assert.equal(list.length, 1);
    assert.equal(list[0].ok, true);
    assert.equal(list[0].id, 'snap-1');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
