import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const ROOT_PKG_PATH = path.join(ROOT_DIR, 'package.json');

let cachedVersion = null;

export function getRootDir() {
  return ROOT_DIR;
}

export function getKitVersion({ fresh = false } = {}) {
  if (!fresh && cachedVersion) return cachedVersion;
  const raw = fs.readFileSync(ROOT_PKG_PATH, 'utf8');
  const parsed = JSON.parse(raw);
  if (!parsed?.version || typeof parsed.version !== 'string') {
    throw new Error(`Invalid or missing version in ${ROOT_PKG_PATH}`);
  }
  cachedVersion = parsed.version;
  return cachedVersion;
}
