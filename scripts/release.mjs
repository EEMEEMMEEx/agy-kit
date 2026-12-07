#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { atomicWriteFileSync, getKitVersion, getRootDir } from '../packages/shared/src/index.mjs';

const OWNED_MANIFESTS = [
  'packages/shared/package.json',
  'packages/cli/package.json',
];

const RELEASE_ASSETS = [
  'install.ps1',
  'install.sh',
  'packages/cli/bin/agy-kit.mjs',
];

const STAGE_FILES = [
  'package.json',
  'package-lock.json',
  'LICENSE',
  'README.md',
  'CHANGELOG.md',
  'install.ps1',
  'install.sh',
];

const STAGE_DIRS = [
  'assets',
  'scripts',
  'packages',
];

const EXCLUDED_NAMES = new Set([
  'node_modules',
  '.git',
  '.DS_Store',
  'Thumbs.db',
  'coverage',
]);

export function sha256File(filePath) {
  const hash = createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function copyFilteredRecursive(src, dst) {
  const stat = fs.lstatSync(src);
  if (stat.isSymbolicLink()) return;
  const base = path.basename(src);
  if (EXCLUDED_NAMES.has(base) || base.endsWith('.tsbuildinfo') || base === '.env' || base.startsWith('.env.')) {
    return;
  }
  if (stat.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyFilteredRecursive(path.join(src, entry), path.join(dst, entry));
    }
    return;
  }
  if (stat.isFile()) {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}

function createTarGz(stageParent, folderName, outFile) {
  execFileSync('tar', ['-czf', outFile, '-C', stageParent, folderName], { stdio: 'pipe' });
}

function createZip(stageParent, folderName, outFile) {
  if (process.platform === 'win32') {
    execFileSync('tar', ['-a', '-cf', outFile, '-C', stageParent, folderName], { stdio: 'pipe' });
  } else {
    execFileSync('zip', ['-rq', outFile, folderName], { cwd: stageParent, stdio: 'pipe' });
  }
}

export function packageReleaseArchives(rootDir = getRootDir(), outDirRel = 'dist/release') {
  const check = checkVersionSync(rootDir);
  if (!check.ok) {
    throw new Error(`Version mismatch detected: ${JSON.stringify(check.mismatches)}`);
  }
  const version = check.version;
  const tag = `v${version}`;
  const outDir = path.resolve(rootDir, outDirRel);
  const stageParent = path.join(outDir, '_stage');
  const stageRoot = path.join(stageParent, 'agy-kit');

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(stageRoot, { recursive: true });

  for (const rel of STAGE_FILES) {
    const src = path.join(rootDir, rel);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(stageRoot, rel));
    }
  }
  for (const rel of STAGE_DIRS) {
    const src = path.join(rootDir, rel);
    if (fs.existsSync(src)) {
      copyFilteredRecursive(src, path.join(stageRoot, rel));
    }
  }

  const tarName = `agy-kit-${tag}.tar.gz`;
  const zipName = `agy-kit-${tag}.zip`;
  const tarPath = path.join(outDir, tarName);
  const zipPath = path.join(outDir, zipName);

  createTarGz(stageParent, 'agy-kit', tarPath);
  createZip(stageParent, 'agy-kit', zipPath);
  fs.rmSync(stageParent, { recursive: true, force: true });

  fs.copyFileSync(path.join(rootDir, 'install.ps1'), path.join(outDir, 'install.ps1'));
  fs.copyFileSync(path.join(rootDir, 'install.sh'), path.join(outDir, 'install.sh'));

  const bundleFiles = [tarName, zipName, 'install.ps1', 'install.sh'];
  const assets = bundleFiles.map((name) => {
    const full = path.join(outDir, name);
    return {
      name,
      bytes: fs.statSync(full).size,
      sha256: sha256File(full),
    };
  });

  const checksumLines = `${assets.map((a) => `${a.sha256}  ${a.name}`).join('\n')}\n`;
  const checksumPath = path.join(outDir, 'SHA256SUMS.txt');
  atomicWriteFileSync(checksumPath, checksumLines);

  const readPkgVersion = (rel) => JSON.parse(fs.readFileSync(path.join(rootDir, rel), 'utf8')).version;
  const manifest = {
    name: 'agy-kit',
    version,
    tag,
    generatedAt: new Date().toISOString(),
    packages: {
      shared: readPkgVersion('packages/shared/package.json'),
      cli: readPkgVersion('packages/cli/package.json'),
      plugin: readPkgVersion('packages/plugin/package.json'),
      patcher: readPkgVersion('packages/patcher/package.json'),
      gateway: readPkgVersion('packages/gateway/package.json'),
    },
    assets,
  };
  const manifestPath = path.join(outDir, 'release-manifest.json');
  atomicWriteFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  return { outDir, version, tag, assets, checksumPath, manifestPath };
}

export function checkVersionSync(rootDir = getRootDir()) {
  const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const expected = rootPkg.version;
  const mismatches = [];

  for (const rel of OWNED_MANIFESTS) {
    const full = path.join(rootDir, rel);
    const pkg = JSON.parse(fs.readFileSync(full, 'utf8'));
    if (pkg.version !== expected) {
      mismatches.push({ file: rel, found: pkg.version, expected });
    }
  }
  return { ok: mismatches.length === 0, version: expected, mismatches };
}

export function syncVersions(rootDir = getRootDir()) {
  const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const targetVersion = rootPkg.version;
  const updated = [];

  for (const rel of OWNED_MANIFESTS) {
    const full = path.join(rootDir, rel);
    const pkg = JSON.parse(fs.readFileSync(full, 'utf8'));
    if (pkg.version !== targetVersion) {
      pkg.version = targetVersion;
      atomicWriteFileSync(full, `${JSON.stringify(pkg, null, 2)}\n`);
      updated.push(rel);
    }
  }
  return { version: targetVersion, updated };
}

export function buildReleaseManifest(rootDir = getRootDir(), outRel = 'dist/release-manifest.json') {
  const version = getKitVersion({ fresh: true });
  const readPkgVersion = (rel) => JSON.parse(fs.readFileSync(path.join(rootDir, rel), 'utf8')).version;

  const assets = RELEASE_ASSETS.map((rel) => {
    const full = path.join(rootDir, rel);
    return {
      path: rel,
      bytes: fs.statSync(full).size,
      sha256: sha256File(full),
    };
  });

  const manifest = {
    name: 'agy-kit',
    version,
    generatedAt: new Date().toISOString(),
    packages: {
      shared: readPkgVersion('packages/shared/package.json'),
      cli: readPkgVersion('packages/cli/package.json'),
      plugin: readPkgVersion('packages/plugin/package.json'),
      patcher: readPkgVersion('packages/patcher/package.json'),
      gateway: readPkgVersion('packages/gateway/package.json'),
    },
    assets,
  };

  const outPath = path.resolve(rootDir, outRel);
  atomicWriteFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return { outPath, manifest };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = new Set(process.argv.slice(2));
  if (args.has('--sync-version')) {
    const res = syncVersions();
    console.log(`Synced agy-kit v${res.version} (${res.updated.length} file(s) updated)`);
  } else if (args.has('--package')) {
    const res = packageReleaseArchives();
    console.log(`Packaged agy-kit ${res.tag} (${res.assets.length} asset(s) + SHA256SUMS.txt) -> ${res.outDir}`);
  } else if (args.has('--manifest')) {
    const check = checkVersionSync();
    if (!check.ok) {
      console.error('Version mismatch detected:', JSON.stringify(check.mismatches));
      process.exitCode = 1;
    } else {
      const { outPath, manifest } = buildReleaseManifest();
      console.log(`Wrote release manifest for agy-kit v${manifest.version} -> ${outPath}`);
    }
  } else {
    const check = checkVersionSync();
    if (!check.ok) {
      console.error('Version mismatch detected:', JSON.stringify(check.mismatches));
      process.exitCode = 1;
    } else {
      console.log(`Version check OK: agy-kit v${check.version}`);
    }
  }
}
