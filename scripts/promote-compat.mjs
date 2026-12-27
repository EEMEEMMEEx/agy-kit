#!/usr/bin/env node
// Maintainer helper: inspect exported compatibility-ledger JSON and propose additions
// to packages/patcher/scripts/compatibility.mjs. Read-only by default; does not edit files.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { COMPATIBILITY_TABLE, parseVersion } from '../src/features/patcher/scripts/compatibility.mjs';

function compare(left, right) {
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return 0;
}

export function proposePromotions(exported) {
  const entries = Object.values(exported?.entries || {});
  const proposals = [];
  for (const entry of entries) {
    if (entry?.verdict !== 'verified-local') continue;
    const parsed = parseVersion(entry.version);
    if (!parsed) continue;
    const row = COMPATIBILITY_TABLE.find(
      (r) => compare(parsed, parseVersion(r.min)) >= 0 && compare(parsed, parseVersion(r.max)) <= 0,
    );
    if (row && row.verified.includes(entry.version)) continue;
    proposals.push({
      version: entry.version,
      targetRow: row ? row.id : 'new-row',
      suggestedMax: row ? (compare(parsed, parseVersion(row.max)) > 0 ? `${parsed[0]}.${parsed[1]}.999` : row.max) : `${parsed[0]}.${parsed[1]}.999`,
      archiveSha256: entry.archiveSha256 || null,
      selfTest: entry.selfTest || null,
      sidebarStatic: entry.sidebarStatic || null,
      lastChecked: entry.lastChecked || null,
      snippet: row
        ? `Add '${entry.version}' to ${row.id}.verified (current max: ${row.max})`
        : `Add a new row in COMPATIBILITY_TABLE covering '${entry.version}' (layoutId: ${entry.layoutId || 'inspect-anchors'})`,
    });
  }
  return proposals;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const input = process.argv[2];
  if (!input) {
    console.error('Usage: node scripts/promote-compat.mjs <exported-ledger.json>');
    process.exitCode = 1;
  } else {
    const raw = JSON.parse(fs.readFileSync(path.resolve(input), 'utf8').replace(/^\uFEFF/, ''));
    const proposals = proposePromotions(raw);
    if (!proposals.length) {
      console.log('No verified-local entries need promotion.');
    } else {
      console.log(JSON.stringify({ proposals }, null, 2));
    }
  }
}
