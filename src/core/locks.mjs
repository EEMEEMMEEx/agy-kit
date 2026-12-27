import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_STALE_MS = 15 * 60 * 1000;
const DEFAULT_UNREADABLE_GRACE_MS = 5000;
const STALE_RENAME_BUSY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

function parseLockRecord(raw) {
  const data = JSON.parse(raw);
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const pid = Number(data.pid);
  const createdAt = Number(data.createdAt);
  if (!Number.isInteger(pid) || pid <= 0 || !Number.isFinite(createdAt) || createdAt <= 0) return null;
  return { pid, createdAt, purpose: typeof data.purpose === 'string' ? data.purpose : '' };
}

export function isLockActive(lockPath, { staleMs = DEFAULT_STALE_MS } = {}) {
  try {
    const stat = fs.lstatSync(lockPath);
    if (stat.isSymbolicLink()) return false;
    const record = parseLockRecord(fs.readFileSync(lockPath, 'utf8'));
    if (!record) return false;
    if (Date.now() - record.createdAt > staleMs) return false;
    return isProcessAlive(record.pid);
  } catch {
    return false;
  }
}

function inspectLockState(lockPath, staleMs, unreadableGraceMs) {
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
    const err = new Error(`LOCK_SYMLINK: Refusing symbolic link lock ${lockPath}`);
    err.code = 'LOCK_SYMLINK';
    throw err;
  }
  let raw = '';
  try {
    raw = fs.readFileSync(lockPath, 'utf8');
  } catch (err) {
    if (err?.code === 'ENOENT') return { state: 'missing' };
    return Date.now() - stat.mtimeMs < graceMs ? { state: 'active' } : { state: 'stale' };
  }
  try {
    const record = parseLockRecord(raw);
    if (record) {
      if (Date.now() - record.createdAt <= staleMs && isProcessAlive(record.pid)) {
        return { state: 'active' };
      }
      return { state: 'stale' };
    }
  } catch {
    // Fall through to unreadable grace window.
  }
  return Date.now() - stat.mtimeMs < graceMs ? { state: 'active' } : { state: 'stale' };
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
    }
  } finally {
    try { fs.rmSync(tmpPath, { force: true }); } catch {}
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
  try { fs.rmSync(tombPath, { force: true }); } catch {}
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
          if (fs.readFileSync(recoverPath, 'utf8') === recoverPayload) {
            fs.rmSync(recoverPath, { force: true });
          }
        } catch {}
      };
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      const status = inspectLockState(recoverPath, recoverStaleMs, unreadableGraceMs);
      if (status.state === 'missing') continue;
      if (status.state === 'stale' && attempt === 0) {
        if (breakStaleLockAtomically(recoverPath) !== 'busy') continue;
      }
      return null;
    }
  }
  return null;
}

function lockBusyError(lockPath) {
  const err = new Error(`LOCK_BUSY: Another agy-kit operation holds ${lockPath}`);
  err.code = 'LOCK_BUSY';
  return err;
}

function makeLockHandle(lockPath, payload) {
  let released = false;
  return {
    lockPath,
    release() {
      if (released) return;
      released = true;
      try {
        if (fs.readFileSync(lockPath, 'utf8') === payload) {
          fs.rmSync(lockPath, { force: true });
        }
      } catch {}
    },
  };
}

export function acquireLock(
  lockPath,
  {
    purpose = 'agy-kit',
    staleMs = DEFAULT_STALE_MS,
    unreadableGraceMs = Math.min(staleMs, DEFAULT_UNREADABLE_GRACE_MS),
  } = {},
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
  } catch (err) {
    if (err?.code !== 'EEXIST') throw err;
  }

  const releaseRecover = acquireRecoveryMutex(lockPath, staleMs, unreadableGraceMs);
  if (!releaseRecover) throw lockBusyError(lockPath);

  try {
    const status = inspectLockState(lockPath, staleMs, unreadableGraceMs);
    if (status.state === 'active') throw lockBusyError(lockPath);
    if (status.state === 'stale' && breakStaleLockAtomically(lockPath) === 'busy') {
      throw lockBusyError(lockPath);
    }
    try {
      writeLockExclusively(lockPath, payload);
      return makeLockHandle(lockPath, payload);
    } catch (retryErr) {
      if (retryErr?.code === 'EEXIST') throw lockBusyError(lockPath);
      throw retryErr;
    }
  } finally {
    releaseRecover();
  }
}

export async function withLock(lockPath, fn, options) {
  const handle = acquireLock(lockPath, options);
  try {
    return await fn(handle);
  } finally {
    handle.release();
  }
}
