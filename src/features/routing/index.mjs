export {
  DEFAULT_PROTOCOL_BASE_URLS,
  MODEL_PRICING_BASELINE,
  PROVIDER_CATALOG,
  UNIFIED_PROVIDERS,
  getProviderPreset,
  getUnifiedProvider,
  normalizeModelKey,
  resolveUnifiedPricing,
} from '../../../packages/shared/src/providers.mjs';

export function selectFailoverChain({ providers = [], preferred = [], exclude = [] } = {}) {
  const excluded = new Set(exclude.map((id) => String(id).trim()));
  const byId = new Map(
    providers
      .filter((p) => p && p.enabled !== false && p.id && !excluded.has(String(p.id)))
      .map((p) => [String(p.id), p]),
  );

  const ordered = [];
  const seen = new Set();
  for (const id of preferred) {
    const key = String(id);
    if (byId.has(key) && !seen.has(key)) {
      ordered.push(byId.get(key));
      seen.add(key);
    }
  }
  const rest = Array.from(byId.values())
    .filter((p) => !seen.has(String(p.id)))
    .sort((a, b) => (Number(a.priority ?? 100) - Number(b.priority ?? 100)) || String(a.id).localeCompare(String(b.id)));
  return [...ordered, ...rest];
}
