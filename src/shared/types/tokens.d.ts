export type DesignTokens = Readonly<Record<string, string>>;
export declare const AGY_KIT_TOKENS: Readonly<{ dark: DesignTokens; light: DesignTokens; shared: DesignTokens }>;
export interface RenderTokensOptions {
  prefix?: string;
  selectorDark?: string;
  selectorLight?: string | null;
  defaultScheme?: 'dark' | 'light';
  includeSelectPopup?: boolean;
}
export declare function renderDesignTokensCss(options?: RenderTokensOptions): string;
