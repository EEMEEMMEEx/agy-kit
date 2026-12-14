'use strict';
const fs = require('node:fs');
const path = require('node:path');

let cachedIsMusl;
function isMuslLinux() {
  if (cachedIsMusl !== undefined) return cachedIsMusl;
  if (process.platform !== 'linux') {
    cachedIsMusl = false;
    return false;
  }
  try {
    const report = process.report && typeof process.report.getReport === 'function'
      ? process.report.getReport()
      : null;
    if (report && report.header && report.header.glibcVersionRuntime) {
      cachedIsMusl = false;
      return false;
    }
  } catch {
    // Fall through to filesystem check
  }
  try {
    if (fs.existsSync('/etc/alpine-release')) {
      cachedIsMusl = true;
      return true;
    }
    const ldd = fs.existsSync('/usr/bin/ldd') ? fs.readFileSync('/usr/bin/ldd', 'utf8') : '';
    cachedIsMusl = ldd.includes('musl');
    return cachedIsMusl;
  } catch {
    cachedIsMusl = false;
    return false;
  }
}

function getPlatformCandidates(baseName) {
  const { platform, arch } = process;
  const out = [];
  if (platform === 'win32') {
    out.push(`${baseName}.win32-${arch}-msvc.node`);
  } else if (platform === 'darwin') {
    out.push(`${baseName}.darwin-${arch}.node`);
  } else if (platform === 'linux') {
    const libc = isMuslLinux() ? 'musl' : 'gnu';
    out.push(`${baseName}.linux-${arch}-${libc}.node`);
  }
  out.push(`${baseName}.${platform}-${arch}.node`);
  out.push(`${baseName}.node`);
  return [...new Set(out)];
}

const warnedLoadErrors = new Set();

function loadNative(dir, baseName) {
  const candidates = getPlatformCandidates(baseName);
  let lastErr = null;
  for (const file of candidates) {
    const full = path.join(dir, file);
    if (!fs.existsSync(full)) continue;
    try {
      return require(full);
    } catch (err) {
      lastErr = err;
      const key = `${full}:${err && err.code ? err.code : 'ERR'}`;
      if (!warnedLoadErrors.has(key)) {
        warnedLoadErrors.add(key);
        process.emitWarning(
          `Failed to load native module ${file} (${err && err.message ? err.message : err}); falling back to JS.`,
          'AgyNativeLoadWarning',
        );
      }
    }
  }
  if (lastErr) throw lastErr;
  const err = new Error(`No prebuilt or local native module found for ${baseName} (${process.platform}-${process.arch})`);
  err.code = 'MODULE_NOT_FOUND';
  throw err;
}

module.exports = loadNative;
module.exports.getPlatformCandidates = getPlatformCandidates;
module.exports.isMuslLinux = isMuslLinux;
