import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readAddonSettingsState, readSavedModelNames, saveAddonSettings } from '../lib/addon-settings-store.mjs';

test('readSavedModelNames exposes names only and never leaks credentials', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-addon-editor-'));
  try {
    const modelsFile = path.join(dir, 'custom_models.json');
    fs.writeFileSync(
      modelsFile,
      JSON.stringify({
        models: [
          { name: 'Fast Custom', apiKey: 'sk-SUPER-SECRET', apiUrl: 'https://secret.example/v1' },
          { name: 'Deep Custom', apiKey: 'sk-ANOTHER-SECRET' },
        ],
      }),
    );
    const names = readSavedModelNames(modelsFile);
    assert.deepEqual(names, ['Fast Custom', 'Deep Custom']);
    const state = readAddonSettingsState({ appDataDir: dir });
    assert.equal(JSON.stringify(state).includes('SECRET'), false);
    assert.deepEqual(state.savedModelNames, ['Fast Custom', 'Deep Custom']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('saveAddonSettings enforces optimistic concurrency, strict validation, .bak backup, and key preservation', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-addon-editor-'));
  try {
    fs.writeFileSync(
      path.join(dir, 'custom_models.json'),
      JSON.stringify({ models: [{ name: 'Fast Custom', apiKey: 'sk-secret' }] }),
    );
    const settingsFile = path.join(dir, 'addon_settings.json');
    fs.writeFileSync(
      settingsFile,
      '\uFEFF' + JSON.stringify({ hiddenNativeModels: ['gemini-old'], keepMe: true }),
    );

    const initial = readAddonSettingsState({ appDataDir: dir });

    // Stale hash -> 409 conflict.
    const conflict = saveAddonSettings(
      { expectedHash: '0'.repeat(64), patch: { nativeOverflowModel: 'Fast Custom' } },
      { appDataDir: dir },
    );
    assert.equal(conflict.ok, false);
    assert.equal(conflict.status, 409);
    assert.equal(conflict.conflict, true);

    // Invalid alias target -> 400.
    const invalid = saveAddonSettings(
      { expectedHash: initial.hash, patch: { modelAliases: { '@fast': 'Does Not Exist' } } },
      { appDataDir: dir },
    );
    assert.equal(invalid.ok, false);
    assert.equal(invalid.status, 400);

    // Valid save creates .bak, strips BOM, preserves unknown/untouched keys.
    const saved = saveAddonSettings(
      {
        expectedHash: initial.hash,
        patch: {
          modelAliases: { '@fast': 'Fast Custom' },
          subagentTypeMap: { Browser: '@fast' },
          nativeOverflowModel: '@fast',
        },
      },
      { appDataDir: dir },
    );
    assert.equal(saved.ok, true);
    assert.ok(fs.existsSync(saved.backupPath));
    const diskText = fs.readFileSync(settingsFile, 'utf8');
    assert.equal(diskText.startsWith('\uFEFF'), false);
    const diskJson = JSON.parse(diskText);
    assert.deepEqual(diskJson.hiddenNativeModels, ['gemini-old']);
    assert.equal(diskJson.keepMe, true);
    assert.deepEqual(diskJson.modelAliases, { '@fast': 'Fast Custom' });
    assert.deepEqual(diskJson.subagentTypeMap, { browser: '@fast' });
    assert.equal(diskJson.nativeOverflowModel, '@fast');

    // Update hiddenNativeModels and subagentTierMap while keeping previous routing keys intact.
    const saved2 = saveAddonSettings(
      {
        expectedHash: saved.hash,
        patch: {
          hiddenNativeModels: ['models/gemini-old', 'gemini-legacy'],
          subagentTierMap: { flash: '@fast', pro: 'Fast Custom' },
        },
      },
      { appDataDir: dir },
    );
    assert.equal(saved2.ok, true);
    assert.deepEqual(saved2.settings.hiddenNativeModels, ['gemini-old', 'gemini-legacy']);
    assert.deepEqual(saved2.settings.subagentTierMap, { flash: '@fast', pro: 'Fast Custom' });
    assert.deepEqual(saved2.settings.modelAliases, { '@fast': 'Fast Custom' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
