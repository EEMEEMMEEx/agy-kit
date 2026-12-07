// Shared filesystem resilience helpers: retryable atomic rename and stale-safe lock files.
import fs from 'node:fs';

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms) {
  if (ms > 0) Atomics.wait(SLEEP_BUFFER, 0, 0, ms);
}

/**
 * Rename with bounded synchronous retries for transient Windows AV/indexer locks (EPERM/EBUSY/EACCES).
 * Preserves synchronous semantics for transactional swaps and rollbacks.
 */
export function renameWithRetry(source, target, options = {}) {
  const {
    rename = fs.renameSync,
    maxAttempts = 6,
    baseDelayMs = 25,
    platform = process.platform,
  } = options;
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      rename(source, target);
      return;
    } catch (error) {
      lastError = error;
      const retryable = platform === 'win32' && RETRYABLE_RENAME_CODES.has(error?.code);
      if (!retryable || attempt >= maxAttempts) throw error;
      sleepSync(baseDelayMs * attempt);
    }
  }
  throw lastError;
}

function parseLockPid(raw) {
  const trimmed = String(raw || '').trim();
  const match = /^(?:pid=)?(\d+)$/.exec(trimmed);
  if (!match) return null;
  const pid = Number(match[1]);
  return Number.isInteger(pid) && pid >= 1 ? pid : null;
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error?.code === 'ESRCH') return false;
    return true;
  }
}

/**
 * Acquire an exclusive lock file (`wx`) with safe stale-PID and aged 0-byte/corrupt recovery.
 * Freshly created empty/malformed locks (age < staleGraceMs) are treated as active to avoid
 * racing a concurrent process between openSync('wx') and writeFileSync(pid).
 */
export function acquireFileLock(lockPath, options = {}) {
  const {
    mode = 0o600,
    formatPid = (pid) => `pid=${pid}\n`,
    staleGraceMs = 30_000,
    now = () => Date.now(),
    isAlive = isPidAlive,
    onBusy,
    onInvalid,
    onSymlink,
  } = options;

  const content = formatPid(process.pid);

  const tryCreate = () => {
    const fd = fs.openSync(lockPath, 'wx', mode);
    try {
      fs.writeFileSync(fd, content);
    } catch (error) {
      try { fs.closeSync(fd); } catch {}
      try { fs.unlinkSync(lockPath); } catch {}
      throw error;
    }
    return fd;
  };

  let fd;
  try {
    fd = tryCreate();
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
    let stat;
    try {
      stat = fs.lstatSync(lockPath);
    } catch (statError) {
      if (statError?.code === 'ENOENT') {
        fd = tryCreate();
      } else {
        throw statError;
      }
    }
    if (fd === undefined) {
      if (stat.isSymbolicLink()) {
        if (onSymlink) onSymlink(lockPath);
        throw new Error(`Refusing symbolic link lock: ${lockPath}`);
      }
      let raw = '';
      try {
        raw = fs.readFileSync(lockPath, 'utf8').slice(0, 256);
      } catch (readError) {
        if (readError?.code === 'ENOENT') {
          fd = tryCreate();
        } else {
          throw readError;
        }
      }
      if (fd === undefined) {
        const pid = parseLockPid(raw);
        if (pid !== null) {
          if (isAlive(pid)) {
            if (onBusy) onBusy(lockPath, pid);
            throw new Error(`Lock is held by active process ${pid}: ${lockPath}`);
          }
          try { fs.unlinkSync(lockPath); } catch (e) { if (e?.code !== 'ENOENT') throw e; }
          try {
            fd = tryCreate();
          } catch (retryError) {
            if (retryError?.code === 'EEXIST') {
              if (onBusy) onBusy(lockPath, null);
              throw new Error(`Lock is held by another process: ${lockPath}`);
            }
            throw retryError;
          }
        } else {
          const ageMs = now() - stat.mtimeMs;
          if (ageMs >= staleGraceMs) {
            try { fs.unlinkSync(lockPath); } catch (e) { if (e?.code !== 'ENOENT') throw e; }
            try {
              fd = tryCreate();
            } catch (retryError) {
              if (retryError?.code === 'EEXIST') {
                if (onBusy) onBusy(lockPath, null);
                throw new Error(`Lock is held by another process: ${lockPath}`);
              }
              throw retryError;
            }
          } else {
            if (onInvalid) onInvalid(lockPath, raw);
            if (onBusy) onBusy(lockPath, null);
            throw new Error(`Invalid or active lock: ${lockPath}`);
          }
        }
      }
    }
  }

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    try { fs.closeSync(fd); } catch {}
  };

  const release = () => {
    close();
    try {
      const current = fs.readFileSync(lockPath, 'utf8').slice(0, 256);
      if (current === content || parseLockPid(current) === process.pid) {
        fs.unlinkSync(lockPath);
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  };

  return { fd, close, release };
}
