// >>> rust-anything: node-runtime-rs is on. `rust-anything disable ../../../rust/node-runtime-rs` removes this block.
// @ts-ignore
const __rustAnything_node_runtime_rs = ((p) => p && p.env.RUST_ANYTHING_MODE !== 'old' && p.env.RUST_ANYTHING_UNIT_NODE_RUNTIME !== 'original' && (() => { try { const m = p.getBuiltinModule('node:module'); const at = p.getBuiltinModule('node:path').join(import.meta.dirname, "../../../rust/node-runtime-rs/index.cjs"); return m.createRequire(at)(at) } catch (e) { if (p.env.RUST_ANYTHING_MODE === 'new') throw e } })())(globalThis.process)
// @ts-ignore
if (__rustAnything_node_runtime_rs) { parseNodeVersion = __rustAnything_node_runtime_rs.parseNodeVersion; isSupportedNodeVersion = __rustAnything_node_runtime_rs.isSupportedNodeVersion; bundledAgyNodeCandidates = __rustAnything_node_runtime_rs.bundledAgyNodeCandidates; findBundledAgyNode = __rustAnything_node_runtime_rs.findBundledAgyNode }
// <<< rust-anything: node-runtime-rs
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
