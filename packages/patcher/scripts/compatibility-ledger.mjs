// Local compatibility ledger for standalone Antigravity versions verified on this machine.
// Stored under <stateHome>/compatibility-ledger.json (outside the app directory).
// Never relaxes anchored AST preflight or self-test gates: it only records and reports verdicts.
import fs from 'node:fs';
import path from 'node:path';
import { renameWithRetry, acquireFileLock } from './lib/fs-resilience.mjs';

export const LEDGER_FILE = 'compatibility-ledger.json';
export const LEDGER_SCHEMA = 1;
export const MAX_LEDGER_ENTRIES = 50;

const VALID_VERDICTS = new Set(['verified-local', 'failed-local', 'pending']);

function emptyLedger() {
  return { schema: LEDGER_SCHEMA, entries: {} };
}

export function ledgerPath(stateRoot) {
  return path.join(path.resolve(stateRoot), LEDGER_FILE);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sanitizeString(value, max = 200) {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[\x00-\x1f\x7f]/g, '').trim();
  return cleaned ? cleaned.slice(0, max) : null;
}

function sanitizeStringArray(value, maxItems = 50) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    const cleaned = sanitizeString(item, 160);
    if (cleaned) out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

function sanitizeEntry(versionKey, raw) {
  if (!isPlainObject(raw)) return null;
  const version = sanitizeString(raw.version || versionKey, 64);
  if (!version) return null;
  const verdict = VALID_VERDICTS.has(raw.verdict) ? raw.verdict : 'pending';
  const entry = {
    version,
    layoutId: sanitizeString(raw.layoutId, 80),
    archiveSha256: sanitizeString(raw.archiveSha256, 128),
    patchedArchiveSha256: sanitizeString(raw.patchedArchiveSha256, 128),
    agyKitVersion: sanitizeString(raw.agyKitVersion, 64),
    firstSeen: sanitizeString(raw.firstSeen, 64) || new Date(0).toISOString(),
    lastChecked: sanitizeString(raw.lastChecked, 64) || new Date(0).toISOString(),
    verdict,
    source: sanitizeString(raw.source, 40) || 'reapply',
    anchors: sanitizeString(raw.anchors, 80) || 'unknown',
  };
  if (isPlainObject(raw.selfTest)) {
    entry.selfTest = {
      passed: Number.isSafeInteger(raw.selfTest.passed) && raw.selfTest.passed >= 0 ? raw.selfTest.passed : 0,
      failed: Number.isSafeInteger(raw.selfTest.failed) && raw.selfTest.failed >= 0 ? raw.selfTest.failed : 0,
      warned: Number.isSafeInteger(raw.selfTest.warned) && raw.selfTest.warned >= 0 ? raw.selfTest.warned : 0,
      failedIds: sanitizeStringArray(raw.selfTest.failedIds),
    };
  }
  if (isPlainObject(raw.sidebarStatic)) {
    entry.sidebarStatic = {
      passed: Number.isSafeInteger(raw.sidebarStatic.passed) && raw.sidebarStatic.passed >= 0 ? raw.sidebarStatic.passed : 0,
      total: Number.isSafeInteger(raw.sidebarStatic.total) && raw.sidebarStatic.total >= 0 ? raw.sidebarStatic.total : 0,
      missing: sanitizeStringArray(raw.sidebarStatic.missing, 16),
      archiveOk: Boolean(raw.sidebarStatic.archiveOk),
      pluginOk: Boolean(raw.sidebarStatic.pluginOk),
    };
  }
  return entry;
}

/**
 * Read the local compatibility ledger. Missing, corrupt, or invalid files return an
 * empty ledger plus a warning so reading never blocks reapply or doctor.
 */
export function readLedger(stateRoot) {
  const file = ledgerPath(stateRoot);
  if (!fs.existsSync(file)) return { ledger: emptyLedger(), path: file, warning: null };
  try {
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      return { ledger: emptyLedger(), path: file, warning: `Ignoring non-regular compatibility ledger at ${file}` };
    }
    const rawText = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(rawText);
    if (!isPlainObject(parsed) || parsed.schema !== LEDGER_SCHEMA || !isPlainObject(parsed.entries)) {
      return { ledger: emptyLedger(), path: file, warning: `Unrecognized compatibility ledger schema at ${file}; starting fresh on next record.` };
    }
    const entries = {};
    for (const [key, value] of Object.entries(parsed.entries)) {
      const clean = sanitizeEntry(key, value);
      if (clean) entries[clean.version] = clean;
    }
    return { ledger: { schema: LEDGER_SCHEMA, entries }, path: file, warning: null };
  } catch (error) {
    return {
      ledger: emptyLedger(),
      path: file,
      warning: `Could not read compatibility ledger at ${file}: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

function pruneLedger(entries) {
  const keys = Object.keys(entries);
  if (keys.length <= MAX_LEDGER_ENTRIES) return entries;
  const sorted = keys.sort((a, b) => String(entries[b].lastChecked || '').localeCompare(String(entries[a].lastChecked || '')));
  const kept = {};
  for (const key of sorted.slice(0, MAX_LEDGER_ENTRIES)) kept[key] = entries[key];
  return kept;
}

function writeAtomic(file, data) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`);
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    renameWithRetry(tmp, file);
  } finally {
    if (fs.existsSync(tmp)) {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        // best-effort cleanup
      }
    }
  }
}

/**
 * Record or update one version verdict atomically under a short ledger lock.
 * Never throws on write errors when `bestEffort` is true (default).
 */
export function recordVerdict(stateRoot, input, options = {}) {
  const bestEffort = options.bestEffort !== false;
  const file = ledgerPath(stateRoot);
  const lockFile = path.join(path.dirname(file), 'compatibility-ledger.lock');
  const now = options.now || new Date().toISOString();
  const version = sanitizeString(input?.version, 64);
  if (!version) return { ok: false, path: file, error: 'Missing version' };

  let lockHandle = null;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    lockHandle = acquireFileLock(lockFile, {
      purpose: 'compatibility-ledger',
      onSymlink: () => {
        throw new Error(`Refusing symlink lock file: ${lockFile}`);
      },
      onBusy: () => {
        throw new Error(`Compatibility ledger lock is busy: ${lockFile}`);
      },
    });
    const { ledger } = readLedger(stateRoot);
    const previous = ledger.entries[version] || null;
    // Never overwrite a real verified/failed verdict with a mere 'pending' status (e.g. blocked run).
    const nextVerdict =
      input.verdict === 'pending' && previous && previous.verdict !== 'pending'
        ? previous.verdict
        : VALID_VERDICTS.has(input.verdict)
          ? input.verdict
          : 'pending';
    const merged = sanitizeEntry(version, {
      ...(previous || {}),
      ...input,
      version,
      verdict: nextVerdict,
      archiveSha256: input.archiveSha256 ?? previous?.archiveSha256 ?? null,
      patchedArchiveSha256: input.patchedArchiveSha256 ?? previous?.patchedArchiveSha256 ?? null,
      firstSeen: previous?.firstSeen || now,
      lastChecked: now,
    });
    if (merged) {
      ledger.entries[version] = merged;
      ledger.entries = pruneLedger(ledger.entries);
    }
    writeAtomic(file, ledger);
    return { ok: true, path: file, entry: merged };
  } catch (error) {
    if (!bestEffort) throw error;
    return { ok: false, path: file, error: error instanceof Error ? error.message : String(error) };
  } finally {
    if (lockHandle) {
      try {
        lockHandle.close();
        lockHandle.release();
      } catch {
        // ignore unlock errors
      }
    }
  }
}

/**
 * Look up a local ledger verdict for `version`.
 * If `archiveSha256` is supplied and differs from the recorded hash for a verified-local
 * entry, returns `{ entry, stale: true }` so same-version byte changes invalidate trust.
 */
export function lookupVerdict(ledger, version, archiveSha256 = null) {
  const normalized = sanitizeString(version, 64);
  if (!ledger || !isPlainObject(ledger.entries) || !normalized) return null;
  const entry = ledger.entries[normalized];
  if (!entry) return null;
  const hash = sanitizeString(archiveSha256, 128);
  const hashMismatch = Boolean(hash && entry.archiveSha256 && hash !== entry.archiveSha256);
  if (entry.verdict === 'verified-local' && hashMismatch) {
    return { entry, stale: true };
  }
  return { entry, stale: false };
}

export function summarizeSelfTest(report) {
  const checks = Array.isArray(report?.checks) ? report.checks : [];
  const passed = checks.filter((c) => c.status === 'pass').length;
  const failed = checks.filter((c) => c.status === 'fail');
  const warned = checks.filter((c) => c.status === 'warn').length;
  return {
    passed,
    failed: failed.length,
    warned,
    failedIds: failed.map((c) => c.id),
  };
}

export function exportLedgerEntry(ledger, version = null) {
  if (!ledger || !isPlainObject(ledger.entries)) return { schema: LEDGER_SCHEMA, entries: {} };
  if (!version) return { schema: LEDGER_SCHEMA, entries: ledger.entries };
  const entry = ledger.entries[String(version).trim()];
  return {
    schema: LEDGER_SCHEMA,
    entries: entry ? { [entry.version]: entry } : {},
  };
}

export function formatLedgerEntry(entry) {
  if (!entry) return 'no local verification record';
  const st = entry.selfTest ? `${entry.selfTest.passed} passed / ${entry.selfTest.failed} failed` : 'n/a';
  const sb = entry.sidebarStatic ? `${entry.sidebarStatic.passed}/${entry.sidebarStatic.total}` : 'n/a';
  const hash = entry.archiveSha256 ? entry.archiveSha256.slice(0, 12) : 'unknown';
  return `${entry.version} [${entry.verdict}] sha=${hash} self-test=${st} sidebar=${sb} last=${entry.lastChecked}`;
}
