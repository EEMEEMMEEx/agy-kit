import { PROVIDER_CATALOG } from '@agy-kit/shared/providers';
import type { ProviderCapabilities } from './provider-plugin.js';

// Shared configuration metadata; credentials are never stored in the catalog.
export interface ProviderDef {
  id: string;
  name: string;
  envKey: string;
  baseUrl: string;
  adapterType: 'openai' | 'anthropic' | 'google';
  capabilities?: Partial<ProviderCapabilities>;
  baseUrlEnv: string;
  apiKeyAliases?: string[];
}

export const BUILTIN_PROVIDERS: ProviderDef[] = PROVIDER_CATALOG
  .filter((preset) => preset.gatewayBuiltin)
  .sort((a, b) => (a.gatewayOrder ?? 999) - (b.gatewayOrder ?? 999))
  .map((preset) => ({
    id: preset.id,
    name: preset.name,
    envKey: preset.envKey,
    baseUrl: preset.baseUrl,
    adapterType: preset.adapterType,
    ...(preset.capabilities ? { capabilities: { ...preset.capabilities } } : {}),
    baseUrlEnv: preset.baseUrlEnv,
    ...(preset.apiKeyAliases ? { apiKeyAliases: [...preset.apiKeyAliases] } : {}),
  }));

export function getProviderDefinition(id: string): ProviderDef | undefined {
  return BUILTIN_PROVIDERS.find((def) => def.id === id);
}

export function getProviderApiKey(def: ProviderDef, env: NodeJS.ProcessEnv = process.env): string {
  for (const key of [def.envKey, ...(def.apiKeyAliases || [])]) if (key && env[key]) return env[key]!;
  return '';
}
