// >>> rust-anything: fs-resilience-rs is on. `rust-anything disable ../../../native/fs-resilience-rs` removes this block.
// @ts-ignore
const __rustAnything_fs_resilience_rs = ((p) => p && p.env.RUST_ANYTHING_MODE !== 'old' && p.env.RUST_ANYTHING_UNIT_FS_RESILIENCE !== 'original' && (() => { try { const m = p.getBuiltinModule('node:module'); const at = p.getBuiltinModule('node:path').join(import.meta.dirname, "../../../native/fs-resilience-rs/index.cjs"); return m.createRequire(at)(at) } catch (e) { if (p.env.RUST_ANYTHING_MODE === 'new') throw e } })())(globalThis.process)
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

const DEFAULT_UNREADABLE_GRACE_MS = 5000;
const STALE_RENAME_BUSY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

function parseLockRecord(raw) {
  const data = JSON.parse(raw);
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const pid = Number(data.pid);
  const createdAt = Number(data.createdAt);
  if (!Number.isInteger(pid) || pid <= 0 || !Number.isFinite(createdAt) || createdAt <= 0) return null;
  return { pid, createdAt };
}

function isLockHeldOrWithinGrace(lockPath, staleMs, unreadableGraceMs) {
  const graceMs = Number.isFinite(unreadableGraceMs) && unreadableGraceMs >= 0
    ? unreadableGraceMs
    : DEFAULT_UNREADABLE_GRACE_MS;
  let stat;
  try {
    stat = fs.lstatSync(lockPath);
  } catch (err) {
    if (err?.code === 'ENOENT') return { state: 'missing' };
    throw err;
  }
  if (stat.isSymbolicLink()) {
    const symErr = new Error(`LOCK_SYMLINK: Refusing symbolic link lock ${lockPath}`);
    symErr.code = 'LOCK_SYMLINK';
    throw symErr;
  }
  let raw = '';
  try {
    raw = fs.readFileSync(lockPath, 'utf8');
  } catch (err) {
    if (err?.code === 'ENOENT') return { state: 'missing' };
    const ageMs = Date.now() - stat.mtimeMs;
    if (ageMs < graceMs) return { state: 'active' };
    return { state: 'stale' };
  }
  try {
    const record = parseLockRecord(raw);
    if (record) {
      const age = Date.now() - record.createdAt;
      if (age <= staleMs && isProcessAlive(record.pid)) return { state: 'active' };
      return { state: 'stale' };
    }
  } catch {
    // Fall through to unreadable grace window check.
  }
  const ageMs = Date.now() - stat.mtimeMs;
  if (ageMs < graceMs) return { state: 'active' };
  return { state: 'stale' };
}

function writeLockExclusively(lockPath, payload) {
  const dir = path.dirname(lockPath);
  const tmpPath = path.join(dir, `.${path.basename(lockPath)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(tmpPath, payload, { encoding: 'utf8', flag: 'wx' });
    try {
      fs.linkSync(tmpPath, lockPath);
      return;
    } catch (linkErr) {
      if (linkErr?.code === 'EEXIST') throw linkErr;
      // Filesystems without hard-link support fall back to O_CREAT|O_EXCL write.
    }
  } finally {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      // Ignore temp cleanup errors.
    }
  }

  const fd = fs.openSync(lockPath, 'wx');
  try {
    fs.writeFileSync(fd, payload, 'utf8');
  } catch (err) {
    try { fs.closeSync(fd); } catch {}
    try { fs.rmSync(lockPath, { force: true }); } catch {}
    throw err;
  }
  fs.closeSync(fd);
}

function breakStaleLockAtomically(lockPath) {
  const tombPath = `${lockPath}.${process.pid}.${randomUUID()}.stale`;
  try {
    fs.renameSync(lockPath, tombPath);
  } catch (err) {
    if (err?.code === 'ENOENT') return 'raced';
    if (STALE_RENAME_BUSY_CODES.has(err?.code)) return 'busy';
    throw err;
  }
  try {
    fs.rmSync(tombPath, { force: true });
  } catch {
    // Best-effort cleanup of renamed tomb file.
  }
  return 'broken';
}

function acquireRecoveryMutex(lockPath, staleMs, unreadableGraceMs) {
  const recoverPath = `${lockPath}.recover`;
  const recoverPayload = JSON.stringify({
    pid: process.pid,
    purpose: 'lock-recover',
    createdAt: Date.now(),
    nonce: randomUUID(),
  });
  const recoverStaleMs = Math.min(staleMs, DEFAULT_UNREADABLE_GRACE_MS);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeLockExclusively(recoverPath, recoverPayload);
      return () => {
        try {
          const current = fs.readFileSync(recoverPath, 'utf8');
          if (current === recoverPayload) fs.rmSync(recoverPath, { force: true });
        } catch {
          // Recovery lock already removed.
        }
      };
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      const recoverStatus = isLockHeldOrWithinGrace(recoverPath, recoverStaleMs, unreadableGraceMs);
      if (recoverStatus.state === 'missing') continue;
      if (recoverStatus.state === 'stale' && attempt === 0) {
        if (breakStaleLockAtomically(recoverPath) !== 'busy') continue;
      }
      return null;
    }
  }
  return null;
}

function makeLockHandle(lockPath, payload) {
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
}

export function acquireFileLock(
  lockPath,
  { purpose = 'agy-kit', staleMs = 15 * 60 * 1000, unreadableGraceMs = Math.min(staleMs, DEFAULT_UNREADABLE_GRACE_MS) } = {},
) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  const payload = JSON.stringify({
    pid: process.pid,
    purpose,
    createdAt: Date.now(),
    nonce: randomUUID(),
  });

  try {
    writeLockExclusively(lockPath, payload);
    return makeLockHandle(lockPath, payload);
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
  }

  // Serialize stale inspection and replacement behind a sidecar recovery mutex so
  // concurrent stale-breakers cannot rename a fresh lock created by another winner.
  const releaseRecover = acquireRecoveryMutex(lockPath, staleMs, unreadableGraceMs);
  if (!releaseRecover) {
    const busy = new Error(`LOCK_BUSY: Another agy-kit operation holds ${lockPath}`);
    busy.code = 'LOCK_BUSY';
    throw busy;
  }

  try {
    const status = isLockHeldOrWithinGrace(lockPath, staleMs, unreadableGraceMs);
    if (status.state === 'active') {
      const busy = new Error(`LOCK_BUSY: Another agy-kit operation holds ${lockPath}`);
      busy.code = 'LOCK_BUSY';
      throw busy;
    }
    if (status.state === 'stale') {
      const outcome = breakStaleLockAtomically(lockPath);
      if (outcome === 'busy') {
        const busy = new Error(`LOCK_BUSY: Another agy-kit operation holds ${lockPath}`);
        busy.code = 'LOCK_BUSY';
        throw busy;
      }
    }
    try {
      writeLockExclusively(lockPath, payload);
      return makeLockHandle(lockPath, payload);
    } catch (retryErr) {
      if (retryErr?.code !== 'EEXIST') throw retryErr;
      const busy = new Error(`LOCK_BUSY: Another agy-kit operation holds ${lockPath}`);
      busy.code = 'LOCK_BUSY';
      throw busy;
    }
  } finally {
    releaseRecover();
  }
}
