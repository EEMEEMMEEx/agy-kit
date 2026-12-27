import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  clearAddonSettingsCache,
  parseAddonSettings,
  readAddonSettings,
} from '../addonSettings';
import { mergeCloudCodeCatalog } from '../proxy/modelCatalog';
import { resolveConfiguredSubagentModel } from '../proxy/subagentModels';
import { SubagentRoutingBridge } from '../proxy/subagentRouting';
import { isNativeOverflowFailure } from '../proxy/googlePoolFailover';
import { beginDiagnosticRequest, clearDiagnostics, getDiagnostics } from '../diagnostics';
import { validateCustomModel } from '../schemaValidator';
import { readModelConfig } from '../modelStore';
import type { CustomModel } from '../proxy';

const tmpDirs: string[] = [];
afterEach(() => {
  clearAddonSettingsCache();
  clearDiagnostics();
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

describe('addonSettings parsing & caching', () => {
  it('parses BOM, hiddenNativeModels, subagentTierMap, subagentTypeMap, modelAliases, and nativeOverflowModel', () => {
    const warnings: string[] = [];
    const text =
      '\uFEFF' +
      JSON.stringify({
        hiddenNativeModels: ['models/gemini-2.5-flash', 'gemini-2.5-pro'],
        subagentTierMap: { flash: '@fast', pro: 'custom-pro', bad: 'x' },
        subagentTypeMap: { Browser: 'INHERIT', research: '@fast', 'bad type': 'x' },
        modelAliases: { '@fast': 'custom-fast', bad: 'x', '@nested': '@fast' },
        nativeOverflowModel: '@fast',
        unknownKey: 123,
      });
    const settings = parseAddonSettings(text, (m) => warnings.push(m));
    expect(settings.hiddenNativeModels).toEqual(['gemini-2.5-flash', 'gemini-2.5-pro']);
    expect(settings.subagentTierMap).toEqual({ flash: '@fast', pro: 'custom-pro' });
    expect(settings.subagentTypeMap).toEqual({ browser: 'inherit', research: '@fast' });
    expect(settings.modelAliases).toEqual({ '@fast': 'custom-fast' });
    expect(settings.nativeOverflowModel).toBe('@fast');
    expect(warnings.some((w) => w.includes('unknownKey'))).toBe(true);
    expect(warnings.some((w) => w.includes('bad type'))).toBe(true);
    expect(warnings.some((w) => w.includes('@nested'))).toBe(true);
  });

  it('caches unchanged addon_settings.json reads', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-addon-settings-'));
    tmpDirs.push(dir);
    const file = path.join(dir, 'addon_settings.json');
    fs.writeFileSync(file, JSON.stringify({ hiddenNativeModels: ['a'], unknown: true }));
    const warnings: string[] = [];
    const first = readAddonSettings(fs, file, (m) => warnings.push(m));
    const second = readAddonSettings(fs, file, (m) => warnings.push(m));
    expect(second).toBe(first);
    expect(warnings).toHaveLength(1);
  });
});

describe('hiddenNativeModels in mergeCloudCodeCatalog', () => {
  it('removes listed native IDs from picker groups while preserving entries and custom models', () => {
    const upstream = {
      models: { 'native-a': { displayName: 'A' }, 'native-b': { displayName: 'B' } },
      agentModelSorts: [{ groups: [{ modelIds: ['native-a'] }, { modelIds: ['native-b'] }] }],
    };
    const merged = mergeCloudCodeCatalog(
      upstream,
      [
        {
          slug: 'custom-x',
          mapEntry: { displayName: 'X' },
          listEntry: { name: 'models/custom-x', displayName: 'X' },
        },
      ],
      ['native-a', 'custom-x'],
    );
    expect((merged.models as Record<string, unknown>)['native-a']).toBeDefined();
    const groups = ((merged.agentModelSorts as Array<{ groups: Array<{ modelIds: string[] }> }>)[0]).groups;
    expect(groups).toHaveLength(1);
    expect(groups[0].modelIds).toEqual(['native-b', 'custom-x']);
  });
});

describe('subagentTypeMap, subagentTierMap, and @modelAliases', () => {
  const models: CustomModel[] = [
    { name: 'custom-a', displayName: 'A', provider: 'openai', apiUrl: 'https://example.com', apiKey: 'k' },
    { name: 'custom-b', displayName: 'B', provider: 'openai', apiUrl: 'https://example.com', apiKey: 'k' },
  ];
  const aliases = { '@review': 'custom-b' };
  const resolve = (selector: string) => resolveConfiguredSubagentModel(models, selector, aliases)?.name;

  it('resolves @aliases and rejects unknown aliases', () => {
    expect(resolve('@review')).toBe('custom-b');
    expect(resolve('@missing')).toBeUndefined();
  });

  it('routes browser type to inherit under custom parent and ahead of tierMap under built-in parent', () => {
    const bridge = new SubagentRoutingBridge();
    const parentBody = { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] };
    const candidate = (Model: string, TypeName = 'browser') => ({
      content: { parts: [{ functionCall: { name: 'invoke_subagent', args: { Subagents: [{ Model, Prompt: 'go', TypeName }] } } }] },
    });

    const customCtx = bridge.prepareRequest(parentBody, resolve, 'custom-a').context;
    customCtx.modelName = 'custom-a';
    customCtx.typeMap = { browser: 'inherit' };
    const emittedCustom = bridge.rewriteCandidate(candidate('flash', 'Browser'), customCtx, resolve);
    const argsCustom = emittedCustom.content.parts[0].functionCall.args.Subagents[0];
    expect(argsCustom.Model).toBe('inherit');
    expect(argsCustom.Prompt).toContain('[antigravity-subagent-route:');

    const builtinCtx = bridge.prepareRequest(parentBody, resolve).context;
    builtinCtx.tierMap = { flash: 'custom-a' };
    builtinCtx.typeMap = { browser: '@review' };
    const emittedBuiltin = bridge.rewriteCandidate(candidate('flash', 'browser'), builtinCtx, resolve);
    const promptText = emittedBuiltin.content.parts[0].functionCall.args.Subagents[0].Prompt;
    expect(bridge.prepareRequest({ contents: [{ role: 'user', parts: [{ text: promptText }] }] }, resolve).modelName).toBe('custom-b');
  });
});

describe('nativeOverflowModel failure check & native Diagnostics', () => {
  it('triggers overflow on 429 and RESOURCE_EXHAUSTED, never on 403', () => {
    expect(isNativeOverflowFailure(429, '')).toBe(true);
    expect(isNativeOverflowFailure(400, JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED' } }))).toBe(true);
    expect(isNativeOverflowFailure(403, JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED' } }))).toBe(false);
    expect(isNativeOverflowFailure(400, JSON.stringify({ error: { status: 'INVALID_ARGUMENT' } }))).toBe(false);
  });

  it('records native route, requestedModel, and overflowFrom in diagnostics', () => {
    const nativeReq = beginDiagnosticRequest({ model: 'gemini-2.5-pro', provider: 'google', stream: true, kind: 'native' });
    nativeReq.finish({ outcome: 'succeeded', status: 200, route: 'account-pool' });
    const overflowReq = beginDiagnosticRequest({
      model: 'custom-a',
      provider: 'openai',
      stream: false,
      overflowFrom: 'gemini-2.5-pro',
      requestedModel: 'models/gemini-2.5-pro',
    });
    overflowReq.finish({ outcome: 'succeeded', status: 200 });
    const snap = getDiagnostics();
    expect(snap.requests[0]).toMatchObject({
      model: 'custom-a',
      overflowFrom: 'gemini-2.5-pro',
      requestedModel: 'models/gemini-2.5-pro',
    });
    expect(snap.requests[1]).toMatchObject({
      model: 'gemini-2.5-pro',
      kind: 'native',
      route: 'account-pool',
    });
  });
});

describe('v2.2.0 gaps: UTF-8 BOM in modelStore & max reasoningEffort', () => {
  it('reads custom_models.json saved with a UTF-8 BOM', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-bom-'));
    tmpDirs.push(dir);
    const file = path.join(dir, 'custom_models.json');
    fs.writeFileSync(file, '\uFEFF' + JSON.stringify({ models: [{ name: 'm1', provider: 'openai', apiUrl: 'https://example.com' }] }));
    expect(readModelConfig(file)).toHaveLength(1);
    expect(readModelConfig(file)[0].name).toBe('m1');
  });

  it('accepts max reasoningEffort in schemaValidator', () => {
    const result = validateCustomModel({
      name: 'models/max-test',
      provider: 'openai',
      apiUrl: 'https://api.openai.com/v1/chat/completions',
      apiKey: 'sk-test',
      reasoningEffort: 'max',
    });
    expect(result.valid).toBe(true);
  });
});
