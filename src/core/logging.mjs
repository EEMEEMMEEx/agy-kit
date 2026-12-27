import fs from 'node:fs';
import path from 'node:path';
import { renameWithRetry } from './atomic-fs.mjs';

export const REDACTED = '[REDACTED]';
export const DEFAULT_MAX_LOG_BYTES = 25 * 1024 * 1024;
export const DEFAULT_MAX_LOG_FILES = 7;

export const SENSITIVE_KEY_RE =
  /^(api[_-]?key|token|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret|password|passwd|passphrase|authorization|x-api-key|x-goog-api-key|private[_-]?key|bearer|cookie|session[_-]?token|gateway[_-]?token)$/i;

const SECRET_VALUE_RE =
  /\b(sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|Bearer\s+[A-Za-z0-9._~+/=-]{12,})\b/g;

function redactString(value) {
  return value.replace(SECRET_VALUE_RE, (match) => {
    if (/^Bearer\s+/i.test(match)) return `Bearer ${REDACTED}`;
    return REDACTED;
  });
}

export function redactLogValue(value, depth = 0) {
  if (depth > 8) return '[TRUNCATED]';
  if (typeof value === 'string') return redactString(value);
  if (Array.isArray(value)) return value.map((item) => redactLogValue(item, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_RE.test(k) && v !== null && v !== undefined && String(v).trim() !== '') {
        out[k] = REDACTED;
      } else {
        out[k] = redactLogValue(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

function rotateIfNeeded(logFile, nextBytes, maxBytes, maxFiles) {
  let size = 0;
  try {
    size = fs.statSync(logFile).size;
  } catch {
    return;
  }
  if (size + nextBytes <= maxBytes) return;
  for (let i = maxFiles - 1; i >= 1; i -= 1) {
    const src = i === 1 ? logFile : `${logFile}.${i - 1}`;
    const dst = `${logFile}.${i}`;
    if (fs.existsSync(src)) {
      renameWithRetry(src, dst);
    }
  }
  if (maxFiles <= 1) {
    fs.rmSync(logFile, { force: true });
  }
}

export function createLogger({
  logFile,
  scope = 'core',
  maxBytes = DEFAULT_MAX_LOG_BYTES,
  maxFiles = DEFAULT_MAX_LOG_FILES,
} = {}) {
  if (!logFile) throw new Error('LOGGER_PATH_REQUIRED: logFile is required');

  const write = (level, event, msg = '', meta = undefined) => {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    const record = {
      ts: new Date().toISOString(),
      level,
      scope,
      event: String(event || 'log'),
      msg: redactString(String(msg || '')),
    };
    if (meta !== undefined) {
      record.meta = redactLogValue(meta);
    }
    const line = `${JSON.stringify(record)}\n`;
    const byteLen = Buffer.byteLength(line, 'utf8');
    rotateIfNeeded(logFile, byteLen, maxBytes, maxFiles);
    fs.appendFileSync(logFile, line, 'utf8');
    return record;
  };

  return {
    logFile,
    scope,
    debug: (event, msg, meta) => write('debug', event, msg, meta),
    info: (event, msg, meta) => write('info', event, msg, meta),
    warn: (event, msg, meta) => write('warn', event, msg, meta),
    error: (event, msg, meta) => write('error', event, msg, meta),
    child: (childScope) => createLogger({ logFile, scope: `${scope}:${childScope}`, maxBytes, maxFiles }),
  };
}

export function readLogTail(logFile, { scope = '', event = '', limit = 100 } = {}) {
  if (!fs.existsSync(logFile)) return [];
  const lines = fs.readFileSync(logFile, 'utf8').split(/\r?\n/).filter(Boolean);
  const out = [];
  for (let i = lines.length - 1; i >= 0 && out.length < limit; i -= 1) {
    try {
      const parsed = JSON.parse(lines[i]);
      if (scope && parsed.scope !== scope && !String(parsed.scope || '').startsWith(`${scope}:`)) continue;
      if (event && parsed.event !== event) continue;
      out.push(parsed);
    } catch {
      // Skip malformed partial lines without crashing diagnostics readers.
    }
  }
  return out.reverse();
}
