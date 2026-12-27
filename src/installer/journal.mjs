import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFileSync } from '../core/atomic-fs.mjs';
import { getKitVersion } from '../core/version.mjs';

export const INSTALLER_JOURNAL_SCHEMA = 1;

export function installerJournalPath(layout) {
  return path.join(layout.runDir, 'installer-journal.json');
}

export function createInstallerJournal({ mode, components }) {
  const now = new Date().toISOString();
  return {
    schema: INSTALLER_JOURNAL_SCHEMA,
    version: getKitVersion(),
    mode,
    phase: 'applying',
    startedAt: now,
    updatedAt: now,
    components: [...components],
    steps: [],
  };
}

export function saveInstallerJournal(layout, journal) {
  journal.updatedAt = new Date().toISOString();
  const target = installerJournalPath(layout);
  atomicWriteFileSync(target, `${JSON.stringify(journal, null, 2)}\n`, {
    mode: 0o600,
    fsync: true,
    syncDir: true,
  });
  return target;
}

export function loadInstallerJournal(layout) {
  const target = installerJournalPath(layout);
  if (!fs.existsSync(target)) return null;
  return JSON.parse(fs.readFileSync(target, 'utf8'));
}
