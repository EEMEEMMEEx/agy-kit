/** Design tokens shared with the plugin UI, loaded from the vendored bundle or workspace package. */
import { loadSharedRuntime } from './sharedLoader';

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
  return loadSharedRuntime<SharedTokensModule>(
    (shared) => Boolean(shared.AGY_KIT_TOKENS) && typeof shared.renderDesignTokensCss === 'function',
    (req) => req('@agy-kit/shared/tokens') as SharedTokensModule,
  );
}

const resolved = loadSharedTokens();
export const AGY_KIT_TOKENS = resolved.AGY_KIT_TOKENS;
export const renderDesignTokensCss = resolved.renderDesignTokensCss;
