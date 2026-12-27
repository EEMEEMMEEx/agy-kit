import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sha256Buffer, sha256File } from '../atomic-fs.mjs';

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function escapeSqlString(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function encodeCell(value) {
  if (value === null || value === undefined) return 'N:0:';
  if (typeof value === 'bigint') {
    const s = value.toString();
    return `I:${Buffer.byteLength(s, 'utf8')}:${s}`;
  }
  if (typeof value === 'number') {
    if (Number.isInteger(value) && Number.isSafeInteger(value)) {
      const s = Object.is(value, -0) ? '-0' : String(value);
      return `I:${Buffer.byteLength(s, 'utf8')}:${s}`;
    }
    const s = Object.is(value, -0) ? '-0' : String(value);
    return `F:${Buffer.byteLength(s, 'utf8')}:${s}`;
  }
  if (value instanceof Uint8Array || Buffer.isBuffer(value)) {
    const buf = Buffer.from(value);
    return `B:${buf.length}:${buf.toString('hex')}`;
  }
  const str = String(value);
  return `T:${Buffer.byteLength(str, 'utf8')}:${str}`;
}

function encodeRow(columns, row) {
  return columns
    .map((col) => {
      const colEnc = `${Buffer.byteLength(col, 'utf8')}:${col}`;
      return `${colEnc}=${encodeCell(row[col])}`;
    })
    .join('|');
}

function listSqliteSidecars(dbPath) {
  return [dbPath, `${dbPath}-wal`, `${dbPath}-shm`];
}

export function removeSqliteGroupFiles(dbPath) {
  const removed = [];
  for (const filePath of listSqliteSidecars(dbPath)) {
    if (fs.existsSync(filePath)) {
      fs.rmSync(filePath, { force: true });
      removed.push(filePath);
    }
  }
  return removed;
}

export function fingerprintSqliteGroup(dbPath) {
  const files = {};
  for (const filePath of listSqliteSidecars(dbPath)) {
    const key = filePath === dbPath ? 'db' : filePath.endsWith('-wal') ? 'wal' : 'shm';
    if (!fs.existsSync(filePath)) {
      files[key] = null;
      continue;
    }
    const stat = fs.lstatSync(filePath);
    if (stat.isSymbolicLink()) {
      const err = new Error(`SYMLINK_REFUSED: SQLite path is a symlink: ${filePath}`);
      err.code = 'SYMLINK_REFUSED';
      throw err;
    }
    files[key] = {
      size: stat.size,
      mtimeMs: Math.trunc(stat.mtimeMs),
      sha256: sha256File(filePath),
    };
  }
  // Hash only durable SQLite state (db + non-empty wal bytes/sizes); -shm and
  // 0-byte -wal files are volatile coordination files SQLite creates on open.
  const durable = {
    db: files.db ? { size: files.db.size, sha256: files.db.sha256 } : null,
    wal: files.wal && files.wal.size > 0 ? { size: files.wal.size, sha256: files.wal.sha256 } : null,
  };
  const groupHash = sha256Buffer(JSON.stringify(durable));
  return { dbPath, files, groupHash };
}

function readTableCounts(conn) {
  const tables = conn
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((row) => String(row.name));
  const counts = {};
  for (const name of tables) {
    const row = conn.prepare(`SELECT COUNT(*) AS count FROM ${quoteIdent(name)}`).get();
    counts[name] = Number(row?.count ?? 0);
  }
  return counts;
}

export function computeLogicalDatabaseBaseline(dbPath) {
  const conn = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const schemaRows = conn
      .prepare(
        "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name",
      )
      .all()
      .map((r) => ({
        type: String(r.type || ''),
        name: String(r.name || ''),
        table: String(r.tbl_name || ''),
        sql: String(r.sql || '').replace(/\s+/g, ' ').trim(),
      }));
    const schemaDigest = sha256Buffer(JSON.stringify(schemaRows));

    const tableNames = schemaRows.filter((r) => r.type === 'table').map((r) => r.name);
    const tables = {};
    for (const tableName of tableNames) {
      const info = conn.prepare(`PRAGMA table_info(${quoteIdent(tableName)})`).all();
      const columns = info.map((c) => String(c.name)).sort((a, b) => a.localeCompare(b));
      const pkCols = info
        .filter((c) => Number(c.pk) > 0)
        .sort((a, b) => Number(a.pk) - Number(b.pk))
        .map((c) => String(c.name));

      const rawRows = conn.prepare(`SELECT * FROM ${quoteIdent(tableName)}`).all();
      const encodedRows = rawRows.map((row) => encodeRow(columns, row)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      const tableDigest = sha256Buffer(
        encodedRows.map((r) => `${Buffer.byteLength(r, 'utf8')}:${r}`).join('\n'),
      );

      let rowsByKey = null;
      let rowMultiset = null;
      if (pkCols.length > 0) {
        rowsByKey = {};
        for (const row of rawRows) {
          const pkKey = encodeRow(pkCols, row);
          const rowHash = sha256Buffer(encodeRow(columns, row));
          rowsByKey[pkKey] = rowHash;
        }
      } else {
        rowMultiset = {};
        for (const enc of encodedRows) {
          const rowHash = sha256Buffer(enc);
          rowMultiset[rowHash] = (rowMultiset[rowHash] || 0) + 1;
        }
      }

      tables[tableName] = {
        columns,
        pkCols,
        rowCount: rawRows.length,
        tableDigest,
        rowsByKey,
        rowMultiset,
      };
    }

    const databaseDigest = sha256Buffer(
      JSON.stringify({
        schemaDigest,
        tables: Object.entries(tables).map(([name, t]) => [name, t.rowCount, t.tableDigest]),
      }),
    );

    return {
      version: 1,
      schemaDigest,
      databaseDigest,
      schema: schemaRows,
      tables,
    };
  } finally {
    conn.close();
  }
}

export function diffLogicalDatabases(baseline, current) {
  if (!baseline || !current || baseline.version !== 1 || current.version !== 1) {
    return {
      equal: false,
      reason: !baseline ? 'MISSING_BASELINE' : 'UNREADABLE_SNAPSHOT',
      schemaChanged: false,
      tables: [],
      summary: { inserted: 0, updated: 0, deleted: 0 },
    };
  }

  const schemaChanged = baseline.schemaDigest !== current.schemaDigest;
  const allTables = Array.from(
    new Set([...Object.keys(baseline.tables || {}), ...Object.keys(current.tables || {})]),
  ).sort((a, b) => a.localeCompare(b));

  const tableDiffs = [];
  let totalInserted = 0;
  let totalUpdated = 0;
  let totalDeleted = 0;

  for (const name of allTables) {
    const b = baseline.tables?.[name] || null;
    const c = current.tables?.[name] || null;
    if (b && c && b.tableDigest === c.tableDigest && b.rowCount === c.rowCount) continue;

    let inserted = 0;
    let updated = 0;
    let deleted = 0;
    const sampleKeys = [];

    if (!b && c) {
      inserted = c.rowCount;
    } else if (b && !c) {
      deleted = b.rowCount;
    } else if (b.rowsByKey && c.rowsByKey) {
      const keys = new Set([...Object.keys(b.rowsByKey), ...Object.keys(c.rowsByKey)]);
      for (const k of keys) {
        const bv = b.rowsByKey[k];
        const cv = c.rowsByKey[k];
        if (bv === undefined) {
          inserted += 1;
          if (sampleKeys.length < 10) sampleKeys.push({ op: 'insert', key: k });
        } else if (cv === undefined) {
          deleted += 1;
          if (sampleKeys.length < 10) sampleKeys.push({ op: 'delete', key: k });
        } else if (bv !== cv) {
          updated += 1;
          if (sampleKeys.length < 10) sampleKeys.push({ op: 'update', key: k });
        }
      }
    } else if (b.rowMultiset && c.rowMultiset) {
      const hashes = new Set([...Object.keys(b.rowMultiset), ...Object.keys(c.rowMultiset)]);
      for (const h of hashes) {
        const delta = (c.rowMultiset[h] || 0) - (b.rowMultiset[h] || 0);
        if (delta > 0) inserted += delta;
        else if (delta < 0) deleted += Math.abs(delta);
      }
    } else {
      inserted = Math.max(0, c.rowCount - b.rowCount);
      deleted = Math.max(0, b.rowCount - c.rowCount);
      if (inserted === 0 && deleted === 0 && b.tableDigest !== c.tableDigest) {
        updated = c.rowCount;
      }
    }

    totalInserted += inserted;
    totalUpdated += updated;
    totalDeleted += deleted;
    tableDiffs.push({
      table: name,
      beforeRows: b ? b.rowCount : 0,
      afterRows: c ? c.rowCount : 0,
      inserted,
      updated,
      deleted,
      sampleKeys,
    });
  }

  const equal = !schemaChanged && tableDiffs.length === 0 && baseline.databaseDigest === current.databaseDigest;
  return {
    equal,
    reason: equal ? null : schemaChanged ? 'SCHEMA_CHANGED' : 'DATA_CHANGED',
    schemaChanged,
    tables: tableDiffs,
    summary: { inserted: totalInserted, updated: totalUpdated, deleted: totalDeleted },
  };
}

/**
 * Creates a single self-contained SQLite snapshot using a strictly read-only source
 * connection and VACUUM INTO. Never runs wal_checkpoint, TRUNCATE, journal_mode edits,
 * or raw file copy fallbacks.
 */
export function snapshotSqliteReadOnly(sourceDbPath, stagedDbPath) {
  const resolvedSource = path.resolve(sourceDbPath);
  const resolvedStage = path.resolve(stagedDbPath);

  if (!fs.existsSync(resolvedSource)) {
    const err = new Error(`SQLITE_SOURCE_MISSING: ${resolvedSource}`);
    err.code = 'SQLITE_SOURCE_MISSING';
    throw err;
  }
  if (fs.lstatSync(resolvedSource).isSymbolicLink()) {
    const err = new Error(`SYMLINK_REFUSED: SQLite source is a symlink: ${resolvedSource}`);
    err.code = 'SYMLINK_REFUSED';
    throw err;
  }
  if (fs.existsSync(resolvedStage)) {
    const err = new Error(`SQLITE_STAGE_EXISTS: Refusing to overwrite existing staging file: ${resolvedStage}`);
    err.code = 'SQLITE_STAGE_EXISTS';
    throw err;
  }

  fs.mkdirSync(path.dirname(resolvedStage), { recursive: true });
  const shmPath = `${resolvedSource}-shm`;
  const hadShm = fs.existsSync(shmPath);
  let sourceConn;
  let verifyConn;
  try {
    // Reject non-SQLite files before invoking DatabaseSync so SQLite never touches sidecars.
    const header = Buffer.alloc(16);
    const fd = fs.openSync(resolvedSource, 'r');
    try {
      const n = fs.readSync(fd, header, 0, 16, 0);
      if (n < 16 || header.toString('utf8') !== 'SQLite format 3\0') {
        throw new Error('File does not start with a valid SQLite header');
      }
    } finally {
      fs.closeSync(fd);
    }

    sourceConn = new DatabaseSync(resolvedSource, { readOnly: true });
    const sourceCounts = readTableCounts(sourceConn);
    sourceConn.exec(`VACUUM INTO ${escapeSqlString(resolvedStage)}`);
    sourceConn.close();
    sourceConn = undefined;

    verifyConn = new DatabaseSync(resolvedStage, { readOnly: true });
    const integrity = verifyConn.prepare('PRAGMA integrity_check').all();
    const ok = integrity.length === 1 && String(integrity[0]?.integrity_check || '').toLowerCase() === 'ok';
    if (!ok) {
      throw new Error(`PRAGMA integrity_check failed: ${JSON.stringify(integrity)}`);
    }
    const stagedCounts = readTableCounts(verifyConn);
    verifyConn.close();
    verifyConn = undefined;

    if (JSON.stringify(sourceCounts) !== JSON.stringify(stagedCounts)) {
      throw new Error(
        `Row count mismatch after snapshot: source=${JSON.stringify(sourceCounts)} staged=${JSON.stringify(stagedCounts)}`,
      );
    }

    const sha256 = sha256File(resolvedStage);
    const size = fs.statSync(resolvedStage).size;
    const baseline = computeLogicalDatabaseBaseline(resolvedStage);

    return {
      ok: true,
      sourceDbPath: resolvedSource,
      snapshotPath: resolvedStage,
      size,
      sha256,
      tableCounts: stagedCounts,
      baseline,
    };
  } catch (cause) {
    if (sourceConn) {
      try { sourceConn.close(); } catch {}
    }
    if (verifyConn) {
      try { verifyConn.close(); } catch {}
    }
    removeSqliteGroupFiles(resolvedStage);
    if (!hadShm && fs.existsSync(shmPath)) {
      try { fs.rmSync(shmPath, { force: true }); } catch {}
    }
    const err = new Error(`SQLITE_SNAPSHOT_FAILED: ${cause.message}`);
    err.code = 'SQLITE_SNAPSHOT_FAILED';
    err.cause = cause;
    throw err;
  }
}
