import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';

// The installer keeps restore data and the shared patch lock in per-user directories.
// Tests must never write there: every test file gets its own temporary directories instead.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'antigravity-addon-state-'));
const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'antigravity-addon-appdata-'));
process.env.ANTIGRAVITY_ADDON_STATE_DIR = home;
process.env.ANTIGRAVITY_APP_DATA_DIR = appData;

afterAll(() => {
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(appData, { recursive: true, force: true });
});
