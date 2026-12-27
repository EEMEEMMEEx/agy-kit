async function loadSharedProvidersAndSchema() {
  try {
    const pure = await import('./_shared/pure.mjs');
    if (pure?.PROVIDER_CATALOG && pure?.DEFAULT_PROTOCOL_BASE_URLS && typeof pure?.validateHttpUrl === 'function') {
      return pure;
    }
  } catch {
    // Fallback to monorepo workspace exports when standalone _shared bundle is not built yet.
  }
  const [providers, schema] = await Promise.all([
    import('@agy-kit/shared/providers'),
    import('@agy-kit/shared/schema'),
  ]);
  return { ...providers, ...schema };
}

const resolved = await loadSharedProvidersAndSchema();
export const PROVIDER_CATALOG = resolved.PROVIDER_CATALOG;
export const DEFAULT_PROTOCOL_BASE_URLS = resolved.DEFAULT_PROTOCOL_BASE_URLS;
export const getProviderPreset = resolved.getProviderPreset;
export const validateHttpUrl = resolved.validateHttpUrl;
export const isSafeKey = resolved.isSafeKey;
export const hasUnsafeKey = resolved.hasUnsafeKey;
