import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeAddonSettingsRaw,
  parseAddonSettings,
  validateAddonSettingsStrict,
} from '../src/addon-settings.mjs';

test('parseAddonSettings leniently parses BOM, valid keys, and warns on invalid entries', () => {
  const warnings = [];
  const parsed = parseAddonSettings(
    '\uFEFF' +
      JSON.stringify({
        unknownKey: 123,
        hiddenNativeModels: ['models/gemini-old', 'gemini-old'],
        subagentTierMap: { flash: '@fast', bad: 'x' },
        subagentTypeMap: { Browser: 'INHERIT', 'bad type': 'x' },
        modelAliases: { '@fast': 'Fast Model', '@bad': '@other' },
        nativeOverflowModel: '@fast',
      }),
    (m) => warnings.push(m),
  );
  assert.deepEqual(parsed.hiddenNativeModels, ['gemini-old']);
  assert.deepEqual(parsed.subagentTierMap, { flash: '@fast' });
  assert.deepEqual(parsed.subagentTypeMap, { browser: 'inherit' });
  assert.deepEqual(parsed.modelAliases, { '@fast': 'Fast Model' });
  assert.equal(parsed.nativeOverflowModel, '@fast');
  assert.ok(warnings.some((w) => w.includes('unknownKey')));
  assert.ok(warnings.some((w) => w.includes('bad type')));
  assert.ok(warnings.some((w) => w.includes('@bad')));
});

test('validateAddonSettingsStrict rejects bad aliases, case-folded duplicates, and dangling targets', () => {
  const bad = validateAddonSettingsStrict(
    {
      modelAliases: { bad: 'Fast', '@loop': '@other', '@missing': 'Nope' },
      subagentTypeMap: { Browser: 'inherit', browser: 'Fast', coder: '@nope' },
      nativeOverflowModel: 'Missing',
    },
    { savedModelNames: ['Fast'] },
  );
  assert.equal(bad.ok, false);
  const fields = bad.errors.map((e) => e.field);
  assert.ok(fields.includes('modelAliases.bad'));
  assert.ok(fields.includes('modelAliases.@loop'));
  assert.ok(fields.includes('modelAliases.@missing'));
  assert.ok(fields.includes('subagentTypeMap.browser'));
  assert.ok(fields.includes('subagentTypeMap.coder'));
  assert.ok(fields.includes('nativeOverflowModel'));

  const ok = validateAddonSettingsStrict(
    {
      hiddenNativeModels: ['old'],
      customUnknown: { keep: true },
      modelAliases: { '@fast': 'Fast' },
      subagentTypeMap: { Browser: '@fast', Research: 'inherit' },
      nativeOverflowModel: '@fast',
    },
    { savedModelNames: ['Fast'] },
  );
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.value.customUnknown, { keep: true });
  assert.deepEqual(ok.value.hiddenNativeModels, ['old']);
  assert.deepEqual(ok.value.subagentTypeMap, { browser: '@fast', research: 'inherit' });
});

test('mergeAddonSettingsRaw preserves unknown and untouched keys while clearing empty overflow', () => {
  const merged = mergeAddonSettingsRaw(
    '\uFEFF' + JSON.stringify({ hiddenNativeModels: ['x'], subagentTierMap: { pro: 'P' }, extra: 42, nativeOverflowModel: 'Old' }),
    { subagentTypeMap: { browser: 'inherit' }, nativeOverflowModel: '' },
  );
  assert.deepEqual(merged.hiddenNativeModels, ['x']);
  assert.deepEqual(merged.subagentTierMap, { pro: 'P' });
  assert.equal(merged.extra, 42);
  assert.deepEqual(merged.subagentTypeMap, { browser: 'inherit' });
  assert.equal('nativeOverflowModel' in merged, false);
});

test('validateAddonSettingsStrict validates hiddenNativeModels and subagentTierMap', () => {
  const bad = validateAddonSettingsStrict(
    {
      hiddenNativeModels: ['gemini-old', '', 123],
      subagentTierMap: { unknown_tier: 'Fast', flash: '@missing' },
      modelAliases: {},
    },
    { savedModelNames: ['Fast'] },
  );
  assert.equal(bad.ok, false);
  const fields = bad.errors.map((e) => e.field);
  assert.ok(fields.includes('hiddenNativeModels[1]'));
  assert.ok(fields.includes('hiddenNativeModels[2]'));
  assert.ok(fields.includes('subagentTierMap.unknown_tier'));
  assert.ok(fields.includes('subagentTierMap.flash'));

  const ok = validateAddonSettingsStrict(
    {
      hiddenNativeModels: ['models/gemini-old', 'gemini-old', 'gemini-legacy'],
      subagentTierMap: { flash: '@fast', pro: 'Fast', inherit: 'inherit' },
      modelAliases: { '@fast': 'Fast' },
    },
    { savedModelNames: ['Fast'] },
  );
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.value.hiddenNativeModels, ['gemini-old', 'gemini-legacy']);
  assert.deepEqual(ok.value.subagentTierMap, { flash: '@fast', pro: 'Fast', inherit: 'inherit' });

  const merged = mergeAddonSettingsRaw(
    JSON.stringify({ extra: true, hiddenNativeModels: ['old'] }),
    { hiddenNativeModels: ['new'], subagentTierMap: { flash: 'Fast' } },
  );
  assert.equal(merged.extra, true);
  assert.deepEqual(merged.hiddenNativeModels, ['new']);
  assert.deepEqual(merged.subagentTierMap, { flash: 'Fast' });
});
