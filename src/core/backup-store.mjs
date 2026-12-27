import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertWithinRoot,
  atomicWriteFileSync,
  fsyncDirSafe,
  renameWithRetry,
  sha256File,
  walkTreeManifest,
} from './atomic-fs.mjs';
import { assertSafeId } from './state-layout.mjs';
import { BACKUP_MANIFEST_SCHEMA_VERSION, PRODUCT_NAME } from './version.mjs';

export const SNAPSHOT_MANIFEST_FILE = 'manifest.json';

function copyManifestFiles(sourceRoot, stagingRoot, entries) {
  for (const entry of entries) {
    const src = assertWithinRoot(sourceRoot, path.join(sourceRoot, entry.path));
    const dst = assertWithinRoot(stagingRoot, path.join(stagingRoot, entry.path));
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    if (process.platform !== 'win32') {
      try { fs.chmodSync(dst, entry.mode); } catch {}
    }
    const copiedHash = sha256File(dst);
    if (copiedHash !== entry.sha256) {
      const err = new Error(`SNAPSHOT_COPY_MISMATCH: Hash mismatch for "${entry.path}"`);
      err.code = 'SNAPSHOT_COPY_MISMATCH';
      throw err;
    }
  }
}

export function verifySnapshot(snapshotDir) {
  const resolved = path.resolve(snapshotDir);
  const manifestPath = path.join(resolved, SNAPSHOT_MANIFEST_FILE);
  if (!fs.existsSync(manifestPath)) {
    return { ok: false, code: 'MANIFEST_MISSING', errors: [`Missing ${SNAPSHOT_MANIFEST_FILE}`], manifest: null };
  }
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    return { ok: false, code: 'MANIFEST_CORRUPT', errors: [err.message], manifest: null };
  }
  if (manifest?.schema !== BACKUP_MANIFEST_SCHEMA_VERSION || !Array.isArray(manifest.entries)) {
    return { ok: false, code: 'MANIFEST_INVALID', errors: ['Unsupported snapshot manifest schema'], manifest };
  }
  const dataRoot = path.join(resolved, 'files');
  if (!fs.existsSync(dataRoot)) {
    return { ok: false, code: 'DATA_MISSING', errors: ['Snapshot files directory missing'], manifest };
  }
  const actual = walkTreeManifest(dataRoot, { refuseSymlinks: true });
  const errors = [];
  if (actual.treeHash !== manifest.treeHash) {
    errors.push(`treeHash mismatch: expected ${manifest.treeHash}, got ${actual.treeHash}`);
  }
  if (actual.fileCount !== manifest.fileCount) {
    errors.push(`fileCount mismatch: expected ${manifest.fileCount}, got ${actual.fileCount}`);
  }
  return { ok: errors.length === 0, code: errors.length === 0 ? null : 'CHECKSUM_MISMATCH', errors, manifest };
}

export function createSnapshot(sourceDir, backupRoot, { id, kind = 'generic', meta = {} } = {}) {
  const safeId = assertSafeId(id || randomUUID(), 'snapshot id');
  const resolvedBackupRoot = path.resolve(backupRoot);
  fs.mkdirSync(resolvedBackupRoot, { recursive: true });
  const targetDir = assertWithinRoot(resolvedBackupRoot, path.join(resolvedBackupRoot, safeId));

  const sourceManifest = walkTreeManifest(sourceDir, { refuseSymlinks: true });

  if (fs.existsSync(targetDir)) {
    const existing = verifySnapshot(targetDir);
    if (existing.ok && existing.manifest.treeHash === sourceManifest.treeHash) {
      return { ok: true, id: safeId, snapshotDir: targetDir, deduplicated: true, manifest: existing.manifest };
    }
    const err = new Error(`BACKUP_CONFLICT: Destination snapshot "${safeId}" already exists with different content`);
    err.code = 'BACKUP_CONFLICT';
    throw err;
  }

  const stagingDir = path.join(resolvedBackupRoot, `.stage-${safeId}-${randomUUID()}`);
  const stagingFilesDir = path.join(stagingDir, 'files');
  fs.mkdirSync(stagingFilesDir, { recursive: true });

  try {
    copyManifestFiles(sourceManifest.root, stagingFilesDir, sourceManifest.entries);
    const stagedCheck = walkTreeManifest(stagingFilesDir, { refuseSymlinks: true });
    if (stagedCheck.treeHash !== sourceManifest.treeHash) {
      const err = new Error('SNAPSHOT_VERIFY_FAILED: Staged snapshot treeHash mismatch');
      err.code = 'SNAPSHOT_VERIFY_FAILED';
      throw err;
    }

    const manifest = {
      schema: BACKUP_MANIFEST_SCHEMA_VERSION,
      product: PRODUCT_NAME,
      id: safeId,
      kind,
      createdAt: new Date().toISOString(),
      fileCount: sourceManifest.fileCount,
      totalBytes: sourceManifest.totalBytes,
      treeHash: sourceManifest.treeHash,
      entries: sourceManifest.entries.map(({ path: p, size, mode, sha256 }) => ({ path: p, size, mode, sha256 })),
      meta,
    };
    atomicWriteFileSync(path.join(stagingDir, SNAPSHOT_MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
    renameWithRetry(stagingDir, targetDir);
    fsyncDirSafe(resolvedBackupRoot);
    return { ok: true, id: safeId, snapshotDir: targetDir, deduplicated: false, manifest };
  } catch (error) {
    try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch {}
    throw error;
  }
}

export function listSnapshots(backupRoot) {
  const resolved = path.resolve(backupRoot);
  if (!fs.existsSync(resolved)) return [];
  return fs
    .readdirSync(resolved)
    .filter((name) => !name.startsWith('.stage-'))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => {
      const snapshotDir = path.join(resolved, name);
      const stat = fs.lstatSync(snapshotDir);
      if (!stat.isDirectory()) return null;
      const check = verifySnapshot(snapshotDir);
      return { id: name, snapshotDir, ok: check.ok, code: check.code, manifest: check.manifest };
    })
    .filter(Boolean);
}
