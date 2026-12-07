#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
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

function sha256File(filePath) {
  const hash = createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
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
