import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildOpenCodeGoQuotaSnapshot,
  classifyBudgetAlert,
  createCycleBaselineSnapshot,
  isOpenCodeGoApiUrl,
  readOpenCodeGoConfiguredModels,
  readUsageLedger,
  resolveBillingCycle
} from '../lib/opencode-go-quota.mjs';
import { DEFAULT_SETTINGS, normalizeSettings } from '../lib/settings.mjs';
import { parseOpenCodeGoLimits, parseOpenCodeGoPricing } from '../lib/pricing.mjs';

test('settings validate openCodeGoPlan and default to go', () => {
  assert.equal(DEFAULT_SETTINGS.openCodeGoPlan, 'go');
  assert.equal(normalizeSettings({ openCodeGoPlan: 'go-plus' }).openCodeGoPlan, 'go-plus');
  assert.equal(normalizeSettings({ openCodeGoPlan: 'go-teams' }).openCodeGoPlan, 'go-teams');
  assert.equal(normalizeSettings({ openCodeGoPlan: 'invalid-plan' }).openCodeGoPlan, 'go');
});

test('isOpenCodeGoApiUrl accepts only opencode.ai /inference/go or /zen/go paths', () => {
  assert.equal(isOpenCodeGoApiUrl('https://opencode.ai/inference/go/openai/v1/chat/completions'), true);
  assert.equal(isOpenCodeGoApiUrl('https://opencode.ai/zen/go/v1/messages'), true);
  assert.equal(isOpenCodeGoApiUrl('https://opencode.ai/inference/openai/v1/chat/completions'), false);
  assert.equal(isOpenCodeGoApiUrl('https://evil.example/inference/go/openai/v1'), false);
  assert.equal(isOpenCodeGoApiUrl('not-a-url'), false);
});

test('buildOpenCodeGoQuotaSnapshot filters Go models, subtracts cachedTokens, hides secrets, and handles unlimited/missing limits', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-opencode-go-quota-'));
  try {
    writeFileSync(join(dir, 'custom_models.json'), '\uFEFF' + JSON.stringify({
      models: [
        {
          name: 'models/custom/deepseek-v4.1-flash',
          provider: 'custom',
          externalModelName: 'deepseek-v4.1-flash',
          apiUrl: 'https://opencode.ai/inference/go/openai/v1/',
          apiKey: 'SECRET_KEY_SHOULD_NEVER_LEAK',
          customHeaders: { 'x-secret': 'TOP_SECRET' }
        },
        {
          name: 'models/custom/subq-savant-1.4-free',
          provider: 'custom',
          externalModelName: 'subq-savant-1.4-free',
          apiUrl: 'https://opencode.ai/inference/go/openai/v1/'
        },
        {
          name: 'models/custom/gpt-6.3-astra',
          provider: 'custom',
          externalModelName: 'gpt-6.3-astra',
          apiUrl: 'https://other-provider.example/v1'
        }
      ]
    }));
    writeFileSync(join(dir, 'usage_ledger.json'), JSON.stringify({
      version: 1,
      models: {
        'deepseek-v4.1-flash': {
          requests: 5,
          measuredRequests: 5,
          inputTokens: 1_000_000,
          cachedTokens: 400_000,
          outputTokens: 100_000,
          estimatedCostUsd: 0,
          budgetExceededCount: 0
        },
        'deepseek-v4-1-flash': {
          requests: 2,
          measuredRequests: 2,
          inputTokens: 500_000,
          cachedTokens: 100_000,
          outputTokens: 50_000,
          estimatedCostUsd: 0,
          budgetExceededCount: 1
        },
        'subq-savant-1.4-free': {
          requests: 1,
          measuredRequests: 1,
          inputTokens: 30_000,
          cachedTokens: 0,
          outputTokens: 100,
          estimatedCostUsd: 0,
          budgetExceededCount: 0
        },
        'gpt-6.3-astra': {
          requests: 99,
          measuredRequests: 99,
          inputTokens: 5_000_000,
          cachedTokens: 0,
          outputTokens: 200_000,
          estimatedCostUsd: 42,
          budgetExceededCount: 0
        }
      }
    }));

    const payload = {
      data: [
        {
          id: 'deepseek-v4.1-flash',
          type: 'chat',
          cost: { text: { input: { price: 0.15, cache: { read: 0.003 } }, output: { price: 0.6 } } },
          go: { monthly_usage: { go: 100, 'go-plus': 200, 'go-teams': 105 } }
        },
        {
          id: 'subq-savant-1.4-free',
          type: 'chat',
          cost: { text: { input: { price: 0 }, output: { price: 0 } } },
          go: { training: true }
        }
      ]
    };
    const rates = parseOpenCodeGoPricing(payload);
    const limits = parseOpenCodeGoLimits(payload);

    assert.deepEqual(readOpenCodeGoConfiguredModels(dir).map(m => m.id), [
      'deepseek-v4.1-flash',
      'subq-savant-1.4-free'
    ]);
    assert.equal(readUsageLedger(dir).present, true);

    const snap = buildOpenCodeGoQuotaSnapshot({
      appDataDir: dir,
      rates,
      opencodeLimits: limits,
      plan: 'go-plus',
      checkedAt: '2026-12-22T00:00:00Z'
    });
    assert.equal(snap.available, true);
    assert.equal(snap.plan, 'go-plus');
    assert.equal(snap.models.length, 2);
    assert.equal(JSON.stringify(snap).includes('SECRET_KEY'), false);
    assert.equal(JSON.stringify(snap).includes('TOP_SECRET'), false);

    // Merged deepseek totals: input=1.5M (cached=0.5M, uncached=1.0M), output=0.15M
    // Expected USD = 1.0 * 0.15 + 0.5 * 0.003 + 0.15 * 0.6 = 0.15 + 0.0015 + 0.09 = 0.2415
    const ds = snap.models[0];
    assert.equal(ds.id, 'deepseek-v4.1-flash');
    assert.equal(ds.requests, 7);
    assert.equal(ds.uncachedInputTokens, 1_000_000);
    assert.equal(ds.cachedTokens, 500_000);
    assert.equal(ds.outputTokens, 150_000);
    assert.ok(Math.abs(ds.estimatedCostUsd - 0.2415) < 1e-10, `got ${ds.estimatedCostUsd}`);
    assert.equal(ds.limitUsd, 200);
    assert.equal(ds.budgetExceededCount, 1);
    assert.ok(Math.abs(ds.remainingFraction - (1 - 0.2415 / 200)) < 1e-10);

    const free = snap.models[1];
    assert.equal(free.id, 'subq-savant-1.4-free');
    assert.equal(free.unlimited, true);
    assert.equal(free.limitUsd, null);
    assert.equal(free.remainingFraction, null);

    // Missing limits case
    const noLimits = buildOpenCodeGoQuotaSnapshot({
      appDataDir: dir,
      rates,
      opencodeLimits: [],
      plan: 'go'
    });
    assert.equal(noLimits.hasLimits, false);
    assert.equal(noLimits.models[0].limitMissing, true);
    assert.equal(noLimits.models[0].limitUsd, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Quotas renders OpenCode Go section with plan toggle, unlimited model, disclaimer, and no middle dot', () => {
  const source = readFileSync(new URL('../lib/native-panels.js', import.meta.url), 'utf8');
  const changes = [];
  let hookIdx = 0;
  const hooks = [];
  const React = {
    Fragment: Symbol('Fragment'),
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat() }),
    useState: init => {
      const i = hookIdx++;
      if (!(i in hooks)) hooks[i] = typeof init === 'function' ? init() : init;
      return [hooks[i], next => { hooks[i] = typeof next === 'function' ? next(hooks[i]) : next; }];
    },
    useEffect: () => {},
    useMemo: fn => fn(),
    useRef: init => ({ current: init })
  };
  const context = {
    React,
    URL,
    Intl,
    Date,
    Math,
    Number,
    Object,
    Array,
    String,
    Boolean,
    Set,
    Map,
    JSON,
    console,
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    window: { addEventListener() {}, removeEventListener() {} },
    location: { pathname: '/' },
    document: { createElement: () => ({ dataset: {}, remove() {} }), head: { append() {} }, querySelector: () => null },
    UP: 'row',
    TP: 'card',
    VP: 'section',
    Uy: 'button',
    XP: 'switch',
    k0: 'disclosure',
    dq: props => ({ type: 'icon', props, children: [] }),
    Sy: 'tooltip',
    HC: 'popover',
    IC: 'popover-trigger',
    JC: 'popover-content',
    kT: 'select',
    lT: 'select-trigger',
    mT: 'select-menu',
    nT: 'select-item',
    globalThis: null
  };
  context.globalThis = context;
  context.__agyDashboard = {
    subscriptionIdentity: () => ({ id: 'pro', family: 'pro', style: 'pro', label: 'Google AI Pro' }),
    modelIdentity: v => ({ id: String(v || '').toLowerCase(), effort: '' })
  };
  vm.runInNewContext(source, context);
  const requests = [];
  const currentOpts = { language: 'en', currency: 'USD', multiAccount: false, openCodeGoPlan: 'go' };
  const env = {
    t: s => s,
    subscribe: () => () => {},
    revision: () => 0,
    options: () => currentOpts,
    capabilities: () => ({ subscription: { id: 'pro', label: 'Google AI Pro' } }),
    accounts: () => null,
    account: () => ({ groups: [] }),
    estimates: () => [],
    change: patch => { Object.assign(currentOpts, patch); changes.push(patch); },
    request: async method => { requests.push(method); return {}; },
    loadDashboard: async () => {},
    refreshState: async () => {},
    dashboard: () => ({
      openCodeGoQuota: {
        available: true,
        plan: 'go',
        hasLimits: true,
        ledgerPresent: true,
        models: [
          {
            id: 'deepseek-v4.1-flash',
            requests: 7,
            inputTokens: 565721,
            uncachedInputTokens: 357337,
            cachedTokens: 208384,
            outputTokens: 13024,
            estimatedCostUsd: 0.062,
            costSource: 'opencode-go',
            monthlyUsage: { go: 100, 'go-plus': 200, 'go-teams': 105 },
            limitUsd: 100,
            remainingUsd: 99.938,
            usedFraction: 0.00062,
            remainingFraction: 0.99938,
            overLimit: false,
            unlimited: false,
            limitMissing: false,
            budgetExceededCount: 0,
            note: 'Base off-peak rate (peak x2)'
          },
          {
            id: 'subq-savant-1.4-free',
            requests: 1,
            inputTokens: 33849,
            uncachedInputTokens: 33849,
            cachedTokens: 0,
            outputTokens: 66,
            estimatedCostUsd: 0,
            costSource: 'opencode-go',
            monthlyUsage: { go: null, 'go-plus': null, 'go-teams': null },
            limitUsd: null,
            remainingUsd: null,
            usedFraction: null,
            remainingFraction: null,
            overLimit: false,
            unlimited: true,
            limitMissing: false,
            budgetExceededCount: 0,
            note: null
          }
        ]
      }
    })
  };
  const panels = context.__agyPanels(env);
  const find = (node, testId) => {
    if (!node || typeof node !== 'object') return null;
    if (node.props?.['data-testid'] === testId) return node;
    for (const c of node.children || []) {
      const hit = find(c, testId);
      if (hit) return hit;
    }
    return null;
  };
  const collectText = node => {
    if (node == null || typeof node === 'boolean') return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(collectText).join('');
    return (node.children || []).map(collectText).join('');
  };

  hookIdx = 0;
  const tree = panels.Quotas();
  assert.ok(find(tree, 'agy-opencode-go-quota'));
  const dsCard = find(tree, 'agy-opencode-go-model-deepseek-v4.1-flash');
  const freeCard = find(tree, 'agy-opencode-go-model-subq-savant-1.4-free');
  assert.ok(dsCard);
  assert.ok(freeCard);
  const allText = collectText(find(tree, 'agy-opencode-go-quota'));
  assert.ok(allText.includes('$0.06 / $100.00'));
  assert.ok(allText.includes('Unlimited'));
  assert.ok(allText.includes('usage_ledger.json'));
  assert.equal(allText.includes('\u00b7'), false);

  find(tree, 'agy-opencode-go-plan-go-plus').props.onClick();
  assert.equal(JSON.stringify(changes), JSON.stringify([{ openCodeGoPlan: 'go-plus' }]));
  hookIdx = 0;
  const plusTree = panels.Quotas();
  assert.ok(collectText(find(plusTree, 'agy-opencode-go-quota')).includes('$0.06 / $200.00'));
  find(plusTree, 'agy-opencode-go-refresh').props.onClick();
  assert.equal(JSON.stringify(requests), JSON.stringify(['pricing.refresh']));
});

test('resolveBillingCycle clamps month-end days, classifyBudgetAlert detects 80%/100%, and cycleBaseline subtracts deltas safely', () => {
  assert.equal(DEFAULT_SETTINGS.openCodeGoBillingDay, null);
  assert.equal(normalizeSettings({ openCodeGoBillingDay: 15 }).openCodeGoBillingDay, 15);
  assert.equal(normalizeSettings({ openCodeGoBillingDay: 32 }).openCodeGoBillingDay, null);
  assert.equal(normalizeSettings({ openCodeGoBillingDay: 0 }).openCodeGoBillingDay, null);

  // Feb non-leap year clamps billingDay 31 -> 2027-02-28
  const feb = resolveBillingCycle('2027-02-28T12:00:00Z', 31);
  assert.equal(feb.cycleKey, '2027-02-28');
  assert.equal(feb.nextResetAt, '2027-03-31T00:00:00.000Z');
  const mid = resolveBillingCycle('2027-02-10T12:00:00Z', 31);
  assert.equal(mid.cycleKey, '2027-01-31');

  assert.equal(classifyBudgetAlert(79.9, 100, 0), 'none');
  assert.equal(classifyBudgetAlert(80, 100, 0), 'warning');
  assert.equal(classifyBudgetAlert(100, 100, 0), 'exceeded');
  assert.equal(classifyBudgetAlert(5, 100, 1), 'exceeded');
  assert.equal(classifyBudgetAlert(5, null, 0), 'none');

  const dir = mkdtempSync(join(tmpdir(), 'agy-go-cycle-'));
  try {
    writeFileSync(join(dir, 'custom_models.json'), JSON.stringify({
      models: [{ name: 'models/opencode-go/deepseek-v4.1-flash', provider: 'opencode-go', apiUrl: 'https://opencode.ai/inference/go/openai/v1', externalModelName: 'deepseek-v4.1-flash' }]
    }));
    writeFileSync(join(dir, 'usage_ledger.json'), JSON.stringify({
      models: { 'deepseek-v4.1-flash': { requests: 10, measuredRequests: 10, inputTokens: 100000, outputTokens: 10000, cachedTokens: 0, estimatedCostUsd: 80 } }
    }));
    const baseline = createCycleBaselineSnapshot(dir, '2027-02-01', '2027-02-01T00:00:00Z');
    // After baseline snapshot, simulate additional usage -> delta should be 20 req / 100000 in / $20
    writeFileSync(join(dir, 'usage_ledger.json'), JSON.stringify({
      models: { 'deepseek-v4.1-flash': { requests: 30, measuredRequests: 30, inputTokens: 200000, outputTokens: 20000, cachedTokens: 0, estimatedCostUsd: 100 } }
    }));
    const snap = buildOpenCodeGoQuotaSnapshot({
      appDataDir: dir,
      opencodeLimits: [{ model: 'deepseek-v4.1-flash', monthlyUsage: { go: 100 } }],
      billingDay: 1,
      cycleBaseline: baseline,
      now: '2027-02-15T00:00:00Z'
    });
    assert.equal(snap.cycle.hasBaseline, true);
    assert.equal(snap.cycle.isPartial, false);
    assert.equal(snap.models[0].requests, 20);
    assert.equal(snap.models[0].baselineApplied, true);
    assert.equal(snap.models[0].estimatedCostUsd, 20);
    assert.equal(snap.models[0].alertLevel, 'none');

    // Without baseline, cumulative $100 vs $100 cap triggers exceeded alert
    const unbaselined = buildOpenCodeGoQuotaSnapshot({
      appDataDir: dir,
      opencodeLimits: [{ model: 'deepseek-v4.1-flash', monthlyUsage: { go: 100 } }],
      billingDay: 1,
      now: '2027-02-15T00:00:00Z'
    });
    assert.equal(unbaselined.cycle.isPartial, true);
    assert.equal(unbaselined.totals.alertLevel, 'exceeded');
    assert.equal(unbaselined.totals.exceededCount, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
