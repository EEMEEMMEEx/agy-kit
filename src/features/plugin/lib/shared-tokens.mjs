async function loadSharedTokens() {
  for (const specifier of ['./_shared/pure.mjs', '@agy-kit/shared/tokens']) {
    try {
      const mod = await import(specifier);
      if (mod?.AGY_KIT_TOKENS && typeof mod.renderDesignTokensCss === 'function') {
        return {
          AGY_KIT_TOKENS: mod.AGY_KIT_TOKENS,
          renderDesignTokensCss: mod.renderDesignTokensCss,
        };
      }
    } catch {
      // Try next resolution target (standalone vendor -> monorepo workspace).
    }
  }
  throw new Error('Unable to load @agy-kit/shared/tokens (run npm run build:shared && npm run build:vendor)');
}

const resolved = await loadSharedTokens();
export const AGY_KIT_TOKENS = resolved.AGY_KIT_TOKENS;
export const renderDesignTokensCss = resolved.renderDesignTokensCss;
