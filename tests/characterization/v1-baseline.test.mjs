import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  KIT_VERSION,
  getKitVersion,
  getRootDir,
  kitPaths,
  legacyPowertoolsPaths,
  patcherStateHome,
  gatewayDataDir,
  acquireFileLock as acquireSharedLock,
} from '../../packages/shared/src/index.mjs';
import { COMMANDS, formatHelp, runCli } from '../../packages/cli/src/cli.mjs';
import {
  fingerprint as deployFingerprint,
  stateHome as deployStateHome,
} from '../../packages/patcher/scripts/deploy.mjs';
import { acquireFileLock as acquirePatcherLock } from '../../packages/patcher/scripts/lib/fs-resilience.mjs';

test('characterization: root version is authoritative while component manifests currently diverge', () => {
  const rootDir = getRootDir();
  const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(rootDir, rel), 'utf8'));
  const rootPkg = readJson('package.json');
  const pluginPkg = readJson('packages/plugin/package.json');
  const patcherPkg = readJson('packages/patcher/package.json');
  const gatewayPkg = readJson('packages/gateway/package.json');

  assert.equal(getKitVersion({ fresh: true }), rootPkg.version);
  assert.equal(KIT_VERSION, rootPkg.version);
  assert.equal(pluginPkg.version, rootPkg.version);
  assert.equal(pluginPkg.name, 'agy-powertools');
  assert.equal(patcherPkg.name, 'antigravity');
  assert.equal(patcherPkg.version, '2.0.2');
  assert.equal(gatewayPkg.name, '@vahapogut/antigravity-model-gateway');
  assert.equal(gatewayPkg.version, '1.0.0');
});

test('characterization: v1 path resolvers match existing contract across platforms', () => {
  const env = {};
  const kit = kitPaths({ platform: 'win32', home: 'C:\\Users\\demo', env });
  const legacy = legacyPowertoolsPaths({ platform: 'win32', home: 'C:\\Users\\demo', env });
  assert.equal(kit.pluginDir, 'C:\\Users\\demo\\.gemini\\config\\plugins\\agy-kit');
  assert.equal(legacy.pluginDir, 'C:\\Users\\demo\\.gemini\\config\\plugins\\agy-powertools');
  assert.equal(
    patcherStateHome({ platform: 'darwin', home: '/Users/demo', env }),
    '/Users/demo/Library/Application Support/antigravity-add-model',
  );
  assert.equal(
    gatewayDataDir({ platform: 'linux', home: '/home/demo', env }),
    '/home/demo/.gemini/antigravity/gateway',
  );

  const customState = path.join(os.tmpdir(), 'agy-kit-char-state');
  const prev = process.env.ANTIGRAVITY_ADDON_STATE_DIR;
  process.env.ANTIGRAVITY_ADDON_STATE_DIR = customState;
  try {
    assert.equal(deployStateHome(), path.resolve(customState));
  } finally {
    if (prev === undefined) delete process.env.ANTIGRAVITY_ADDON_STATE_DIR;
    else process.env.ANTIGRAVITY_ADDON_STATE_DIR = prev;
  }
});

test('characterization: v1 shared and patcher locks currently emit distinct formats', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-char-lock-'));
  try {
    const sharedLockPath = path.join(tmp, 'shared.lock');
    const sharedLock = acquireSharedLock(sharedLockPath, { purpose: 'char' });
    const sharedRaw = fs.readFileSync(sharedLockPath, 'utf8');
    const parsed = JSON.parse(sharedRaw);
    assert.equal(parsed.pid, process.pid);
    assert.equal(parsed.purpose, 'char');
    sharedLock.release();

    const patcherLockPath = path.join(tmp, 'patcher.lock');
    const patcherLock = acquirePatcherLock(patcherLockPath);
    const patcherRaw = fs.readFileSync(patcherLockPath, 'utf8');
    assert.equal(patcherRaw, `pid=${process.pid}\n`);
    patcherLock.release();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('characterization: CLI command surface and version/help output', async () => {
  const expected = [
    'init', 'install', 'uninstall', 'plugin', 'patch', 'gateway', 'proxy',
    'ide', 'mcp', 'doctor', 'config', 'backup', 'update', 'migrate',
  ];
  assert.deepEqual(Object.keys(COMMANDS), expected);
  assert.match(formatHelp(), new RegExp(`agy-kit v${KIT_VERSION}`));

  const out = [];
  const code = await runCli(['--version'], { stdout: (line) => out.push(line), stderr: () => {} });
  assert.equal(code, 0);
  assert.deepEqual(out, [`agy-kit v${KIT_VERSION}`]);
});

test('characterization: deploy fingerprint hashes fixture resources deterministically', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-char-fp-'));
  try {
    const resources = path.join(tmp, 'resources');
    fs.mkdirSync(path.join(resources, 'app.asar.unpacked', 'nested'), { recursive: true });
    fs.writeFileSync(path.join(resources, 'app.asar'), 'asar-bytes');
    fs.writeFileSync(path.join(resources, 'app.asar.unpacked', 'nested', 'a.txt'), 'unpacked-a');

    const fp1 = deployFingerprint(resources);
    const fp2 = deployFingerprint(resources);
    assert.deepEqual(fp1, fp2);
    assert.match(fp1.archive, /^[a-f0-9]{64}$/);
    assert.match(fp1.unpacked, /^[a-f0-9]{64}$/);
    assert.equal(fp1.binary, null);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('characterization: both Node and Rust gateway DB implementations enable WAL mode', () => {
  const rootDir = getRootDir();
  const nodeDb = fs.readFileSync(path.join(rootDir, 'packages/gateway/src/db.ts'), 'utf8');
  const rustDb = fs.readFileSync(path.join(rootDir, 'packages/gateway/rust/app/src/db.rs'), 'utf8');
  assert.match(nodeDb, /PRAGMA journal_mode = WAL;/);
  assert.match(rustDb, /PRAGMA journal_mode = WAL;/);
});
