import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const RETRYABLE_FS_CODES = new Set(['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY']);
const IGNORABLE_DIR_FSYNC_CODES = new Set(['EINVAL', 'EBADF', 'EPERM', 'EACCES', 'EISDIR', 'ENOSYS']);
const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));

export const DEFAULT_DISK_HEADROOM_RATIO = 0.25;
export const DEFAULT_DISK_RESERVE_BYTES = 64 * 1024 * 1024;

function sleepSync(ms) {
  if (ms > 0) Atomics.wait(SLEEP_BUFFER, 0, 0, ms);
}

export function renameWithRetry(src, dst, { maxAttempts = 6, baseDelayMs = 40 } = {}) {
  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      fs.renameSync(src, dst);
      return;
    } catch (error) {
      lastError = error;
      if (!RETRYABLE_FS_CODES.has(error?.code) || attempt === maxAttempts) throw error;
      sleepSync(baseDelayMs * attempt);
    }
  }
  if (lastError) throw lastError;
}

export function fsyncDirSafe(dirPath) {
  let fd;
  try {
    fd = fs.openSync(dirPath, 'r');
    fs.fsyncSync(fd);
    return true;
  } catch (error) {
    if (IGNORABLE_DIR_FSYNC_CODES.has(error?.code)) return false;
    throw error;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close errors after fsync attempt.
      }
    }
  }
}

export function atomicWriteFileSync(
  targetPath,
  content,
  { encoding = 'utf8', mode, fsync = true, syncDir = true } = {},
) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(targetPath)}.${process.pid}.${randomUUID()}.tmp`);
  let fd;
  try {
    fd = fs.openSync(tmpPath, 'wx', mode);
    if (typeof content === 'string') {
      fs.writeFileSync(fd, content, { encoding });
    } else {
      fs.writeFileSync(fd, content);
    }
    if (fsync) fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    renameWithRetry(tmpPath, targetPath);
    if (syncDir) fsyncDirSafe(dir);
  } catch (error) {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch {}
    }
    try { fs.rmSync(tmpPath, { force: true }); } catch {}
    throw error;
  }
}

export function assertWithinRoot(rootDir, targetPath) {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    const err = new Error(`PATH_TRAVERSAL: "${targetPath}" escapes root "${rootDir}"`);
    err.code = 'PATH_TRAVERSAL';
    throw err;
  }
  return resolvedTarget;
}

export function sha256Buffer(data) {
  return createHash('sha256').update(data).digest('hex');
}

export function sha256File(filePath) {
  const hash = createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const chunk = Buffer.allocUnsafe(64 * 1024);
    while (true) {
      const read = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (read === 0) break;
      hash.update(read === chunk.length ? chunk : chunk.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

export function walkTreeManifest(rootDir, { refuseSymlinks = true } = {}) {
  const resolvedRoot = path.resolve(rootDir);
  const entries = [];
  let totalBytes = 0;

  const visit = (currentDir, relPrefix) => {
    const names = fs.readdirSync(currentDir).sort((a, b) => a.localeCompare(b));
    for (const name of names) {
      const fullPath = path.join(currentDir, name);
      const relPath = relPrefix ? `${relPrefix}/${name}` : name;
      const stat = fs.lstatSync(fullPath);
      if (stat.isSymbolicLink()) {
        if (refuseSymlinks) {
          const err = new Error(`SYMLINK_REFUSED: Refusing symbolic link "${fullPath}"`);
          err.code = 'SYMLINK_REFUSED';
          throw err;
        }
        continue;
      }
      assertWithinRoot(resolvedRoot, fullPath);
      if (stat.isDirectory()) {
        visit(fullPath, relPath);
      } else if (stat.isFile()) {
        const sha256 = sha256File(fullPath);
        totalBytes += stat.size;
        entries.push({
          path: relPath,
          size: stat.size,
          mtimeMs: Math.trunc(stat.mtimeMs),
          mode: stat.mode & 0o777,
          sha256,
        });
      }
    }
  };

  visit(resolvedRoot, '');
  const treeHash = sha256Buffer(
    JSON.stringify(entries.map(({ path: p, size, sha256 }) => [p, size, sha256])),
  );
  return { root: resolvedRoot, entries, fileCount: entries.length, totalBytes, treeHash };
}

function findExistingAncestor(targetPath) {
  let current = path.resolve(targetPath);
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return current;
}

export function checkDiskSpace(
  requirements,
  {
    headroomRatio = DEFAULT_DISK_HEADROOM_RATIO,
    reserveBytes = DEFAULT_DISK_RESERVE_BYTES,
    statfs = fs.statfsSync,
  } = {},
) {
  const results = [];
  for (const req of requirements) {
    const targetDir = findExistingAncestor(req.path);
    const estimated = Math.max(0, Number(req.bytes) || 0);
    const requiredBytes = Math.ceil(estimated * (1 + headroomRatio)) + reserveBytes;
    const stats = statfs(targetDir);
    const blockSize = Number(stats.bsize || stats.frsize || 4096);
    const availableBytes = Number(stats.bavail ?? stats.bfree ?? 0) * blockSize;
    const ok = availableBytes >= requiredBytes;
    results.push({ path: req.path, checkedDir: targetDir, estimatedBytes: estimated, requiredBytes, availableBytes, ok });
    if (!ok) {
      const err = new Error(
        `INSUFFICIENT_DISK_SPACE: Need ${requiredBytes} bytes at ${targetDir}, only ${availableBytes} bytes available`,
      );
      err.code = 'INSUFFICIENT_DISK_SPACE';
      err.details = results;
      throw err;
    }
  }
  return { ok: true, checks: results };
}
