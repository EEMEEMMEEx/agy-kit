import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  MASK_PLACEHOLDER,
  REDACTED_PLACEHOLDER,
  createCustomModelRecord,
  fromPatcherModelEntry,
  isMaskedSecret,
  maskApiKey,
  redactModelRecord,
  toGatewayProviderRoute,
  toPatcherModelEntry,
  toPluginModelRecord,
  toPluginPublicModel,
} from '../src/model-store.mjs';
import { createFileModelStore } from '../src/node/model-store.mjs';
import { syncKitConfigToTargets } from '../src/node/config-sync.mjs';
import { kitPaths } from '../src/node/paths.mjs';

test('maskApiKey and isMaskedSecret handle all secret formats consistently', () => {
  assert.equal(maskApiKey(''), '');
  assert.equal(maskApiKey('short123'), '****');
  assert.equal(maskApiKey('sk-1234567890abcd'), 'sk-1...abcd');
  assert.equal(maskApiKey('sk-1...abcd'), 'sk-1...abcd');

  assert.equal(isMaskedSecret('sk-1...abcd'), true);
  assert.equal(isMaskedSecret(MASK_PLACEHOLDER), true);
  assert.equal(isMaskedSecret(REDACTED_PLACEHOLDER), true);
  assert.equal(isMaskedSecret('[redacted]'), true);
  assert.equal(isMaskedSecret('****'), true);
  assert.equal(isMaskedSecret('sk-real-secret-key'), false);
  assert.equal(isMaskedSecret(''), false);
});

test('redactModelRecord masks apiKey, customHeaders, and googleAccounts without mutating input', () => {
  const original = {
    id: 'm1',
    name: 'Test',
    apiKey: 'sk-super-secret-9999',
    customHeaders: { 'X-Auth': 'Bearer xyz' },
    googleAccounts: [{ id: 'g1', email: 'a@b.c', accessToken: 'tok-1', refreshToken: 'ref-1', clientSecret: 'sec-1' }],
  };
  const redacted = redactModelRecord(original, { placeholder: MASK_PLACEHOLDER });
  assert.equal(redacted.apiKey, MASK_PLACEHOLDER);
  assert.equal(redacted.customHeaders['X-Auth'], MASK_PLACEHOLDER);
  assert.equal(redacted.googleAccounts[0].accessToken, MASK_PLACEHOLDER);
  assert.equal(redacted.googleAccounts[0].refreshToken, MASK_PLACEHOLDER);
  assert.equal(redacted.googleAccounts[0].clientSecret, MASK_PLACEHOLDER);
  assert.equal(redacted.googleAccounts[0].email, 'a@b.c');
  assert.equal(original.apiKey, 'sk-super-secret-9999');
});

test('fromPatcherModelEntry <-> toPatcherModelEntry round-trips losslessly', () => {
  const patcherEntry = {
    name: 'models/custom-gpt4o',
    externalModelName: 'gpt-4o',
    displayName: 'GPT-4o Custom',
    description: 'Primary workhorse',
    provider: 'openai',
    apiFormat: 'openai',
    apiUrl: 'https://api.openai.com/v1/chat/completions',
    apiKey: 'sk-test-1234567890',
    enabled: true,
    customHeaders: { 'X-Org': 'acme' },
    nativeRoles: ['orchestrator'],
    googleAccounts: [],
    supportsVision: true,
    fallbackModels: ['models/fallback-1'],
    updatedAt: '2026-12-09T00:00:00.000Z',
  };

  const canonical = fromPatcherModelEntry(patcherEntry);
  assert.equal(canonical.provider, 'openai');
  assert.equal(canonical.modelId, 'gpt-4o');
  assert.equal(canonical.displayName, 'GPT-4o Custom');
  assert.equal(canonical.description, 'Primary workhorse');

  const roundTripped = toPatcherModelEntry(canonical);
  assert.equal(roundTripped.name, 'models/custom-gpt4o');
  assert.equal(roundTripped.externalModelName, 'gpt-4o');
  assert.equal(roundTripped.displayName, 'GPT-4o Custom');
  assert.equal(roundTripped.description, 'Primary workhorse');
  assert.deepEqual(roundTripped.nativeRoles, ['orchestrator']);
  assert.equal(roundTripped.supportsVision, true);
  assert.deepEqual(roundTripped.fallbackModels, ['models/fallback-1']);

  const pluginRec = toPluginModelRecord(canonical);
  assert.equal(pluginRec.protocol, 'openai');
  assert.deepEqual(pluginRec.models, ['gpt-4o']);

  const pub = toPluginPublicModel(canonical);
  assert.equal(pub.hasApiKey, true);
  assert.equal(pub.apiKeyPreview, 'sk-t...7890');

  const route = toGatewayProviderRoute(canonical);
  assert.deepEqual(route['openai::gpt-4o'], {
    provider: 'openai',
    model: 'gpt-4o',
    apiFormat: 'openai',
    baseUrl: 'https://api.openai.com/v1/chat/completions',
  });
});

test('createFileModelStore supports injectable SecretCodec and preserves secrets on masked upsert', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-model-store-'));
  try {
    const filePath = path.join(tmpDir, 'models.json');
    const codec = {
      encryptString: (v) => `enc:${Buffer.from(v, 'utf8').toString('base64')}`,
      decryptString: (v) => (v.startsWith('enc:') ? Buffer.from(v.slice(4), 'base64').toString('utf8') : v),
    };
    const store = createFileModelStore({ filePath, codec });
    const record = createCustomModelRecord({
      id: 'cm_1',
      name: 'My Model',
      provider: 'openai',
      apiFormat: 'openai',
      apiUrl: 'https://api.openai.com/v1/chat/completions',
      modelId: 'gpt-4o',
      apiKey: 'sk-secret-key-9999',
    });

    store.upsert(record);
    const onDisk = fs.readFileSync(filePath, 'utf8');
    assert.doesNotMatch(onDisk, /sk-secret-key-9999/);
    assert.match(onDisk, /enc:/);

    const readBack = store.findById('cm_1');
    assert.equal(readBack.apiKey, 'sk-secret-key-9999');

    // Upserting with masked key must NOT overwrite stored secret
    store.upsert({ ...record, name: 'My Model Renamed', apiKey: 'sk-s...9999' });
    const afterUpdate = store.findById('cm_1');
    assert.equal(afterUpdate.name, 'My Model Renamed');
    assert.equal(afterUpdate.apiKey, 'sk-secret-key-9999');

    const redacted = store.redacted();
    assert.equal(redacted[0].apiKey, 'sk-s...9999');

    assert.equal(store.remove('cm_1'), 0);
    assert.equal(store.read().length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('syncKitConfigToTargets projects custom models into plugin providers, gatewayRoutes, and redacted patcherEntries', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-sync-models-'));
  try {
    const kit = kitPaths({ home, env: {} });
    const customModelsPath = path.join(kit.pluginDataDir, 'kit-custom-models.json');
    const store = createFileModelStore({ filePath: customModelsPath, schemaVersion: 1 });
    store.upsert({
      id: 'cm_custom1',
      name: 'Local Llama',
      provider: 'ollama',
      apiFormat: 'openai',
      apiUrl: 'http://127.0.0.1:11434/v1/chat/completions',
      modelId: 'llama3.3',
      apiKey: 'sk-local-secret-1234',
      enabled: true,
    });

    const result = syncKitConfigToTargets({ home, env: {} });
    assert.equal(result.ok, true);
    assert.equal(result.customModelCount, 1);
    assert.ok(result.gatewayRoutes['ollama::llama3.3']);
    assert.equal(result.patcherEntries.length, 1);
    assert.equal(result.patcherEntries[0].name, 'models/llama3.3');
    assert.equal(result.patcherEntries[0].apiKey, 'sk-l...1234');

    const pluginProviders = JSON.parse(fs.readFileSync(result.pluginProvidersPath, 'utf8'));
    assert.ok(pluginProviders.providers.some((p) => p.id === 'cm_custom1' && p.source === 'kit-custom-models'));

    // Disabling the custom model prunes the obsolete projection on the next sync
    store.upsert({
      id: 'cm_custom1',
      name: 'Local Llama',
      provider: 'ollama',
      apiFormat: 'openai',
      apiUrl: 'http://127.0.0.1:11434/v1/chat/completions',
      modelId: 'llama3.3',
      enabled: false,
    });
    const afterDisable = syncKitConfigToTargets({ home, env: {} });
    assert.equal(afterDisable.customModelCount, 0);
    const updatedProviders = JSON.parse(fs.readFileSync(afterDisable.pluginProvidersPath, 'utf8'));
    assert.equal(updatedProviders.providers.some((p) => p.id === 'cm_custom1'), false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('createFileModelStore propagates malformed JSON errors and preserves redacted header/account secrets on upsert', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-model-guard-'));
  try {
    const brokenPath = path.join(dir, 'broken.json');
    fs.writeFileSync(brokenPath, '{not-valid-json', 'utf8');
    const brokenStore = createFileModelStore({ filePath: brokenPath });
    assert.throws(() => brokenStore.read());
    assert.throws(() =>
      brokenStore.upsert({
        id: 'cm_1',
        name: 'Test',
        provider: 'openai',
        apiUrl: 'https://api.openai.com/v1/chat/completions',
        modelId: 'gpt-4o',
      }),
    );
    assert.equal(fs.readFileSync(brokenPath, 'utf8'), '{not-valid-json');

    const storePath = path.join(dir, 'models.json');
    const store = createFileModelStore({ filePath: storePath });
    store.upsert({
      id: 'cm_sec',
      name: 'Secure Model',
      provider: 'google',
      apiFormat: 'google',
      apiUrl: 'https://generativelanguage.googleapis.com/v1beta',
      modelId: 'gemini-2.5-pro',
      apiKey: 'AIzaSyRealSecretKey9999',
      customHeaders: { Authorization: 'Bearer real-token-123' },
      extensions: {
        googleAccounts: [{ email: 'u@example.com', refreshToken: 'real-refresh-456', accessToken: 'real-access-789' }],
      },
    });
    const redacted = store.redacted()[0];
    redacted.name = 'Secure Model Renamed';
    store.upsert(redacted);
    const reloaded = store.findById('cm_sec');
    assert.equal(reloaded.name, 'Secure Model Renamed');
    assert.equal(reloaded.apiKey, 'AIzaSyRealSecretKey9999');
    assert.equal(reloaded.customHeaders.Authorization, 'Bearer real-token-123');
    assert.equal(reloaded.extensions.googleAccounts[0].refreshToken, 'real-refresh-456');
    assert.equal(reloaded.extensions.googleAccounts[0].accessToken, 'real-access-789');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
