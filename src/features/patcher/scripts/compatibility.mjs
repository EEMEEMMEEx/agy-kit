// Version-compatibility table for the standalone Antigravity desktop runtime.
// The table is informational: every deployment still validates the actual
// vendor AST anchors, so a newer minor release with the same layout works.
import { lookupVerdict } from './compatibility-ledger.mjs';

export const COMPATIBILITY_TABLE = Object.freeze([
  Object.freeze({
    id: 'inline-endpoints',
    label: '<= 2.31.x',
    min: '0.0.0',
    max: '2.31.999',
    layout: 'Inline API/Cloud Code endpoint literals in dist/languageServer.js',
    anchors: ['startLanguageServer(port, csrf, options)', 'literal --api_server_url / --cloud_code_endpoint values in the startup args array'],
    verified: ['2.0.6', '2.17.0'],
    notes: 'Historical inline layout. Still inspected through the same AST validator; no fixed offsets or line numbers are used.',
  }),
  Object.freeze({
    id: 'shared-ls-defaults-legacy',
    label: '2.32.x - 2.33.x',
    min: '2.32.0',
    max: '2.33.999',
    layout: 'dist/lsDefaults.js baseLsArgs with four options and plain --csrf_token entries',
    anchors: ['top-level require(\'./lsDefaults\')', 'baseLsArgs(opts) literal args array', 'plain --csrf_token and exported HTTPS endpoints'],
    verified: ['2.32.1', '2.33.0'],
    notes: 'baseLsArgs receives ideVersion, httpsServerPort, csrfToken and appDataDir.',
  }),
  Object.freeze({
    id: 'shared-ls-defaults-csrf',
    label: '2.34.x - 2.39.x',
    min: '2.34.0',
    max: '2.39.999',
    layout: 'dist/lsDefaults.js baseLsArgs with three options and an optional CSRF spread',
    anchors: ['top-level require(\'./lsDefaults\')', 'baseLsArgs(opts) literal args array', 'only the vetted csrfToken conditional spread', 'exported HTTPS endpoints'],
    verified: ['2.35.2'],
    notes: 'Unknown spreads, endpoint overrides and altered helper layouts are refused before any write.',
  }),
  Object.freeze({
    id: 'shared-ls-defaults-http-port',
    label: '2.40.1 - 2.43.x',
    min: '2.40.1',
    max: '2.43.999',
    layout: 'dist/lsDefaults.js baseLsArgs with optional HTTP port and CSRF spreads',
    anchors: ['top-level require(\'./lsDefaults\')', 'baseLsArgs(opts) literal args array', 'vetted httpServerPort and csrfToken conditional spreads', 'exported HTTPS endpoints'],
    verified: ['2.40.1', '2.41.1', '2.42.0', '2.43.0', '2.43.1'],
    notes: '2.43.0 and 2.43.1 were promoted from local compatibility-ledger evidence (12/12 post-patch self-tests on 2026-12-24 / 2026-12-25); 2.42.0 was verified live on 2026-12-21; 2.41.1 on 2026-12-15.',
  }),
]);

export function parseVersion(version) {
  const match = String(version ?? '').trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compare(left, right) {
  for (let index = 0; index < 3; index++) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
}

/**
 * Look up compatibility for an Antigravity version.
 * Optionally merges a local compatibility ledger (`{ ledger, archiveHash }`):
 * precedence is shipped verified > verified-local (hash match) > recognized > failed-local > untested.
 * Note: local verdicts are informational only and never relax AST anchor or self-test gates.
 */
export function compatibilityFor(version, options = {}) {
  const normalized = String(version ?? '').trim();
  const parsed = parseVersion(normalized);
  if (!parsed) {
    return {
      version: normalized || 'unknown',
      status: 'unknown',
      label: 'unknown',
      layoutId: null,
      layout: null,
      anchors: [],
      verified: false,
      localVerdict: null,
      stale: false,
      notes: 'The installed package.json has no comparable version. Anchored preflight still validates the runtime.',
    };
  }
  const row = COMPATIBILITY_TABLE.find((entry) =>
    compare(parsed, parseVersion(entry.min)) >= 0 && compare(parsed, parseVersion(entry.max)) <= 0,
  );
  const localMatch = options.ledger ? lookupVerdict(options.ledger, normalized, options.archiveHash ?? null) : null;
  const localEntry = localMatch?.entry ?? null;
  const stale = Boolean(localMatch?.stale);
  const activeLocal = localEntry && !stale ? localEntry : null;

  if (!row) {
    const status =
      activeLocal?.verdict === 'verified-local'
        ? 'verified-local'
        : activeLocal?.verdict === 'failed-local'
          ? 'failed-local'
          : 'untested';
    const notes =
      status === 'verified-local'
        ? `Verified on this machine (${activeLocal.lastChecked}) with matching archive hash; outside the shipped compatibility table.`
        : status === 'failed-local'
          ? `Verification failed on this machine (${activeLocal.lastChecked}, anchors=${activeLocal.anchors}).`
          : stale
            ? 'Previous local verification is stale because the installed archive hash changed. Anchored preflight must validate every hook.'
            : 'This version is outside the compatibility table. Anchored preflight must validate every hook before any write; review the result before relying on it.';
    return {
      version: normalized,
      status,
      label: status === 'verified-local' ? 'verified on this machine' : status === 'failed-local' ? 'failed on this machine' : 'untested',
      layoutId: activeLocal?.layoutId || null,
      layout: null,
      anchors: [],
      verified: false,
      localVerdict: localEntry,
      stale,
      notes,
    };
  }
  const shippedVerified = row.verified.includes(normalized);
  let status;
  if (shippedVerified) status = 'verified';
  else if (activeLocal?.verdict === 'verified-local') status = 'verified-local';
  else if (activeLocal?.verdict === 'failed-local') status = 'failed-local';
  else status = 'recognized';
  return {
    version: normalized,
    status,
    label: row.label,
    layoutId: row.id,
    layout: row.layout,
    anchors: [...row.anchors],
    verified: shippedVerified,
    localVerdict: localEntry,
    stale,
    notes:
      status === 'verified-local'
        ? `${row.notes} Verified on this machine (${activeLocal.lastChecked}).`
        : status === 'failed-local'
          ? `Verification failed on this machine (${activeLocal.lastChecked}, anchors=${activeLocal.anchors}).`
          : row.notes,
  };
}

export function formatCompatibility(info) {
  if (!info) return 'compatibility: unknown';
  const suffix =
    info.status === 'verified'
      ? 'verified'
      : info.status === 'verified-local'
        ? 'verified on this machine'
        : info.status === 'failed-local'
          ? 'failed on this machine'
          : info.status;
  return `${info.version} (${info.label}, ${suffix})${info.stale ? ' [stale]' : ''}`;
}
