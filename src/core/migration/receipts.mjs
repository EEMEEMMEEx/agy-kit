import fs from 'node:fs';
import { atomicWriteFileSync } from '../atomic-fs.mjs';
import { SENSITIVE_KEY_RE } from '../logging.mjs';
import { MIGRATION_RECEIPT_SCHEMA_VERSION, PRODUCT_NAME, getKitVersion } from '../version.mjs';
import { containsLegacyLiteral } from './legacy-vocabulary.mjs';

export const RECEIPT_PHASES = Object.freeze({
  PREPARED: 'prepared',
  COMMITTED: 'committed',
  COMPLETED: 'completed',
  ABORTED_ROLLED_BACK: 'aborted-rolled-back',
  ROLLBACK_PREPARED: 'rollback-prepared',
  ROLLBACK_COMMITTED: 'rollback-committed',
  ROLLED_BACK: 'rolled-back',
});

const VALID_PHASES = new Set(Object.values(RECEIPT_PHASES));

function assertNoSecrets(value, pathLabel = 'receipt') {
  if (typeof value === 'string') return;
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoSecrets(item, `${pathLabel}[${idx}]`));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      if (SENSITIVE_KEY_RE.test(key) && entry !== null && entry !== undefined && String(entry).trim() !== '') {
        const err = new Error(`RECEIPT_SECRET_FORBIDDEN: Secret field "${pathLabel}.${key}" cannot be persisted in migration receipt`);
        err.code = 'RECEIPT_SECRET_FORBIDDEN';
        throw err;
      }
      assertNoSecrets(entry, `${pathLabel}.${key}`);
    }
  }
}

export function assertCleanReceipt(receipt) {
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) {
    const err = new Error('RECEIPT_INVALID: Receipt must be an object');
    err.code = 'RECEIPT_INVALID';
    throw err;
  }
  if (receipt.schema !== MIGRATION_RECEIPT_SCHEMA_VERSION) {
    const err = new Error(`RECEIPT_INVALID: Unsupported schema ${String(receipt.schema)}`);
    err.code = 'RECEIPT_INVALID';
    throw err;
  }
  if (!VALID_PHASES.has(receipt.phase)) {
    const err = new Error(`RECEIPT_INVALID: Unknown phase "${String(receipt.phase)}"`);
    err.code = 'RECEIPT_INVALID';
    throw err;
  }
  if (containsLegacyLiteral(receipt)) {
    const err = new Error('RECEIPT_LEGACY_LITERAL: Migration receipt must use neutral identifiers only');
    err.code = 'RECEIPT_LEGACY_LITERAL';
    throw err;
  }
  assertNoSecrets(receipt);
}

export function createReceipt({
  migrationId,
  sourceKinds = [],
  rollbackSnapshotId = migrationId,
  hostState = 'unknown',
  sourceInventory = {},
  dbCutoverBaseline = null,
} = {}) {
  const now = new Date().toISOString();
  return {
    schema: MIGRATION_RECEIPT_SCHEMA_VERSION,
    product: PRODUCT_NAME,
    version: getKitVersion(),
    migrationId,
    rollbackSnapshotId,
    phase: RECEIPT_PHASES.PREPARED,
    createdAt: now,
    updatedAt: now,
    commitTimestamp: null,
    finalizedAt: null,
    sourceKinds: Array.from(new Set(sourceKinds)).sort(),
    hostState,
    sourceInventory,
    dbCutoverBaseline,
    journal: [],
    rollbackJournal: [],
    cleanupPending: [],
    cleanupBlocked: [],
    rollbackCleanupPending: [],
    rollbackCleanupBlocked: [],
  };
}

export function loadReceipt(receiptFile) {
  if (!fs.existsSync(receiptFile)) return null;
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(receiptFile, 'utf8'));
  } catch (cause) {
    const err = new Error(`RECEIPT_CORRUPT: Failed to parse ${receiptFile}: ${cause.message}`);
    err.code = 'RECEIPT_CORRUPT';
    throw err;
  }
  assertCleanReceipt(parsed);
  return parsed;
}

export function saveReceiptAtomic(receiptFile, receipt) {
  receipt.updatedAt = new Date().toISOString();
  assertCleanReceipt(receipt);
  atomicWriteFileSync(receiptFile, `${JSON.stringify(receipt, null, 2)}\n`, {
    mode: 0o600,
    fsync: true,
    syncDir: true,
  });
  return receipt;
}

export function beginJournalIntent(receiptFile, receipt, entry, journalKey = 'journal') {
  const record = {
    id: entry.id,
    component: entry.component,
    op: entry.op,
    targetDigest: entry.targetDigest || null,
    priorExisted: Boolean(entry.priorExisted),
    priorDigest: entry.priorDigest || null,
    undoRef: entry.undoRef || null,
    expectedDigest: entry.expectedDigest || null,
    status: 'intent',
    note: entry.note || '',
    ts: new Date().toISOString(),
  };
  if (!Array.isArray(receipt[journalKey])) receipt[journalKey] = [];
  const existingIdx = receipt[journalKey].findIndex((item) => item.id === record.id);
  if (existingIdx >= 0) receipt[journalKey][existingIdx] = record;
  else receipt[journalKey].push(record);
  saveReceiptAtomic(receiptFile, receipt);
  return record;
}

export function completeJournalIntent(
  receiptFile,
  receipt,
  id,
  { status = 'done', actualDigest = null, note = '', journalKey = 'journal' } = {},
) {
  const list = receipt[journalKey] || [];
  const record = list.find((item) => item.id === id);
  if (!record) {
    const err = new Error(`JOURNAL_ENTRY_MISSING: No journal entry "${id}" in ${journalKey}`);
    err.code = 'JOURNAL_ENTRY_MISSING';
    throw err;
  }
  record.status = status;
  if (actualDigest !== null) record.actualDigest = actualDigest;
  if (note) record.note = note;
  record.completedAt = new Date().toISOString();
  saveReceiptAtomic(receiptFile, receipt);
  return record;
}
