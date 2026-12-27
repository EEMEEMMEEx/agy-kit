import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  KIT_VERSION,
  KIT_TAG,
  formatUserAgent,
  getKitVersion,
  antigravityUserDataDir,
  devToolsPortFile,
  kitPaths,
  legacyPowertoolsPaths,
  patcherStateHome,
  gatewayDataDir,
  atomicWriteFileSync,
  acquireFileLock,
  isLockActive,
  isSupportedNodeVersion,
  assertNodeVersion,
  bundledAgyNodeCandidates,
  AGY_KIT_TOKENS,
  renderDesignTokensCss,
  ICON_NAMES,
  hasUnsafeKey,
  validateHttpUrl,
  renderIcon,
} from '../src/index.mjs';

test('getKitVersion resolves authoritative root package.json version', () => {
  const version = getKitVersion({ fresh: true });
  assert.match(version, /^\d+\.\d+\.\d+/);
  assert.equal(KIT_VERSION, version);
  assert.equal(KIT_TAG, `v${version}`);
  assert.equal(formatUserAgent('antigravity-add-model'), `antigravity-add-model/${version}`);
});

test('paths resolve cleanly across win32, darwin, and linux without collisions', () => {
  const winUserData = antigravityUserDataDir({
    platform: 'win32',
    home: 'C:\\Users\\demo',
    env: { APPDATA: 'C:\\Users\\demo\\AppData\\Roaming' },
  });
  assert.equal(winUserData, 'C:\\Users\\demo\\AppData\\Roaming\\Antigravity');
  assert.equal(
    devToolsPortFile({
      platform: 'win32',
      home: 'C:\\Users\\demo',
      env: { APPDATA: 'C:\\Users\\demo\\AppData\\Roaming' },
    }),
    'C:\\Users\\demo\\AppData\\Roaming\\Antigravity\\DevToolsActivePort',
  );

  const kit = kitPaths({ platform: 'linux', home: '/home/demo', env: {} });
  const legacy = legacyPowertoolsPaths({ platform: 'linux', home: '/home/demo', env: {} });
  assert.notEqual(kit.pluginDir, legacy.pluginDir);
  assert.notEqual(kit.pluginDataDir, legacy.pluginDataDir);
  assert.equal(
    patcherStateHome({ platform: 'linux', home: '/home/demo', env: {} }),
    '/home/demo/.local/state/antigravity-add-model',
  );
  assert.equal(
    gatewayDataDir({ platform: 'linux', home: '/home/demo', env: {} }),
    '/home/demo/.gemini/antigravity/gateway',
  );
});

test('atomicWriteFileSync and acquireFileLock manage writes and lock contention safely', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-shared-'));
  try {
    const file = path.join(tmp, 'nested', 'config.json');
    atomicWriteFileSync(file, '{"ok":true}\n');
    assert.equal(fs.readFileSync(file, 'utf8'), '{"ok":true}\n');

    const lockPath = path.join(tmp, 'patch.lock');
    const lock = acquireFileLock(lockPath, { purpose: 'test-patch' });
    assert.equal(isLockActive(lockPath), true);
    assert.throws(() => acquireFileLock(lockPath), { code: 'LOCK_BUSY' });
    lock.release();
    assert.equal(isLockActive(lockPath), false);

    // Fresh unreadable/empty lock inside grace window must be treated as active (LOCK_BUSY).
    const emptyLock = path.join(tmp, 'empty.lock');
    fs.writeFileSync(emptyLock, '');
    assert.throws(() => acquireFileLock(emptyLock, { unreadableGraceMs: 5000 }), { code: 'LOCK_BUSY' });
    // Aged unreadable lock outside grace window is broken atomically and acquired.
    const past = new Date(Date.now() - 10_000);
    fs.utimesSync(emptyLock, past, past);
    const recovered = acquireFileLock(emptyLock, { unreadableGraceMs: 1000 });
    assert.equal(isLockActive(emptyLock), true);
    recovered.release();

    // Dead-PID stale lock is replaced cleanly and stale tomb files are cleaned up.
    const staleLock = path.join(tmp, 'stale.lock');
    fs.writeFileSync(staleLock, JSON.stringify({ pid: 99999999, createdAt: Date.now() }));
    const reacquired = acquireFileLock(staleLock);
    assert.equal(isLockActive(staleLock), true);
    reacquired.release();
    assert.equal(fs.readdirSync(tmp).some((name) => name.includes('.stale') || name.endsWith('.recover')), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('acquireFileLock serializes concurrent two-process stale-lock recovery without stealing fresh lock', async () => {
  const { spawn } = await import('node:child_process');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-lock-race-'));
  try {
    const lockPath = path.join(tmp, 'race.lock');
    fs.writeFileSync(lockPath, JSON.stringify({ pid: 99999999, createdAt: Date.now() }));

    const moduleUrl = new URL('../src/fs-resilience.mjs', import.meta.url).href;
    const workerCode = [
      `import { acquireFileLock } from ${JSON.stringify(moduleUrl)};`,
      `const lockPath = process.argv[1];`,
      `try {`,
      `  const lock = acquireFileLock(lockPath, { purpose: 'race-worker' });`,
      `  await new Promise((r) => setTimeout(r, 400));`,
      `  const alive = lock.lockPath === lockPath;`,
      `  process.stdout.write(JSON.stringify({ status: 'acquired', pid: process.pid, alive }));`,
      `  lock.release();`,
      `} catch (err) {`,
      `  process.stdout.write(JSON.stringify({ status: err.code || 'ERR', pid: process.pid }));`,
      `}`,
    ].join('\n');

    const runWorker = () =>
      new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ['--input-type=module', '-e', workerCode, lockPath], {
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (d) => { stdout += d; });
        child.stderr.on('data', (d) => { stderr += d; });
        child.on('error', reject);
        child.on('close', (code) => {
          if (code !== 0) reject(new Error(`worker exited ${code}: ${stderr}`));
          else resolve(JSON.parse(stdout.trim()));
        });
      });

    const results = await Promise.all([runWorker(), runWorker()]);
    const acquired = results.filter((r) => r.status === 'acquired');
    const busy = results.filter((r) => r.status === 'LOCK_BUSY');
    assert.equal(acquired.length, 1, `expected exactly 1 winner, got ${JSON.stringify(results)}`);
    assert.equal(busy.length, 1, `expected exactly 1 LOCK_BUSY loser, got ${JSON.stringify(results)}`);
    assert.equal(fs.existsSync(lockPath), false);
    assert.equal(fs.existsSync(`${lockPath}.recover`), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('node-runtime enforces >=22.13 and returns platform agy-node candidates', () => {
  assert.equal(isSupportedNodeVersion('22.13.0'), true);
  assert.equal(isSupportedNodeVersion('v24.0.0'), true);
  assert.equal(isSupportedNodeVersion('22.12.9'), false);
  assert.throws(() => assertNodeVersion('20.18.0'), { code: 'UNSUPPORTED_NODE' });
  const winCandidates = bundledAgyNodeCandidates({
    platform: 'win32',
    home: 'C:\\Users\\demo',
    env: { APPDATA: 'C:\\Users\\demo\\AppData\\Roaming' },
  });
  assert.equal(winCandidates.length, 2);
});

test('design-tokens and icons provide dark/light themes and uniform emoji-free SVG icons', () => {
  const css = renderDesignTokensCss();
  assert.match(css, /--kit-accent:\s*#22d3ee/);
  assert.match(css, /--kit-gold:\s*#d4af37/);
  assert.match(css, /--kit-text-secondary:\s*#b8c4d4/);
  assert.match(css, /--kit-border-control:/);
  assert.match(css, /\[data-theme="light"\]/);
  const mediaCss = renderDesignTokensCss({
    prefix: 'kit-shared',
    defaultScheme: 'light',
    selectorLight: ':root',
    selectorDark: '@media (prefers-color-scheme: dark)',
  });
  assert.match(mediaCss, /@media \(prefers-color-scheme: dark\)/);
  assert.match(mediaCss, /--kit-shared-bg:\s*#f6f8fb/);
  assert.ok(AGY_KIT_TOKENS.dark.bg !== AGY_KIT_TOKENS.light.bg);
  assert.ok(ICON_NAMES.length >= 10);
  for (const name of ICON_NAMES) {
    const svg = renderIcon(name, { size: 16 });
    assert.match(svg, /^<svg[^>]+viewBox="0 0 24 24"[^>]*>.*<\/svg>$/);
    assert.doesNotMatch(svg, /\p{Extended_Pictographic}/u);
  }
});

test('customPreload synced tokens match AGY_KIT_TOKENS.dark without drift', () => {
  const preloadPath = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../../features/patcher/src/customPreload.ts');
  const raw = fs.readFileSync(preloadPath, 'utf8');
  assert.match(raw, new RegExp(`bg:\\s*['"]${AGY_KIT_TOKENS.dark.bg}['"]`));
  assert.match(raw, new RegExp(`selectBg:\\s*['"]${AGY_KIT_TOKENS.dark.selectBg}['"]`));
  assert.match(raw, new RegExp(`selectActiveBg:\\s*['"]${AGY_KIT_TOKENS.dark.selectActiveBg}['"]`));
  assert.doesNotMatch(raw, /#0a0e17/i);
});

test('schema guards detect nested/array prototype-pollution keys and IPv6 loopback URLs', () => {
  const polluted = JSON.parse('{"nested":{"__proto__":{"polluted":true}}}');
  const pollutedArray = JSON.parse('{"accounts":[{"constructor":{"prototype":{}}}]}');
  assert.equal(hasUnsafeKey(polluted, { recursive: true }), true);
  assert.equal(hasUnsafeKey(pollutedArray, { recursive: true }), true);
  assert.equal(hasUnsafeKey({ safe: [{ id: 'a' }] }, { recursive: true }), false);

  const ipv6Local = validateHttpUrl('http://[::1]:8080/v1', { allowLocal: false });
  assert.equal(ipv6Local.ok, false);
  assert.equal(ipv6Local.code, 'local-disallowed');
  assert.equal(validateHttpUrl('http://[::1]:8080/v1', { allowLocal: true }).ok, true);
});
