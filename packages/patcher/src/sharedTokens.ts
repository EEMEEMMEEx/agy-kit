export interface SharedTokensModule {
  AGY_KIT_TOKENS: {
    dark: Readonly<Record<string, string>>;
    light: Readonly<Record<string, string>>;
    shared: Readonly<Record<string, string>>;
  };
  renderDesignTokensCss: (options?: {
    prefix?: string;
    selectorDark?: string;
    selectorLight?: string | null;
    defaultScheme?: 'dark' | 'light';
    includeSelectPopup?: boolean;
  }) => string;
}

function loadSharedTokens(): SharedTokensModule {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires, @typescript-eslint/no-require-imports
    const shared = require('./shared') as Partial<SharedTokensModule>;
    if (shared?.AGY_KIT_TOKENS && typeof shared.renderDesignTokensCss === 'function') {
      return shared as SharedTokensModule;
    }
  } catch {
    // Fallback when running tests directly from src/ without dist/shared.js adjacent.
  }
  // eslint-disable-next-line @typescript-eslint/no-var-requires, @typescript-eslint/no-require-imports
  return require('@agy-kit/shared/tokens') as SharedTokensModule;
}

const resolved = loadSharedTokens();
export const AGY_KIT_TOKENS = resolved.AGY_KIT_TOKENS;
export const renderDesignTokensCss = resolved.renderDesignTokensCss;
