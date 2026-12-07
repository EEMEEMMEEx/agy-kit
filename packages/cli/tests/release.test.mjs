import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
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
    assert.doesNotMatch(tarEntries, /(^|\/)node_modules\//);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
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
