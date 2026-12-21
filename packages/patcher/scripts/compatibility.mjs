// Version-compatibility table for the standalone Antigravity desktop runtime.
// The table is informational: every deployment still validates the actual
// vendor AST anchors, so a newer minor release with the same layout works.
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
    label: '2.40.1 - 2.42.x',
    min: '2.40.1',
    max: '2.42.999',
    layout: 'dist/lsDefaults.js baseLsArgs with optional HTTP port and CSRF spreads',
    anchors: ['top-level require(\'./lsDefaults\')', 'baseLsArgs(opts) literal args array', 'vetted httpServerPort and csrfToken conditional spreads', 'exported HTTPS endpoints'],
    verified: ['2.40.1', '2.41.1', '2.42.0'],
    notes: '2.42.0 was verified live on 2026-12-21 (12/12 post-patch self-tests plus live CDP 4-entry sidebar check); 2.41.1 was verified on 2026-12-15.',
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

export function compatibilityFor(version) {
  const normalized = String(version ?? '').trim();
  const parsed = parseVersion(normalized);
  if (!parsed) {
    return {
      version: normalized || 'unknown',
      status: 'unknown',
      label: 'unknown',
      layout: null,
      anchors: [],
      verified: false,
      notes: 'The installed package.json has no comparable version. Anchored preflight still validates the runtime.',
    };
  }
  const row = COMPATIBILITY_TABLE.find((entry) =>
    compare(parsed, parseVersion(entry.min)) >= 0 && compare(parsed, parseVersion(entry.max)) <= 0,
  );
  if (!row) {
    return {
      version: normalized,
      status: 'untested',
      label: 'untested',
      layout: null,
      anchors: [],
      verified: false,
      notes: 'This version is outside the compatibility table. Anchored preflight must validate every hook before any write; review the result before relying on it.',
    };
  }
  const verified = row.verified.includes(normalized);
  return {
    version: normalized,
    status: verified ? 'verified' : 'recognized',
    label: row.label,
    layout: row.layout,
    anchors: [...row.anchors],
    verified,
    notes: row.notes,
  };
}

export function formatCompatibility(info) {
  if (!info) return 'compatibility: unknown';
  const suffix = info.status === 'verified' ? 'verified' : info.status;
  return `${info.version} (${info.label}, ${suffix})`;
}
