import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PRODUCT_NAME = 'agy-kit';
export const TARGET_PRODUCT_MAJOR = 2;
export const CONFIG_SCHEMA_VERSION = 2;
export const PATCH_STATE_SCHEMA_VERSION = 3;
export const MIGRATION_RECEIPT_SCHEMA_VERSION = 1;
export const BACKUP_MANIFEST_SCHEMA_VERSION = 1;

const HERE = typeof __dirname === 'string' ? __dirname : path.dirname(fileURLToPath(import.meta.url));

function findRootDir(startDir) {
  let dir = startDir;
  for (let i = 0; i < 8; i += 1) {
    const pkgPath = path.join(dir, 'package.json');
    if (fs.existsSync(pkgPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        if (parsed?.name === PRODUCT_NAME) return dir;
      } catch {
        // Keep walking up until the authoritative root package.json is found.
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(startDir, '..', '..');
}

const ROOT_DIR = findRootDir(HERE);
const ROOT_PKG_PATH = path.join(ROOT_DIR, 'package.json');

let cachedVersion = null;

export function getRootDir() {
  return ROOT_DIR;
}

export function getKitVersion({ fresh = false, rootDir = ROOT_DIR } = {}) {
  const pkgPath = path.join(rootDir, 'package.json');
  if (!fresh && rootDir === ROOT_DIR && cachedVersion) return cachedVersion;
  if (!fs.existsSync(pkgPath)) {
    throw new Error(`VERSION_SOURCE_MISSING: Authoritative package.json not found at ${pkgPath}`);
  }
  const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  if (parsed?.name !== PRODUCT_NAME || typeof parsed?.version !== 'string' || !parsed.version.trim()) {
    throw new Error(`VERSION_SOURCE_INVALID: Expected "${PRODUCT_NAME}" version in ${pkgPath}`);
  }
  const version = parsed.version.trim();
  if (rootDir === ROOT_DIR) cachedVersion = version;
  return version;
}

export function getKitTag(options) {
  return `v${getKitVersion(options)}`;
}

export function formatUserAgent(component = PRODUCT_NAME, options) {
  const clean = String(component || '').trim() || PRODUCT_NAME;
  return `${clean}/${getKitVersion(options)}`;
}

export function renderGeneratedVersionModule(version) {
  const clean = String(version || '').trim();
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(clean)) {
    throw new Error(`VERSION_INVALID: "${clean}" is not a valid SemVer string`);
  }
  return [
    '// Generated from root package.json — do not edit manually.',
    `export const KIT_VERSION = ${JSON.stringify(clean)};`,
    'export const KIT_TAG = `v${KIT_VERSION}`;',
    `export const PRODUCT_NAME = ${JSON.stringify(PRODUCT_NAME)};`,
    '',
    'export function formatUserAgent(component = PRODUCT_NAME) {',
    '  const name = String(component || \'\').trim() || PRODUCT_NAME;',
    '  return `${name}/${KIT_VERSION}`;',
    '}',
    '',
  ].join('\n');
}

export function checkVersionMatches(expected, actual) {
  return String(expected || '').trim() === String(actual || '').trim();
}
