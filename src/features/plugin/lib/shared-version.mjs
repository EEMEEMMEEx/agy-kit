import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

async function loadSharedVersion() {
  for (const specifier of ['./_shared/pure.mjs', '@agy-kit/shared/version']) {
    try {
      const mod = await import(specifier);
      if (typeof mod?.KIT_VERSION === 'string' && mod.KIT_VERSION.trim()) {
        const version = mod.KIT_VERSION.trim();
        return {
          KIT_VERSION: version,
          KIT_TAG: typeof mod.KIT_TAG === 'string' && mod.KIT_TAG ? mod.KIT_TAG : `v${version}`,
          formatUserAgent:
            typeof mod.formatUserAgent === 'function'
              ? mod.formatUserAgent
              : (component = 'agy-kit') => `${String(component || '').trim() || 'agy-kit'}/${version}`,
        };
      }
    } catch {
      // Try next resolution target (standalone vendor -> monorepo workspace -> package.json).
    }
  }
  const pkgPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
  const parsed = JSON.parse(readFileSync(pkgPath, 'utf8'));
  const version = typeof parsed?.version === 'string' && parsed.version.trim() ? parsed.version.trim() : '0.0.0';
  return {
    KIT_VERSION: version,
    KIT_TAG: `v${version}`,
    formatUserAgent: (component = 'agy-kit') => `${String(component || '').trim() || 'agy-kit'}/${version}`,
  };
}

const resolved = await loadSharedVersion();
export const KIT_VERSION = resolved.KIT_VERSION;
export const KIT_TAG = resolved.KIT_TAG;
export const formatUserAgent = resolved.formatUserAgent;
