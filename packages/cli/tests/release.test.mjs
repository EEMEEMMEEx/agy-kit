import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildReleaseManifest, checkVersionSync } from '../../../scripts/release.mjs';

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
