// >>> rust-anything: node-rs is on. `rust-anything disable ../../../../native/node-rs` removes this block.
// @ts-ignore
const __rustAnything_node_rs = ((p) => p && p.env.RUST_ANYTHING_MODE !== 'old' && p.env.RUST_ANYTHING_UNIT_NODE !== 'original' && (() => { try { const m = p.getBuiltinModule('node:module'); const at = p.getBuiltinModule('node:path').join(import.meta.dirname, "../../../../native/node-rs/index.cjs"); return m.createRequire(at)(at) } catch (e) { if (p.env.RUST_ANYTHING_MODE === 'new') throw e } })())(globalThis.process)
// @ts-ignore
if (__rustAnything_node_rs) { kitConfigPath = __rustAnything_node_rs.kitConfigPath; readKitConfig = __rustAnything_node_rs.readKitConfig; writeKitConfig = __rustAnything_node_rs.writeKitConfig }
// <<< rust-anything: node-rs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { atomicWriteFileSync } from './fs.mjs';
import { gatewayDataDir, kitPaths } from './paths.mjs';
import { createFileModelStore } from './model-store.mjs';
import {
  redactModelRecord,
  toGatewayProviderRoute,
  toPatcherModelEntry,
  toPluginModelRecord,
} from '../model-store.mjs';
import { UNIFIED_PROVIDERS, getUnifiedProvider } from '../providers.mjs';
import { isSafeKey } from '../schema.mjs';

function readJsonSafe(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export function kitConfigPath(options = {}) {
  return path.join(kitPaths(options).pluginDataDir, 'kit-config.json');
}

export function readKitConfig(options = {}) {
  const filePath = kitConfigPath(options);
  const raw = readJsonSafe(filePath, null);
  return {
    schema: 1,
    providers: Array.isArray(raw?.providers) ? raw.providers : [],
    pricingOverrides: raw?.pricingOverrides && typeof raw.pricingOverrides === 'object' ? raw.pricingOverrides : {},
  };
}

export function writeKitConfig(config, options = {}) {
  const filePath = kitConfigPath(options);
  const normalized = {
    schema: 1,
    providers: Array.isArray(config?.providers) ? config.providers : [],
    pricingOverrides: config?.pricingOverrides && typeof config.pricingOverrides === 'object' ? config.pricingOverrides : {},
  };
  atomicWriteFileSync(filePath, `${JSON.stringify(normalized, null, 2)}\n`);
  return { filePath, config: normalized };
}

export function syncKitConfigToTargets({
  home = os.homedir(),
  platform = process.platform,
  env = process.env,
  dryRun = false,
  projectCustomModels = true,
} = {}) {
  const opts = { home, platform, env };
  const config = readKitConfig(opts);
  const kit = kitPaths(opts);
  const gwDir = gatewayDataDir(opts);
  const gatewayPricingPath = path.join(gwDir, 'pricing.json');
  const pluginProvidersPath = path.join(kit.pluginDataDir, 'ai-providers.json');
  const customModelsPath = path.join(kit.pluginDataDir, 'kit-custom-models.json');

  const existingGatewayPricing = readJsonSafe(gatewayPricingPath, { $meta: { autoFree: true } });
  const nextGatewayPricing = { ...existingGatewayPricing, $meta: { autoFree: true, ...(existingGatewayPricing?.$meta || {}) } };
  for (const preset of UNIFIED_PROVIDERS) {
    if (!nextGatewayPricing[preset.id]) {
      nextGatewayPricing[preset.id] = { default: { ...preset.defaultPricing } };
    }
  }
  for (const [modelKey, rate] of Object.entries(config.pricingOverrides)) {
    const providerId = String(rate?.provider || 'custom').trim().toLowerCase();
    if (!isSafeKey(providerId) || !isSafeKey(modelKey)) continue;
    nextGatewayPricing[providerId] = {
      ...(nextGatewayPricing[providerId] || {}),
      [modelKey]: { input: Number(rate.input || 0), output: Number(rate.output || 0) },
    };
  }

  const existingPluginProviders = readJsonSafe(pluginProvidersPath, { providers: [] });
  const existingList = Array.isArray(existingPluginProviders?.providers) ? existingPluginProviders.providers : [];
  const CUSTOM_MODEL_SOURCE = 'kit-custom-models';
  const mergedById = new Map(
    existingList.filter((p) => p && p.source !== CUSTOM_MODEL_SOURCE).map((p) => [p.id, p]),
  );
  const existingProjectedById = new Map(
    existingList.filter((p) => p && p.source === CUSTOM_MODEL_SOURCE).map((p) => [p.id, p]),
  );
  for (const p of config.providers) {
    if (!p?.id) continue;
    const preset = getUnifiedProvider(p.id);
    const rawProtocol = p.protocol || preset?.apiFormat || 'openai';
    const protocol = rawProtocol === 'google' ? 'gemini' : rawProtocol;
    mergedById.set(p.id, {
      ...(mergedById.get(p.id) || {}),
      id: p.id,
      name: p.name || preset?.label || p.id,
      protocol,
      baseUrl: p.baseUrl || preset?.baseUrl || preset?.defaultUrl || '',
      models: Array.isArray(p.models) ? p.models : [],
      ...(p.apiKey ? { apiKey: p.apiKey } : {}),
    });
  }

  let customModels = [];
  if (fs.existsSync(customModelsPath)) {
    try {
      customModels = createFileModelStore({ filePath: customModelsPath }).read().filter((m) => m.enabled !== false);
    } catch {
      customModels = [];
    }
  }

  const gatewayRoutes = {};
  const patcherEntries = [];
  for (const record of customModels) {
    Object.assign(gatewayRoutes, toGatewayProviderRoute(record));
    patcherEntries.push(toPatcherModelEntry(redactModelRecord(record)));
    if (projectCustomModels) {
      const projected = toPluginModelRecord(record);
      const prev = mergedById.get(projected.id) || existingProjectedById.get(projected.id) || {};
      mergedById.set(projected.id, {
        ...prev,
        ...projected,
        source: CUSTOM_MODEL_SOURCE,
        apiKey: projected.apiKey || prev.apiKey || '',
      });
    }
  }

  const nextPluginProviders = { ...existingPluginProviders, providers: Array.from(mergedById.values()) };

  if (!dryRun) {
    atomicWriteFileSync(gatewayPricingPath, `${JSON.stringify(nextGatewayPricing, null, 2)}\n`);
    atomicWriteFileSync(pluginProvidersPath, `${JSON.stringify(nextPluginProviders, null, 2)}\n`);
  }

  return {
    ok: true,
    dryRun,
    gatewayPricingPath,
    pluginProvidersPath,
    customModelsPath,
    providerCount: nextPluginProviders.providers.length,
    customModelCount: customModels.length,
    pricingOverrideCount: Object.keys(config.pricingOverrides).length,
    gatewayRoutes,
    patcherEntries,
  };
}
