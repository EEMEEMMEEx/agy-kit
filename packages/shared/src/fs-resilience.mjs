// >>> rust-anything: fs-resilience-rs is on. `rust-anything disable ../../../rust/fs-resilience-rs` removes this block.
// @ts-ignore
const __rustAnything_fs_resilience_rs = ((p) => p && p.env.RUST_ANYTHING_MODE !== 'old' && p.env.RUST_ANYTHING_UNIT_FS_RESILIENCE !== 'original' && (() => { try { const m = p.getBuiltinModule('node:module'); const at = p.getBuiltinModule('node:path').join(import.meta.dirname, "../../../rust/fs-resilience-rs/index.cjs"); return m.createRequire(at)(at) } catch (e) { if (p.env.RUST_ANYTHING_MODE === 'new') throw e } })())(globalThis.process)
// @ts-ignore
if (__rustAnything_fs_resilience_rs) { isProcessAlive = __rustAnything_fs_resilience_rs.isProcessAlive; isLockActive = __rustAnything_fs_resilience_rs.isLockActive }
// <<< rust-anything: fs-resilience-rs
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const RETRYABLE_FS_CODES = new Set(['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY']);

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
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

export function atomicWriteFileSync(targetPath, content, { encoding = 'utf8', mode } = {}) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(targetPath)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    const opts = typeof content === 'string' ? { encoding, mode, flag: 'wx' } : { mode, flag: 'wx' };
    fs.writeFileSync(tmpPath, content, opts);
    renameWithRetry(tmpPath, targetPath);
  } catch (error) {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      // Ignore cleanup errors on failed temp write.
    }
    throw error;
  }
}

export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

export function isLockActive(lockPath, { staleMs = 15 * 60 * 1000 } = {}) {
  try {
    const raw = fs.readFileSync(lockPath, 'utf8');
    const data = JSON.parse(raw);
    const age = Date.now() - Number(data.createdAt || 0);
    if (age > staleMs) return false;
    return isProcessAlive(Number(data.pid));
  } catch {
    return false;
  }
}

export function acquireFileLock(lockPath, { purpose = 'agy-kit', staleMs = 15 * 60 * 1000 } = {}) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  const payload = JSON.stringify({
    pid: process.pid,
    purpose,
    createdAt: Date.now(),
    nonce: randomUUID(),
  });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      try {
        fs.writeFileSync(fd, payload, 'utf8');
      } finally {
        fs.closeSync(fd);
      }
      return {
        lockPath,
        release() {
          try {
            const current = fs.readFileSync(lockPath, 'utf8');
            if (current === payload) fs.rmSync(lockPath, { force: true });
          } catch {
            // Lock already removed or unreadable.
          }
        },
      };
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      if (attempt === 0 && !isLockActive(lockPath, { staleMs })) {
        fs.rmSync(lockPath, { force: true });
        continue;
      }
      const busy = new Error(`LOCK_BUSY: Another agy-kit operation holds ${lockPath}`);
      busy.code = 'LOCK_BUSY';
      throw busy;
    }
  }
  throw new Error(`LOCK_FAILED: Could not acquire ${lockPath}`);
}
