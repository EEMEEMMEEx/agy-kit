export type ProviderApiFormat = 'openai' | 'anthropic' | 'google';
export interface ProviderCapabilitiesMeta {
  supportsReasoning?: boolean;
  supportsImages?: boolean;
  supportsSystemMessages?: boolean;
}
export interface ProviderPreset {
  id: string;
  label: string;
  name: string;
  apiFormat: ProviderApiFormat;
  adapterType: ProviderApiFormat;
  defaultUrl: string;
  chatEndpoint: string;
  baseUrl: string;
  keyRequired: boolean;
  envKey: string;
  baseUrlEnv: string;
  apiKeyAliases?: readonly string[];
  capabilities?: Readonly<ProviderCapabilitiesMeta>;
  defaultPricing: Readonly<{ input: number; output: number }>;
  gatewayBuiltin: boolean;
  gatewayOrder: number | null;
  unifiedDefaultUrl: string | null;
}
export interface PricingRate { input: number; output: number; cache?: number }
export declare const PROVIDER_CATALOG: readonly ProviderPreset[];
export declare const UNIFIED_PROVIDERS: readonly {
  id: string;
  label: string;
  apiFormat: ProviderApiFormat;
  defaultUrl: string;
  keyRequired: boolean;
  defaultPricing: Readonly<{ input: number; output: number }>;
}[];
export declare const DEFAULT_PROTOCOL_BASE_URLS: Readonly<{
  openai: string;
  'openai-responses': string;
  anthropic: string;
  gemini: string;
}>;
export declare const MODEL_PRICING_BASELINE: Readonly<Record<string, PricingRate>>;
export declare function normalizeModelKey(label: string): string;
export declare function getUnifiedProvider(id: string): (typeof UNIFIED_PROVIDERS)[number] | null;
export declare function getProviderPreset(id: string): ProviderPreset | null;
export declare function resolveUnifiedPricing(input?: { model?: string; provider?: string; overrides?: Record<string, PricingRate> }): (PricingRate & { source: string; model: string; provider: string | null }) | null;
