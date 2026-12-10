async function loadSharedModelStore() {
  try {
    const mod = await import('./_shared/node.mjs');
    if (typeof mod?.createFileModelStore === 'function' && typeof mod?.maskApiKey === 'function') {
      return mod;
    }
  } catch {
    // Fallback to monorepo workspace exports when standalone _shared bundle is not built yet.
  }
  const [pure, node] = await Promise.all([
    import('@agy-kit/shared/model-store'),
    import('@agy-kit/shared/node/model-store'),
  ]);
  return { ...pure, ...node };
}

const resolved = await loadSharedModelStore();
export const createFileModelStore = resolved.createFileModelStore;
export const maskApiKey = resolved.maskApiKey;
export const isMaskedSecret = resolved.isMaskedSecret;
export const toPluginPublicModel = resolved.toPluginPublicModel;
export const toPatcherModelEntry = resolved.toPatcherModelEntry;
export const toGatewayProviderRoute = resolved.toGatewayProviderRoute;
