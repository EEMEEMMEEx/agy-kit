import fs from 'node:fs';
import { antigravityUserDataDir } from './paths.mjs';
import { posix, win32 } from 'node:path';

export const MIN_NODE_MAJOR = 22;
export const MIN_NODE_MINOR = 13;

export function parseNodeVersion(versionString) {
  const match = String(versionString || '').trim().match(/^v?(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

export function isSupportedNodeVersion(versionString) {
  const parsed = parseNodeVersion(versionString);
  if (!parsed) return false;
  return parsed.major > MIN_NODE_MAJOR || (parsed.major === MIN_NODE_MAJOR && parsed.minor >= MIN_NODE_MINOR);
}

export function assertNodeVersion(versionString = process.versions.node) {
  if (!isSupportedNodeVersion(versionString)) {
    const err = new Error(
      `UNSUPPORTED_NODE: agy-kit requires Node.js >= ${MIN_NODE_MAJOR}.${MIN_NODE_MINOR}.0 (found ${versionString})`,
    );
    err.code = 'UNSUPPORTED_NODE';
    throw err;
  }
}

export function bundledAgyNodeCandidates(options = {}) {
  const platform = options.platform || process.platform;
  const pathMod = platform === 'win32' ? win32 : posix;
  const userData = antigravityUserDataDir(options);
  if (platform === 'win32') {
    return [
      pathMod.join(userData, 'bin', 'agy-node.exe'),
      pathMod.join(userData, 'bin', 'agy-node.cmd'),
    ];
  }
  return [pathMod.join(userData, 'bin', 'agy-node')];
}

export function findBundledAgyNode(options = {}) {
  for (const candidate of bundledAgyNodeCandidates(options)) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // Continue checking remaining candidates.
    }
  }
  return null;
}
