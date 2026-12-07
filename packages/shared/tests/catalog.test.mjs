import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  UNIFIED_PROVIDERS,
  getUnifiedProvider,
  resolveUnifiedPricing,
  writeKitConfig,
  syncKitConfigToTargets,
} from '../src/catalog.mjs';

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
