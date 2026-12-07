import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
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
  renderIcon,
} from '../src/index.mjs';

test('getKitVersion resolves authoritative root package.json version', () => {
  const version = getKitVersion({ fresh: true });
  assert.match(version, /^\d+\.\d+\.\d+/);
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
  assert.match(css, /\[data-theme="light"\]/);
  assert.ok(AGY_KIT_TOKENS.dark.bg !== AGY_KIT_TOKENS.light.bg);
  assert.ok(ICON_NAMES.length >= 10);
  for (const name of ICON_NAMES) {
    const svg = renderIcon(name, { size: 16 });
    assert.match(svg, /^<svg[^>]+viewBox="0 0 24 24"[^>]*>.*<\/svg>$/);
    assert.doesNotMatch(svg, /\p{Extended_Pictographic}/u);
  }
});
