// Shared CLI helpers: Node version guard, --flag=value expansion, and safe XDG path resolution.
import path from 'node:path';

/**
 * Parse a Node version string ("22.13.0") and verify it meets the minimum requirement.
 */
export function checkNodeVersion(versionString = process.versions.node, minMajor = 22, minMinor = 12) {
  const [major = 0, minor = 0] = String(versionString).split('.').map((part) => Number.parseInt(part, 10) || 0);
  const ok = major > minMajor || (major === minMajor && minor >= minMinor);
  return { ok, major, minor, required: `${minMajor}.${minMinor}` };
}

export function assertNodeVersion(options = {}) {
  const { minMajor = 22, minMinor = 12, label = 'This command', version = process.versions.node } = options;
  const result = checkNodeVersion(version, minMajor, minMinor);
  if (!result.ok) {
    const error = new Error(
      `${label} requires Node.js >= ${result.required} (detected ${version}).`,
    );
    error.code = 'UNSUPPORTED_NODE';
    throw error;
  }
  return result;
}

/**
 * Expand `--flag=value` tokens into `['--flag', 'value']` before a `--` terminator.
 * Rejects malformed empty option names like `--=value`.
 */
export function expandArgv(argv) {
  const expanded = [];
  let stop = false;
  for (const arg of argv) {
    if (!stop && arg === '--') {
      stop = true;
      expanded.push(arg);
      continue;
    }
    if (!stop && arg.startsWith('--') && arg.includes('=')) {
      const eq = arg.indexOf('=');
      const name = arg.slice(0, eq);
      const value = arg.slice(eq + 1);
      if (name === '--') {
        const error = new Error(`USAGE: Malformed option: ${arg}`);
        error.code = 'USAGE';
        throw error;
      }
      expanded.push(name, value);
    } else {
      expanded.push(arg);
    }
  }
  return expanded;
}

/**
 * Return an environment path only if it is non-empty and absolute (per XDG Base Directory spec).
 * Relative values are ignored and fall back to `fallback`.
 */
export function resolveAbsoluteEnvPath(envValue, fallback) {
  if (typeof envValue === 'string' && envValue.trim().length > 0 && path.isAbsolute(envValue.trim())) {
    return envValue.trim();
  }
  return fallback;
}
