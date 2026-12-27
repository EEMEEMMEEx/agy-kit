import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  PROVIDER_CATALOG,
  DEFAULT_PROTOCOL_BASE_URLS,
  UNIFIED_PROVIDERS,
  getProviderPreset,
  getUnifiedProvider,
  resolveUnifiedPricing,
  writeKitConfig,
  syncKitConfigToTargets,
} from '../src/catalog.mjs';
import {
  hasUnsafeKey,
  isSafeKey,
  validateGatewayModelsMap,
  validateHttpUrl,
} from '../src/schema.mjs';

test('resolveUnifiedPricing respects user-override > model-baseline > provider-default precedence', () => {
  assert.ok(UNIFIED_PROVIDERS.length >= 12);
  assert.equal(getUnifiedProvider('openai')?.apiFormat, 'openai');

  const override = resolveUnifiedPricing({
    model: 'gemini-4-neon',
    overrides: { 'gemini-4-neon': { input: 1.0, output: 5.0 } },
  });
  assert.equal(override?.source, 'user-override');
  assert.equal(override?.input, 1.0);

  const baseline = resolveUnifiedPricing({ model: 'Gemini 4 Neon (Medium)' });
  assert.equal(baseline?.source, 'model-baseline');
  assert.equal(baseline?.input, 3);
  assert.equal(baseline?.output, 15);

  const fallback = resolveUnifiedPricing({ model: 'llama-3.3-70b', provider: 'groq' });
  assert.equal(fallback?.source, 'provider-default');
  assert.equal(fallback?.input, 0.2);
});

test('syncKitConfigToTargets projects unified providers and pricing into gateway and plugin stores', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-catalog-'));
  try {
    writeKitConfig(
      {
        providers: [{ id: 'openrouter', models: ['anthropic/claude-sonnet-4'] }],
        pricingOverrides: { 'custom-fast': { provider: 'openrouter', input: 0.1, output: 0.4 } },
      },
      { home, env: {} },
    );

    const dry = syncKitConfigToTargets({ home, env: {}, dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.equal(fs.existsSync(dry.gatewayPricingPath), false);

    const real = syncKitConfigToTargets({ home, env: {} });
    assert.equal(real.ok, true);
    assert.equal(real.providerCount, 1);
    assert.equal(real.pricingOverrideCount, 1);

    const gwPricing = JSON.parse(fs.readFileSync(real.gatewayPricingPath, 'utf8'));
    assert.deepEqual(gwPricing.openrouter['custom-fast'], { input: 0.1, output: 0.4 });
    assert.equal(gwPricing.groq.default.input, 0.2);

    const pluginProviders = JSON.parse(fs.readFileSync(real.pluginProvidersPath, 'utf8'));
    assert.equal(pluginProviders.providers[0].id, 'openrouter');
    assert.equal(pluginProviders.providers[0].baseUrl, 'https://openrouter.ai/api/v1/chat/completions');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('PROVIDER_CATALOG provides full superset with explicit baseUrl and chatEndpoint', () => {
  assert.equal(PROVIDER_CATALOG.length, 37);
  assert.equal(PROVIDER_CATALOG.filter((p) => p.gatewayBuiltin).length, 23);
  const opencodeGo = getProviderPreset('opencode-go');
  assert.equal(opencodeGo?.baseUrl, 'https://opencode.ai/zen/go/v1');
  assert.equal(opencodeGo?.chatEndpoint, 'https://opencode.ai/inference/go/openai/v1/chat/completions');
  assert.equal(DEFAULT_PROTOCOL_BASE_URLS.anthropic, 'https://api.anthropic.com/v1');
});

test('shared schema guards reject embedded credentials, unsafe keys, and invalid gateway models maps', () => {
  assert.equal(validateHttpUrl('https://user:pass@api.openai.com/v1').code, 'embedded-credentials');
  assert.equal(validateHttpUrl('ftp://example.com').code, 'protocol');
  assert.equal(validateHttpUrl('https://api.openai.com/v1').ok, true);
  assert.equal(isSafeKey('__proto__'), false);
  assert.equal(isSafeKey('openrouter'), true);
  assert.equal(hasUnsafeKey(JSON.parse('{"__proto__":{"polluted":true}}')), true);
  assert.equal(validateGatewayModelsMap(JSON.parse('{"_provider_models":{"__proto__":{}}}')).ok, false);
  assert.equal(validateGatewayModelsMap({ _routing_mode: 'priority-chain' }).ok, true);
});
