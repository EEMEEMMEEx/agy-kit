import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KIT_VERSION } from '../generated-version.mjs';

const HERE = typeof __dirname === 'string' ? __dirname : path.dirname(fileURLToPath(import.meta.url));

function findRootDir(startDir) {
  let dir = startDir;
  for (let i = 0; i < 6; i += 1) {
    const pkgPath = path.join(dir, 'package.json');
    if (fs.existsSync(pkgPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        if (parsed?.name === 'agy-kit') return dir;
      } catch {
        // Continue walking up
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(startDir, '..', '..', '..', '..');
}

const ROOT_DIR = findRootDir(HERE);
const ROOT_PKG_PATH = path.join(ROOT_DIR, 'package.json');

let cachedVersion = null;

export function getRootDir() {
  return ROOT_DIR;
}

export function getKitVersion({ fresh = false } = {}) {
  if (!fresh && cachedVersion) return cachedVersion;
  if (fs.existsSync(ROOT_PKG_PATH)) {
    const raw = fs.readFileSync(ROOT_PKG_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed?.name === 'agy-kit' && parsed?.version && typeof parsed.version === 'string') {
      cachedVersion = parsed.version;
      return cachedVersion;
    }
  }
  cachedVersion = KIT_VERSION;
  return cachedVersion;
}
