// >>> rust-anything: provider-catalog-rs is on. `rust-anything disable ../../../rust/provider-catalog-rs` removes this block.
// @ts-ignore
const __rustAnything_provider_catalog_rs = ((p) => p && p.env.RUST_ANYTHING_MODE !== 'old' && p.env.RUST_ANYTHING_UNIT_PROVIDER_CATALOG !== 'original' && (() => { try { const m = p.getBuiltinModule('node:module'); const at = p.getBuiltinModule('node:path').join(import.meta.dirname, "../../../rust/provider-catalog-rs/index.cjs"); return m.createRequire(at)(at) } catch (e) { if (p.env.RUST_ANYTHING_MODE === 'new') throw e } })())(globalThis.process)
// @ts-ignore
if (__rustAnything_provider_catalog_rs) { getProviderDefinition = __rustAnything_provider_catalog_rs.getProviderDefinition }
// <<< rust-anything: provider-catalog-rs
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
