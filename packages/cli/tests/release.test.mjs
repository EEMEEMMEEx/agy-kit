import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  buildReleaseManifest,
  checkVersionSync,
  packageReleaseArchives,
  sha256File,
} from '../../../scripts/release.mjs';
import { getRootDir } from '../../shared/src/index.mjs';

test('release version sync passes across owned workspace manifests', () => {
  const res = checkVersionSync();
  assert.equal(res.ok, true);
  assert.deepEqual(res.mismatches, []);
});

test('plugin About version and update endpoint resolve from the agy-kit repository', () => {
  const rootDir = getRootDir();
  const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');
  const version = JSON.parse(read('package.json')).version;
  const pluginPkg = JSON.parse(read('packages/plugin/package.json'));
  const pluginJson = JSON.parse(read('packages/plugin/plugin.json'));
  const project = JSON.parse(read('packages/plugin/project.json'));
  const sidecar = JSON.parse(read('packages/plugin/sidecars/inspector/sidecar.json'));

  assert.equal(pluginPkg.version, version);
  assert.equal(pluginJson.version, version);
  assert.equal(pluginJson.displayName, 'Agy Kit');
  assert.equal(project.name, 'Agy Kit');
  assert.equal(project.githubUrl, 'https://github.com/EEMEEMMEEx/agy-kit');
  assert.equal(sidecar.env.AGY_POWERTOOLS_VERSION, version);
  assert.match(read('packages/shared/src/generated-version.mjs'), new RegExp(`export const KIT_VERSION = ['"]${version}['"];`));
  assert.match(read('packages/plugin/lib/native-host.mjs'), /globalThis\.__agyKitVersion=/);
  assert.match(read('packages/plugin/lib/native-ui.js'), /globalThis\.__agyKitVersion/);
  assert.match(read('packages/plugin/lib/native-client.js'), /globalThis\.__agyKitVersion/);
});

test('buildReleaseManifest writes valid checksums for installers and CLI', () => {
  const tmpOut = path.join(os.tmpdir(), `agy-kit-manifest-${process.pid}.json`);
  const { outPath, manifest } = buildReleaseManifest(undefined, tmpOut);
  try {
    assert.equal(manifest.name, 'agy-kit');
    assert.match(manifest.version, /^\d+\.\d+\.\d+/);
    assert.equal(manifest.assets.length, 3);
    for (const asset of manifest.assets) {
      assert.match(asset.sha256, /^[a-f0-9]{64}$/);
      assert.ok(asset.bytes > 0);
    }
    assert.equal(fs.existsSync(outPath), true);
  } finally {
    fs.rmSync(outPath, { force: true });
  }
});

test('packageReleaseArchives creates .tar.gz, .zip, and matching SHA256SUMS.txt without node_modules', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-pkg-'));
  try {
    const res = packageReleaseArchives(getRootDir(), tmpDir);
    assert.equal(res.assets.length, 4);
    assert.equal(fs.existsSync(res.checksumPath), true);
    assert.equal(fs.existsSync(res.manifestPath), true);

    const sumsText = fs.readFileSync(res.checksumPath, 'utf8').trim().split(/\r?\n/);
    assert.equal(sumsText.length, 4);
    for (const line of sumsText) {
      const m = line.match(/^([a-f0-9]{64})  (.+)$/);
      assert.ok(m, `invalid SHA256SUMS line: ${line}`);
      const [, expectedHash, fileName] = m;
      const fullPath = path.join(tmpDir, fileName);
      assert.equal(fs.existsSync(fullPath), true);
      assert.equal(sha256File(fullPath), expectedHash);
    }

    const tarName = `agy-kit-${res.tag}.tar.gz`;
    const tarEntries = execFileSync('tar', ['-tzf', path.join(tmpDir, tarName)], { encoding: 'utf8' });
    assert.match(tarEntries, /agy-kit\/packages\/cli\/bin\/agy-kit\.mjs/);
    assert.match(tarEntries, /agy-kit\/rust\/load-native\.cjs/);
    assert.match(tarEntries, /agy-kit\/rust\/utils-rs\/index\.cjs/);
    assert.doesNotMatch(tarEntries, /(^|\/)node_modules\//);
    assert.doesNotMatch(tarEntries, /(^|\/)(scratch|backups)\//);
    assert.doesNotMatch(tarEntries, /agy-kit\/rust\/[^/]+\/(src|target)\//);
    assert.equal(res.nativePrebuilds.crates.length, 8);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('rust/load-native.cjs resolves platform candidates and throws MODULE_NOT_FOUND when missing', async () => {
  const { createRequire } = await import('node:module');
  const req = createRequire(import.meta.url);
  const loadNative = req(path.join(getRootDir(), 'rust', 'load-native.cjs'));
  const candidates = loadNative.getPlatformCandidates('utils_rs');
  assert.ok(candidates.length >= 2);
  assert.equal(candidates[candidates.length - 1], 'utils_rs.node');
  assert.throws(
    () => loadNative(os.tmpdir(), 'nonexistent_test_crate_rs'),
    (err) => err && err.code === 'MODULE_NOT_FOUND',
  );
});

test('plugin shared bundle resolves rust bridge paths from the repository root', async () => {
  const rootDir = getRootDir();
  const purePath = path.join(rootDir, 'packages', 'plugin', 'lib', '_shared', 'pure.mjs');
  if (!fs.existsSync(purePath)) {
    execFileSync(process.execPath, [path.join(rootDir, 'scripts', 'vendor-shared.mjs')], {
      cwd: rootDir,
      stdio: 'pipe',
    });
  }
  const pureText = fs.readFileSync(purePath, 'utf8');
  const bridgeMatch = pureText.match(/((?:\.\.\/)+rust\/model-store-rs\/index\.cjs)/);

  assert.ok(bridgeMatch, 'plugin shared bundle must contain the model-store Rust bridge path');
  assert.equal(bridgeMatch[1], '../../../../rust/model-store-rs/index.cjs');
  const resolvedBridge = path.resolve(path.dirname(purePath), bridgeMatch[1]);
  assert.equal(resolvedBridge, path.join(rootDir, 'rust', 'model-store-rs', 'index.cjs'));
  assert.equal(fs.existsSync(resolvedBridge), true);

  const { createRequire } = await import('node:module');
  const req = createRequire(import.meta.url);
  const loadNative = req(path.join(rootDir, 'rust', 'load-native.cjs'));
  const crateDir = path.dirname(resolvedBridge);
  const hasLocalNative = loadNative
    .getPlatformCandidates('model_store_rs')
    .some((candidate) => fs.existsSync(path.join(crateDir, candidate)));

  const previousMode = process.env.RUST_ANYTHING_MODE;
  if (hasLocalNative) {
    process.env.RUST_ANYTHING_MODE = 'new';
  }
  try {
    const mod = await import(`${pathToFileURL(purePath).href}?release-test`);
    assert.equal(typeof mod.redactModelRecord, 'function');
  } finally {
    if (previousMode === undefined) delete process.env.RUST_ANYTHING_MODE;
    else process.env.RUST_ANYTHING_MODE = previousMode;
  }
});

test('one-liner installers pass syntax checks and enforce SHA-256 verification', () => {
  const rootDir = getRootDir();
  const ps1 = fs.readFileSync(path.join(rootDir, 'install.ps1'), 'utf8');
  const sh = fs.readFileSync(path.join(rootDir, 'install.sh'), 'utf8');

  assert.match(ps1, /SHA256SUMS\.txt/);
  assert.match(ps1, /Get-FileHash/);
  assert.match(sh, /SHA256SUMS\.txt/);
  assert.match(sh, /compute_sha256/);

  if (process.platform === 'win32') {
    execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        `$err = $null; [System.Management.Automation.Language.Parser]::ParseFile('${path.join(rootDir, 'install.ps1').replace(/'/g, "''")}', [ref]$null, [ref]$err) | Out-Null; if ($err.Count -gt 0) { Write-Error ($err | Out-String); exit 1 }`,
      ],
      { stdio: 'pipe' },
    );
  } else {
    execFileSync('sh', ['-n', path.join(rootDir, 'install.sh')], { stdio: 'pipe' });
  }
});

test('patcher runtime dependencies (@electron/asar, typescript) are declared for production installs', () => {
  const rootDir = getRootDir();
  const patcherPkg = JSON.parse(
    fs.readFileSync(path.join(rootDir, 'packages', 'patcher', 'package.json'), 'utf8'),
  );
  const lockfile = JSON.parse(fs.readFileSync(path.join(rootDir, 'package-lock.json'), 'utf8'));

  for (const dep of ['@electron/asar', 'typescript']) {
    assert.ok(patcherPkg.dependencies?.[dep], `${dep} must be in packages/patcher dependencies`);
    assert.equal(patcherPkg.devDependencies?.[dep], undefined, `${dep} must not remain in devDependencies`);
    const lockEntry =
      lockfile.packages?.[`packages/patcher/node_modules/${dep}`] ?? lockfile.packages?.[`node_modules/${dep}`];
    assert.ok(lockEntry, `${dep} must exist in root package-lock.json`);
    assert.notEqual(lockEntry.dev, true, `${dep} must not be marked dev-only in package-lock.json`);
  }
});

test('install.ps1 handles CLI flags without colliding with Mode ValidateSet', { skip: process.platform !== 'win32' }, () => {
  const rootDir = getRootDir();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-ps1-'));
  try {
    fs.copyFileSync(path.join(rootDir, 'install.ps1'), path.join(tmpDir, 'install.ps1'));
    const stubCliDir = path.join(tmpDir, 'packages', 'cli', 'bin');
    fs.mkdirSync(stubCliDir, { recursive: true });
    fs.writeFileSync(
      path.join(stubCliDir, 'agy-kit.mjs'),
      'process.stdout.write(JSON.stringify(process.argv.slice(2)));\n',
    );

    const runPs1 = (command) =>
      JSON.parse(
        execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command], {
          cwd: tmpDir,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        }).trim(),
      );

    assert.deepEqual(runPs1('.\\install.ps1 --all'), ['install', '--all']);
    assert.deepEqual(runPs1('.\\install.ps1 --plugin --patch'), ['install', '--plugin', '--patch']);
    assert.deepEqual(runPs1('.\\install.ps1 -Mode Uninstall --all'), ['uninstall', '--all']);
    assert.deepEqual(runPs1('.\\install.ps1 Uninstall --all'), ['uninstall', '--all']);
    assert.deepEqual(runPs1('.\\install.ps1 --uninstall --all'), ['uninstall', '--all']);

    assert.throws(() => {
      execFileSync(
        'powershell',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', '.\\install.ps1 -Mode Invalid --all'],
        { cwd: tmpDir, stdio: 'pipe' },
      );
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
