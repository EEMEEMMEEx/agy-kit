import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createExchangeRateStore, createPricingStore, CURRENCIES, CURRENCY_META, DEFAULT_CNY_RATE, DEFAULT_FX_RATES,
  DEFAULT_GATEWAY_API_PORT, estimateCacheSavingsUsd, estimateCost, formatCurrency, FX_CURRENCIES, isValidFxRate,
  KNOWN_PRICING_MODELS, OPENCODE_GO_DOCS, OPENCODE_GO_SOURCE, parseExchangeRate, parseExchangeRates,
  parseGatewayPricing, parseOfficialPricing, parseOpenCodeGoLimits, parseOpenCodeGoPricing, PRICE_CURRENCY, PRICE_UNIT,
  resolveGatewayConfig, resolveModelRate, stripCustomPrefix, validatePriceOverride
} from '../lib/pricing.mjs';
import { nativeSource, startNativeIntegration } from '../lib/native-host.mjs';
import { createSettingsStore } from '../lib/settings.mjs';

test('CURRENCIES, CURRENCY_META, and formatCurrency support all 16 global currencies including zero-decimal formatting', () => {
  assert.deepEqual([...CURRENCIES], ['USD', 'CNY', 'HKD', 'TWD', 'EUR', 'GBP', 'JPY', 'KRW', 'THB', 'SGD', 'CAD', 'AUD', 'BRL', 'TRY', 'VND', 'RUB']);
  assert.equal(FX_CURRENCIES.length, 15);
  assert.equal(DEFAULT_CNY_RATE, 6.7);
  assert.equal(DEFAULT_FX_RATES.CNY, 6.7);
  assert.equal(DEFAULT_FX_RATES.THB, 34.5);
  assert.equal(DEFAULT_FX_RATES.JPY, 150);
  assert.equal(DEFAULT_FX_RATES.KRW, 1380);
  assert.equal(DEFAULT_FX_RATES.VND, 25400);

  // Two-decimal currencies
  assert.equal(formatCurrency(10, 'USD'), '$10.00');
  assert.equal(formatCurrency(0.0008, 'USD'), '$0.0008');
  assert.equal(formatCurrency(10, 'CNY'), '¥67.00');
  assert.equal(formatCurrency(10, 'CNY', 7.5), '¥75.00');
  assert.equal(formatCurrency(10, 'CNY', { CNY: 7.2 }), '¥72.00');
  assert.equal(formatCurrency(10, 'HKD'), 'HK$78.00');
  assert.equal(formatCurrency(10, 'TWD'), 'NT$325.00');
  assert.equal(formatCurrency(10, 'EUR'), '€9.20');
  assert.equal(formatCurrency(10, 'GBP'), '£7.90');
  assert.equal(formatCurrency(10, 'THB'), '฿345.00');
  assert.equal(formatCurrency(10, 'SGD'), 'S$13.40');
  assert.equal(formatCurrency(10, 'CAD'), 'C$13.80');
  assert.equal(formatCurrency(10, 'AUD'), 'A$15.40');
  assert.equal(formatCurrency(10, 'BRL'), 'R$58.00');
  assert.equal(formatCurrency(10, 'TRY'), '₺345.00');
  assert.equal(formatCurrency(10, 'RUB'), '₽960.00');

  // Zero-decimal currencies (JPY, KRW, VND): no .00 clutter for >= 1, clean small values for < 1
  assert.equal(formatCurrency(0, 'JPY'), '¥0');
  assert.equal(formatCurrency(10, 'JPY'), '¥1,500');
  assert.equal(formatCurrency(0.00267, 'JPY'), '¥0.4');
  assert.equal(formatCurrency(0.0008, 'JPY'), '¥0.12');
  assert.equal(formatCurrency(0.00001, 'JPY'), '< ¥0.01');
  assert.equal(formatCurrency(10, 'KRW'), '₩13,800');
  assert.equal(formatCurrency(10, 'VND'), '₫254,000');
  assert.equal(formatCurrency(10, 'JPY', { JPY: 155 }), '¥1,550');

  // Invalid inputs & fallback behavior
  assert.equal(formatCurrency(null, 'EUR'), '-');
  assert.equal(formatCurrency(10, 'UNKNOWN'), '$10.00');
  assert.equal(formatCurrency(10, 'EUR', { EUR: -5 }), '€9.20');
  assert.equal(isValidFxRate(0.92, 'EUR'), true);
  assert.equal(isValidFxRate(50, 'EUR'), false);
  assert.equal(CURRENCY_META.JPY.decimals, 0);
  assert.equal(CURRENCY_META.KRW.decimals, 0);
  assert.equal(CURRENCY_META.VND.decimals, 0);
});

test('parseExchangeRate and parseExchangeRates validate primary and secondary FX payloads and reject bogus values', () => {
  assert.equal(DEFAULT_CNY_RATE, 6.7);
  assert.equal(parseExchangeRate({ result: 'success', base_code: 'USD', rates: { USD: 1, CNY: 7.1234, EUR: 0.91, JPY: 152.5, THB: 34.2, VND: 25300 } }), 7.1234);
  assert.equal(parseExchangeRate({ result: 'success', rates: { EUR: 0.91 } }, 'EUR'), 0.91);
  assert.equal(parseExchangeRate({ result: 'success', rates: { JPY: 152.5 } }, 'JPY'), 152.5);
  assert.equal(parseExchangeRate({ result: 'success', rates: { THB: 34.2 } }, 'THB'), 34.2);
  assert.equal(parseExchangeRate({ result: 'success', rates: { VND: 25300 } }, 'VND'), 25300);
  assert.equal(parseExchangeRate({ amount: 1, base: 'USD', date: '2026-11-27', rates: { CNY: 7.05 } }), 7.05);
  assert.equal(parseExchangeRate({ rates: { CNY: 3 } }), 3);
  assert.equal(parseExchangeRate({ rates: { CNY: 15 } }), 15);
  assert.deepEqual(
    parseExchangeRates({ result: 'success', rates: { CNY: 7.18, EUR: 0.91, JPY: 151, THB: 34.1, VND: 999999999, RUB: -5 } }),
    { CNY: 7.18, EUR: 0.91, JPY: 151, THB: 34.1 }
  );
  for (const invalid of [
    null,
    undefined,
    '7.2',
    [],
    {},
    { rates: {} },
    { result: 'error', rates: { CNY: 7.1 } },
    { rates: { CNY: '7.1' } },
    { rates: { CNY: Number.NaN } },
    { rates: { CNY: Number.POSITIVE_INFINITY } },
    { rates: { CNY: 0 } },
    { rates: { CNY: -7.1 } },
    { rates: { CNY: 2.99 } },
    { rates: { CNY: 15.01 } }
  ]) {
    assert.equal(parseExchangeRate(invalid), null);
    assert.equal(parseExchangeRates(invalid), null);
  }
});

test('pricing and FX reuse file reads and invalidate on stamp changes, deletion, and refresh', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-price-read-cache-'));
  const pricingPath = join(dir, 'pricing.json');
  const fxPath = join(dir, 'fx-rate.json');
  const readCounts = new Map([[pricingPath, 0], [fxPath, 0]]);
  const fixedStamps = new Map();
  const read = fs.readFileSync;
  const stat = fs.statSync;
  const readMock = t.mock.method(fs, 'readFileSync', (path, ...options) => {
    if (readCounts.has(path)) readCounts.set(path, readCounts.get(path) + 1);
    return read(path, ...options);
  });
  const statMock = t.mock.method(fs, 'statSync', (path, ...options) => fixedStamps.get(path) ?? stat(path, ...options));
  syncBuiltinESMExports();
  try {
    const markdown = [
      '## Gemini 4 Neon {% id="gemini-4-neon" %}', '{% tab title="Standard" %}',
      '* Input price', '$9', '---', '* Output price', '$20', '---',
      '* Context caching price', '$0.5', '{% /tab %}'
    ].join('\n');
    const pricing = createPricingStore(dir, { fetcher: async () => ({ ok: true, text: async () => markdown }) });
    const fx = createExchangeRateStore(dir, {
      fetcher: async () => ({ ok: true, json: async () => ({ result: 'success', rates: { CNY: 7.3 } }) })
    });
    assert.equal(pricing.get().status, 'snapshot');
    assert.equal(fx.get().rate, DEFAULT_CNY_RATE);

    const noon = new Date('2026-01-01T12:00:00Z');
    const later = new Date('2026-01-01T12:01:00Z');
    const writePrice = (input, mtime) => {
      writeFileSync(pricingPath, JSON.stringify({ rates: [{ model: 'gemini-4-neon', input }] }));
      utimesSync(pricingPath, mtime, mtime);
    };
    const writeFx = (json, mtime) => {
      writeFileSync(fxPath, json);
      utimesSync(fxPath, mtime, mtime);
    };
    const neonInput = () => pricing.get().rates.find(r => r.model === 'gemini-4-neon').input;
    writePrice(5, noon);
    writeFx('{"rate":7.1}', noon);
    for (let i = 0; i < 3; i++) {
      assert.equal(neonInput(), 5);
      assert.equal(fx.get().rate, 7.1);
      assert.equal(fx.getRates().CNY, 7.1);
    }
    assert.deepEqual([...readCounts.values()], [1, 1]);

    writePrice(6, later);
    writeFx('{"rate":7.21}', noon);
    assert.equal(neonInput(), 6);
    assert.equal(fx.get().rate, 7.21);
    assert.deepEqual([...readCounts.values()], [2, 2]);

    rmSync(pricingPath);
    rmSync(fxPath);
    assert.equal(pricing.get().status, 'snapshot');
    assert.equal(fx.get().rate, DEFAULT_CNY_RATE);
    writePrice(7, later);
    writeFx('{"rate":7.22}', noon);
    assert.equal(neonInput(), 7);
    assert.equal(fx.get().rate, 7.22);
    assert.deepEqual([...readCounts.values()], [3, 3]);

    // Internal writes must invalidate even when the filesystem reports the same stamp.
    fixedStamps.set(pricingPath, stat(pricingPath));
    fixedStamps.set(fxPath, stat(fxPath));
    await pricing.refresh();
    assert.equal((await fx.refresh({ force: true })).rate, 7.3);
    assert.equal(neonInput(), 9);
    assert.equal(fx.getRates().CNY, 7.3);
    assert.deepEqual([...readCounts.values()], [4, 4]);
  } finally {
    readMock.mock.restore();
    statMock.mock.restore();
    syncBuiltinESMExports();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createExchangeRateStore fetches primary API, caches for 24h, and deduplicates concurrent refreshes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-fx-primary-'));
  try {
    let calls = [];
    let resolvePrimary;
    const store = createExchangeRateStore(dir, {
      fetcher: async (url) => {
        calls.push(url);
        if (calls.length === 1) {
          await new Promise(r => { resolvePrimary = r; });
          return { ok: true, status: 200, text: async () => JSON.stringify({ result: 'success', rates: { CNY: 7.18, HKD: 7.77, TWD: 32.1, EUR: 0.91, GBP: 0.78, JPY: 152, KRW: 1390, THB: 34.2, SGD: 1.33, CAD: 1.39, AUD: 1.53, BRL: 5.75, TRY: 34.8, VND: 25300, RUB: 95 } }) };
        }
        return { ok: true, status: 200, json: async () => ({ result: 'success', rates: { CNY: 7.21, EUR: 0.93, JPY: 154, THB: 34.6 } }) };
      }
    });

    assert.deepEqual(store.get(), { rate: 6.7, source: 'fallback', updatedAt: null });
    assert.equal(store.getRates().EUR, 0.92);
    assert.equal(store.isStale(), true);

    // Concurrent refreshes deduplicate into one network request
    const p1 = store.refresh();
    const p2 = store.refresh();
    await new Promise(r => setTimeout(r, 10));
    assert.equal(calls.length, 1);
    assert.equal(calls[0], 'https://open.er-api.com/v6/latest/USD');
    resolvePrimary();
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.rate, 7.18);
    assert.equal(r2.rate, 7.18);
    assert.equal(r1.source, 'https://open.er-api.com/v6/latest/USD');
    assert.ok(Number.isFinite(r1.updatedAt) && r1.updatedAt > 0);

    // Persisted cleanly in fx-rate.json with rate (CNY), usdToCny, and full 15-currency rates map
    const disk = JSON.parse(readFileSync(join(dir, 'fx-rate.json'), 'utf8'));
    assert.equal(disk.rate, 7.18);
    assert.equal(disk.usdToCny, 7.18);
    assert.equal(disk.rates.CNY, 7.18);
    assert.equal(disk.rates.EUR, 0.91);
    assert.equal(disk.rates.JPY, 152);
    assert.equal(disk.rates.THB, 34.2);
    assert.equal(disk.rates.TWD, 32.1);
    assert.equal(disk.rates.VND, 25300);
    assert.equal(disk.rates.RUB, 95);
    assert.equal(Object.keys(disk.rates).length, 15);
    assert.equal(disk.source, 'https://open.er-api.com/v6/latest/USD');
    assert.equal(disk.updatedAt, r1.updatedAt);

    // Within 24h TTL: zero repeat network calls even on a fresh store instance
    const reloaded = createExchangeRateStore(dir, {
      fetcher: async () => { throw new Error('should not fetch while fresh'); }
    });
    assert.equal(reloaded.isStale(), false);
    assert.equal(reloaded.isStale('THB'), false);
    assert.equal(reloaded.get().rate, 7.18);
    assert.equal(reloaded.get('JPY').rate, 152);
    assert.equal(reloaded.getRates().VND, 25300);
    const cached = await reloaded.refresh();
    assert.equal(cached.rate, 7.18);
    assert.equal(calls.length, 1);

    // Force refresh bypasses TTL and preserves unreturned prior cached rates
    const forced = await store.refresh({ force: true });
    assert.equal(forced.rate, 7.21);
    assert.equal(store.get('EUR').rate, 0.93);
    assert.equal(store.get('TWD').rate, 32.1);
    assert.equal(calls.length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createExchangeRateStore falls back to secondary ECB API and retains prior cached or fallback rates for non-ECB currencies', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-fx-secondary-'));
  try {
    // Seed a stale cache with prior live TWD/VND/RUB values to verify Frankfurter preserves them
    const staleTs = Date.now() - 48 * 60 * 60 * 1000;
    writeFileSync(join(dir, 'fx-rate.json'), JSON.stringify({
      rate: 7.01,
      rates: { CNY: 7.01, TWD: 31.8, VND: 25100, RUB: 91.5 },
      source: 'https://open.er-api.com/v6/latest/USD',
      updatedAt: staleTs
    }), 'utf8');
    const requested = [];
    const store = createExchangeRateStore(dir, {
      fetcher: async (url) => {
        requested.push(url);
        if (url.includes('open.er-api.com')) throw new Error('network down');
        return { ok: true, status: 200, text: async () => JSON.stringify({ amount: 1, base: 'USD', rates: { CNY: 7.09, HKD: 7.79, EUR: 0.90, GBP: 0.77, JPY: 151, KRW: 1375, THB: 34.1, SGD: 1.32, CAD: 1.37, AUD: 1.52, BRL: 5.7, TRY: 34.4 } }) };
      }
    });
    const res = await store.refresh();
    const expectedSecondary = 'https://api.frankfurter.app/latest?from=USD&to=CNY,HKD,EUR,GBP,JPY,KRW,THB,SGD,CAD,AUD,BRL,TRY';
    assert.deepEqual(requested, [
      'https://open.er-api.com/v6/latest/USD',
      expectedSecondary
    ]);
    assert.equal(res.rate, 7.09);
    assert.equal(res.source, expectedSecondary);
    assert.equal(store.get().rate, 7.09);
    assert.equal(store.get('EUR').rate, 0.90);
    assert.equal(store.get('THB').rate, 34.1);
    // Non-ECB currencies preserved from prior cache
    assert.equal(store.get('TWD').rate, 31.8);
    assert.equal(store.get('VND').rate, 25100);
    assert.equal(store.get('RUB').rate, 91.5);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createExchangeRateStore gracefully reads legacy rate-only fx-rate.json and falls back silently on corruption', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-fx-fallback-'));
  try {
    // 1. Both endpoints fail or return bogus rates -> silent fallback without throwing
    const offlineStore = createExchangeRateStore(dir, {
      fetcher: async (url) => {
        if (url.includes('open.er-api.com')) return { ok: true, status: 200, text: async () => JSON.stringify({ rates: { CNY: 999 } }) };
        return { ok: false, status: 503, text: async () => 'unavailable' };
      }
    });
    const offlineRes = await offlineStore.refresh();
    assert.deepEqual(offlineRes, { rate: 6.7, source: 'fallback', updatedAt: null });

    // 2. Corrupted cache file (invalid JSON, then invalid range) -> silent fallback
    writeFileSync(join(dir, 'fx-rate.json'), '{broken json', 'utf8');
    assert.deepEqual(offlineStore.get(), { rate: 6.7, source: 'fallback', updatedAt: null });
    assert.deepEqual(await offlineStore.refresh(), { rate: 6.7, source: 'fallback', updatedAt: null });

    writeFileSync(join(dir, 'fx-rate.json'), JSON.stringify({ usdToCny: 0.5, updatedAt: Date.now(), source: 'bad' }), 'utf8');
    assert.deepEqual(offlineStore.get(), { rate: 6.7, source: 'fallback', updatedAt: null });

    // 3. Legacy { rate } file loads CNY cleanly, fills other 14 with fallbacks, and marks non-CNY stale
    const freshTs = Date.now() - 1000;
    writeFileSync(join(dir, 'fx-rate.json'), JSON.stringify({ rate: 7.14, updatedAt: freshTs, source: 'legacy-rate' }), 'utf8');
    assert.equal(offlineStore.get('CNY').rate, 7.14);
    assert.equal(offlineStore.isStale('CNY'), false);
    assert.equal(offlineStore.get('EUR').rate, 0.92);
    assert.equal(offlineStore.isStale('EUR'), true);
    assert.equal(offlineStore.getRates().CNY, 7.14);
    assert.equal(offlineStore.getRates().THB, 34.5);

    // 4. Stale valid legacy usdToCny cache is preserved silently when a subsequent refresh goes offline
    const staleTs = Date.now() - 48 * 60 * 60 * 1000;
    writeFileSync(join(dir, 'fx-rate.json'), JSON.stringify({ usdToCny: 7.12, updatedAt: staleTs, source: 'https://open.er-api.com/v6/latest/USD' }), 'utf8');
    const kept = await offlineStore.refresh();
    assert.equal(kept.rate, 7.12);
    assert.equal(kept.updatedAt, staleTs);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('nativeSource injects __agyFxRate and startNativeIntegration refreshes and broadcasts live FX silently on CNY', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-fx-host-'));
  const dataDir = join(dir, 'data');
  mkdirSync(dataDir, { recursive: true });
  const portFile = join(dir, 'DevToolsActivePort');
  writeFileSync(portFile, '12355\n/devtools/browser/test\n');
  const originalFetch = globalThis.fetch;
  const target = { id: 'fx-win', type: 'page', title: 'Local - Antigravity', url: 'https://127.0.0.1:5055/c/conv-fx', webSocketDebuggerUrl: 'ws://127.0.0.1:12355/devtools/page/fx-win' };
  globalThis.fetch = async () => ({ ok: true, json: async () => [target] });

  let capturedClient = null;
  const evaluatedExprs = [];
  let fxFetchCount = 0;
  let stop;
  try {
    // Default nativeSource without cache injects 6.7, __agyFxRates, and __agyCurrencyMeta
    const bootDefault = nativeSource('https://127.0.0.1:5055', [], { dataDir });
    assert.ok(bootDefault.includes('globalThis.__agyFxRate=6.7;'));
    assert.ok(bootDefault.includes('globalThis.__agyFxRates='));
    assert.ok(bootDefault.includes('globalThis.__agyCurrencyMeta='));

    const settingsStore = createSettingsStore(dataDir);
    settingsStore.set({ enabled: true, currency: 'USD' });

    const fxStore = createExchangeRateStore(dataDir, {
      fetcher: async () => {
        fxFetchCount++;
        return { ok: true, status: 200, text: async () => JSON.stringify({ result: 'success', rates: { CNY: 7.15, EUR: 0.91, JPY: 153, THB: 34.2 } }) };
      }
    });

    stop = startNativeIntegration({
      portFile,
      dataDir,
      fxStore,
      wsl: false,
      onStatus() {},
      parseSessionData: () => ({ conversationId: 'conv-fx', requests: [], turns: [], errors: [] }),
      discover: async () => ['sampleNativeName'],
      connect: async () => {
        const listeners = new Set();
        const replies = [];
        const client = {
          listeners,
          replies,
          onEvent(fn) { listeners.add(fn); },
          emit(event) { return Promise.all([...listeners].map(fn => fn(event))); },
          socket: { addEventListener() {}, close() {} },
          async send(method, params = {}) {
            if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main-frame' } } };
            if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: 'script-fx' };
            if (method === 'Runtime.evaluate') {
              const expr = String(params.expression || '');
              evaluatedExprs.push(expr);
              if (expr.includes('navigator.userAgent')) return { result: { value: { ua: 'Antigravity/2.35.2', isHub: true, sshKind: '', sshHost: '', title: target.title } } };
              if (expr.includes('globalThis.__agyPowertoolsReceive')) {
                const match = expr.match(/globalThis\.__agyPowertoolsReceive\?\.\((\d+),([\s\S]+)\)$/);
                if (match) replies.push({ id: Number(match[1]), payload: JSON.parse(match[2]) });
                return { result: { value: true } };
              }
              return { result: { value: false } };
            }
            return {};
          }
        };
        capturedClient = client;
        return client;
      }
    });

    await stop.ready;
    assert.equal(fxFetchCount, 0, 'USD boot must not fetch FX rate');
    await capturedClient.emit({ method: 'Runtime.executionContextCreated', params: { context: { id: 20, origin: 'https://127.0.0.1:5055', auxData: { isDefault: true, frameId: 'main-frame' } } } });
    const rpc = async (id, body) => {
      await capturedClient.emit({
        method: 'Runtime.bindingCalled',
        params: { name: '__agyPowertoolsHost', executionContextId: 20, payload: JSON.stringify({ id, ...body }) }
      });
      return capturedClient.replies.find(r => r.id === id)?.payload;
    };

    // Switch currency to a non-USD currency (JPY) -> triggers non-blocking background fetch + live broadcast with full rates map
    const setReply = await rpc(1, { method: 'settings.set', settings: { currency: 'JPY' } });
    assert.equal(setReply.currency, 'JPY');
    await new Promise(r => setTimeout(r, 30));
    assert.equal(fxFetchCount, 1);
    assert.ok(evaluatedExprs.some(expr => expr.includes('globalThis.__agyPowertoolsSetFxRate?.(7.15,')));

    // Subsequent state and dashboard replies carry live fxRate + fxRates and nativeSource embeds cached rates
    const stateReply = await rpc(2, { method: 'state', conversationId: 'conv-fx' });
    assert.equal(stateReply.fxRate, 7.15);
    assert.equal(stateReply.fxRates.JPY, 153);
    assert.equal(stateReply.fxRates.THB, 34.2);
    const dashReply = await rpc(3, { method: 'dashboard', force: false });
    assert.equal(dashReply.fxRate, 7.15);
    assert.equal(dashReply.fxRates.EUR, 0.91);
    assert.equal(fxFetchCount, 1, 'Fresh cache must not trigger repeat fetches');
    const bootCached = nativeSource('https://127.0.0.1:5055', [], { dataDir });
    assert.ok(bootCached.includes('globalThis.__agyFxRate=7.15;'));
    assert.ok(bootCached.includes('"JPY":153'));
  } finally {
    await stop?.();
    globalThis.fetch = originalFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('estimateCost prefers longest model prefix, guards non-finite tokens, and parseOfficialPricing ignores invalid future dates', () => {
  const rates = [
    { model: 'gemini-2.5-flash', input: 0.3, cache: 0.03, output: 2.5 },
    { model: 'gemini-2.5-flash-lite', input: 0.1, cache: 0.01, output: 0.4 }
  ];
  const liteCost = estimateCost(
    { model: 'gemini-2.5-flash-lite-preview-06-17', inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 1_000_000 },
    rates
  );
  assert.ok(Math.abs(liteCost - 0.5) < 1e-10, `expected flash-lite rate (0.5), got ${liteCost}`);

  const safeCost = estimateCost(
    { model: 'gemini-2.5-flash', inputTokens: Number.NaN, cacheReadTokens: undefined, outputTokens: 1_000_000 },
    rates
  );
  assert.equal(safeCost, 2.5);

  const md = [
    '## Gemini Test',
    'id="gemini-2.5-flash"',
    'tab title="Standard"',
    '* Input price\n$0.30 / $0.50 starting Notamonth 99, 2026\n---',
    '* Output price\n$2.50 / $3.00\n---',
    '* Context caching price\n$0.03 / $0.05\n---',
    '{% /tab %}'
  ].join('\n');
  assert.doesNotThrow(() => parseOfficialPricing(md));
});

test('Issue #264: estimateCacheSavingsUsd computes cache savings respecting pricingMode, request date, unpriced models, and non-negative deltas', () => {
  const rates = [
    { model: 'gemini-4-carbon', input: 2, cache: 0.1, output: 10, until: '2026-12-01', next: { input: 4, cache: 0.2, output: 20 } },
    { model: 'gemini-4-neon', input: 3, cache: 0.15, output: 15 },
    { model: 'flat-cache-model', input: 1, cache: 1.5, output: 5 }
  ];
  const promoTs = Date.UTC(2026, 10, 20, 12, 0, 0);
  const postUntilTs = Date.UTC(2026, 11, 2, 12, 0, 0);
  const requests = [
    { model: 'Gemini 4 Carbon (High)', cacheReadTokens: 1_000_000, timestampMs: promoTs },
    { model: 'Gemini 4 Neon (High)', cacheReadTokens: 500_000, timestampMs: promoTs },
    { model: 'Unknown Model', cacheReadTokens: 2_000_000, timestampMs: promoTs },
    { model: 'flat-cache-model', cacheReadTokens: 1_000_000, timestampMs: promoTs },
    { model: 'Gemini 4 Neon (High)', cacheReadTokens: 0, timestampMs: promoTs },
    { model: 'Gemini 4 Neon (High)', cacheReadTokens: Number.NaN, timestampMs: promoTs }
  ];
  // Promo mode before until: Carbon (2 - 0.1) * 1 + Neon (3 - 0.15) * 0.5 = 1.9 + 1.425 = 3.325
  const promoSavings = estimateCacheSavingsUsd(requests, rates, { pricingMode: 'promo' });
  assert.ok(Math.abs(promoSavings - 3.325) < 1e-10, `expected 3.325, got ${promoSavings}`);

  // Standard mode: Carbon (4 - 0.2) * 1 + Neon (3 - 0.15) * 0.5 = 3.8 + 1.425 = 5.225
  const stdSavings = estimateCacheSavingsUsd(requests, rates, { pricingMode: 'standard' });
  assert.ok(Math.abs(stdSavings - 5.225) < 1e-10, `expected 5.225, got ${stdSavings}`);

  // Promo mode on post-until request date uses scheduled next rate (4 - 0.2 = 3.8)
  const postSavings = estimateCacheSavingsUsd(
    [{ model: 'Gemini 4 Carbon (High)', cacheReadTokens: 1_000_000, timestampMs: postUntilTs }],
    rates,
    { pricingMode: 'promo' }
  );
  assert.ok(Math.abs(postSavings - 3.8) < 1e-10, `expected 3.8, got ${postSavings}`);

  // Empty / unpriced / zero-cache requests return 0
  assert.equal(estimateCacheSavingsUsd([], rates), 0);
  assert.equal(estimateCacheSavingsUsd([{ model: 'Unknown', cacheReadTokens: 500_000 }], rates), 0);
  assert.equal(estimateCacheSavingsUsd([{ model: 'Gemini 4 Neon', cacheReadTokens: 0 }], rates), 0);
});

test('Phase 1: resolveGatewayConfig reads gateway API_PORT and Basic auth from .env without leaking secrets or hardcoding credentials', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-gw-cfg-'));
  try {
    // Missing .env uses default API_PORT 51001 and sends no Authorization header
    const defaultsCfg = resolveGatewayConfig({ home: dir, env: {} });
    assert.equal(defaultsCfg.origin, `http://127.0.0.1:${DEFAULT_GATEWAY_API_PORT}`);
    assert.equal(defaultsCfg.headers.Authorization, undefined);

    // Gateway .env with JSON-quoted values written by settings.ts
    const gwDir = join(dir, 'gateway');
    mkdirSync(gwDir, { recursive: true });
    writeFileSync(join(gwDir, '.env'), [
      'AG_GATEWAY_HOST="0.0.0.0"',
      'API_PORT="51022"',
      'DASHBOARD_USER="gw-admin"',
      'DASHBOARD_PASSWORD="test-secret-value-123"',
      'AG_GATEWAY_TOKEN="should-not-be-used-for-dashboard"'
    ].join('\n'), 'utf8');

    const cfg = resolveGatewayConfig({ gatewayDataDir: gwDir, env: {} });
    assert.equal(cfg.origin, 'http://127.0.0.1:51022');
    const expectedAuth = `Basic ${Buffer.from('gw-admin:test-secret-value-123', 'utf8').toString('base64')}`;
    assert.equal(cfg.headers.Authorization, expectedAuth);

    // Reject URLs with embedded credentials
    const rejected = resolveGatewayConfig({ gatewayUrl: 'http://user:pass@127.0.0.1:51001', env: {} });
    assert.equal(rejected.origin, 'http://127.0.0.1:51001');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Phase 1: parseGatewayPricing, resolveModelRate, and estimateCost cover exact match, custom- prefix match, missing price, and gemini-helium', () => {
  const gwPricing = {
    $meta: { autoFree: true },
    openai: {
      'gpt-6-3-astra': { input: 5, output: 20 },
      'custom-gpt-6-3-astra': { input: 7, output: 28 },
      default: { input: 2.5, output: 10 }
    },
    'opencode-go': {
      'deepseek-v4.1-flash': { input: 0.4, output: 1.2 },
      default: { input: 0, output: 0, _note: 'Flat subscription' }
    },
    google: {
      'gemini-2.5-flash': { input: 0.3, output: 2.5 },
      default: { input: 1.25, output: 5 }
    }
  };
  const gwModels = {
    _global_provider_priority: ['opencode-go', 'openai', 'google'],
    _provider_models: {
      'custom-hy4-flash': { 'opencode-go': 'hy4-flash-unpriced' },
      'alias-deepseek': { 'opencode-go': 'deepseek-v4.1-flash' }
    }
  };
  const parsed = parseGatewayPricing(gwPricing, gwModels, { source: 'http://127.0.0.1:51001/api/pricing', date: '2026-12-22' });

  // Normalized unit/currency, excludes provider default entries
  assert.equal(parsed.some(r => r.model === 'default'), false);
  assert.equal(parsed.some(r => r.model === 'custom-hy4-flash'), false);
  const astra = parsed.find(r => r.model === 'gpt-6-3-astra');
  assert.equal(astra.unit, PRICE_UNIT);
  assert.equal(astra.currency, PRICE_CURRENCY);
  assert.equal(astra.sourceType, 'gateway');

  // 1. Exact match (direct + gateway alias)
  const exactAlias = resolveModelRate('alias-deepseek', parsed);
  assert.equal(exactAlias.matchType, 'exact');
  assert.equal(exactAlias.active.input, 0.4);
  assert.equal(exactAlias.active.output, 1.2);
  assert.equal(exactAlias.unit, 'USD/1M tokens');
  assert.equal(exactAlias.currency, 'USD');

  // 2. Exact custom-* beats stripped base model
  const customExact = resolveModelRate('custom-gpt-6-3-astra', parsed);
  assert.equal(customExact.matchType, 'exact');
  assert.equal(customExact.active.input, 7);
  assert.equal(customExact.active.output, 28);

  // 3. custom- prefix stripping falls back to base model when exact custom-* is absent
  assert.equal(stripCustomPrefix('custom-gemini-2.5-flash'), 'gemini-2.5-flash');
  assert.equal(stripCustomPrefix('gemini-2.5-flash'), null);
  const stripped = resolveModelRate('custom-gemini-2.5-flash', parsed);
  assert.equal(stripped.matchType, 'prefix-stripped');
  assert.equal(stripped.matchedModel, 'gemini-2.5-flash');
  assert.equal(stripped.active.input, 0.3);
  assert.equal(stripped.active.output, 2.5);
  const strippedCost = estimateCost(
    { model: 'custom-gemini-2.5-flash', inputTokens: 1_000_000, cacheReadTokens: 500_000, outputTokens: 1_000_000 },
    parsed
  );
  assert.ok(Math.abs(strippedCost - 2.8) < 1e-10, `expected 2.8, got ${strippedCost}`);

  // 4. Boundary safety: prefix must match on hyphen boundary, not arbitrary substring
  assert.equal(resolveModelRate('custom-gemini-2.5-flashx', parsed), null);

  // 5. Missing price returns null (never 0) and gemini-helium is known with no hardcoded price
  assert.ok(KNOWN_PRICING_MODELS.includes('gemini-helium'));
  assert.equal(resolveModelRate('gemini-helium', parsed), null);
  assert.equal(estimateCost({ model: 'gemini-helium', inputTokens: 1000, outputTokens: 1000 }, parsed), null);
  assert.equal(resolveModelRate('unknown-model-xyz', parsed), null);
  assert.equal(estimateCost({ model: 'unknown-model-xyz', inputTokens: 1000, outputTokens: 1000 }, parsed), null);

  // 6. When gateway provides gemini-helium, it resolves cleanly
  const withHelium = parseGatewayPricing({
    google: { 'gemini-helium': { input: 2.25, output: 11.25 } }
  }, null, { source: 'http://127.0.0.1:51001/api/pricing', date: '2026-12-22' });
  const helium = resolveModelRate('gemini-helium', withHelium);
  assert.equal(helium.matchType, 'exact');
  assert.equal(helium.active.input, 2.25);
  assert.equal(helium.active.output, 11.25);
});

test('Phase 1: createPricingStore caches gateway prices, includes gemini-helium unpriced by default, and stays usable on gateway or external failure', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-gw-store-'));
  const gwDir = mkdtempSync(join(tmpdir(), 'agy-gw-env-'));
  try {
    writeFileSync(join(gwDir, '.env'), 'API_PORT="51011"\nDASHBOARD_USER="ops"\nDASHBOARD_PASSWORD="super-secret-password"\n', 'utf8');
    const neonMd = [
      '## Gemini 4 Neon {% id="gemini-4-neon" %}', '{% tab title="Standard" %}',
      '* Input price', '$3', '---', '* Output price', '$15', '---',
      '* Context caching price', '$0.15', '{% /tab %}'
    ].join('\n');

    const seenGwCalls = [];
    let gwMode = 'ok';
    let extOk = true;
    const store = createPricingStore(dir, {
      gatewayDataDir: gwDir,
      env: {},
      fetcher: async () => extOk
        ? { ok: true, status: 200, text: async () => neonMd }
        : { ok: false, status: 503, text: async () => 'offline' },
      gatewayFetcher: async (url, opts) => {
        seenGwCalls.push({ url, auth: opts?.headers?.Authorization });
        if (gwMode === 'network-fail') throw new Error('connect ECONNREFUSED Basic c2VjcmV0');
        if (gwMode === 'auth-fail') return { ok: false, status: 401, text: async () => '{}' };
        if (gwMode === 'bad-schema') return { ok: true, status: 200, text: async () => '[]' };
        if (String(url).endsWith('/api/pricing')) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              openai: { 'gpt-6-3-astra': { input: 6, output: 24 }, default: { input: 2.5, output: 10 } },
              google: { 'gemini-helium': { input: 1.8, output: 9 } }
            })
          };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ _provider_models: {} }) };
      }
    });

    // Initial snapshot includes gemini-helium in knownModels with NO hardcoded price
    const initial = store.get();
    assert.ok(initial.knownModels.includes('gemini-helium'));
    assert.equal(resolveModelRate('gemini-helium', initial.rates), null);

    // 1. Successful refresh fetches /api/pricing & /api/models with Basic auth and persists cache
    const live = await store.refresh();
    assert.equal(live.gateway.status, 'ok');
    assert.equal(live.unit, 'USD/1M tokens');
    assert.equal(live.currency, 'USD');
    assert.equal(seenGwCalls[0].url, 'http://127.0.0.1:51011/api/pricing');
    assert.equal(seenGwCalls[1].url, 'http://127.0.0.1:51011/api/models');
    assert.equal(seenGwCalls[0].auth, `Basic ${Buffer.from('ops:super-secret-password').toString('base64')}`);
    assert.equal(resolveModelRate('gemini-helium', live.rates).active.input, 1.8);
    assert.equal(resolveModelRate('custom-gpt-6-3-astra', live.rates).matchType, 'prefix-stripped');
    assert.equal(resolveModelRate('custom-gpt-6-3-astra', live.rates).active.output, 24);

    // Fresh store instance reads cached gateway rates from disk without refetching
    const reloaded = createPricingStore(dir, { gatewayDataDir: gwDir, env: {} });
    assert.equal(resolveModelRate('gemini-helium', reloaded.get().rates).active.output, 9);

    // 2. Gateway network failure -> does not throw, keeps cached gateway prices, redacts secrets
    gwMode = 'network-fail';
    const afterNetFail = await store.refresh();
    assert.equal(afterNetFail.gateway.status, 'unavailable');
    assert.equal(afterNetFail.gateway.error.includes('c2VjcmV0'), false);
    assert.ok(afterNetFail.gateway.error.includes('[REDACTED]'));
    assert.equal(resolveModelRate('gemini-helium', afterNetFail.rates).active.input, 1.8);

    // 3. Gateway auth failure (401) -> non-fatal, records auth-required
    gwMode = 'auth-fail';
    const afterAuthFail = await store.refresh();
    assert.equal(afterAuthFail.gateway.status, 'auth-required');
    assert.equal(resolveModelRate('gpt-6-3-astra', afterAuthFail.rates).active.input, 6);

    // 4. Invalid gateway schema -> non-fatal, records invalid
    gwMode = 'bad-schema';
    const afterBadSchema = await store.refresh();
    assert.equal(afterBadSchema.gateway.status, 'invalid');
    assert.equal(resolveModelRate('gpt-6-3-astra', afterBadSchema.rates).active.input, 6);

    // 5. External Google pricing offline, gateway online -> still refreshes & returns usable data
    extOk = false;
    gwMode = 'ok';
    const gwOnly = await store.refresh();
    assert.equal(gwOnly.status, 'gateway');
    assert.equal(gwOnly.gateway.status, 'ok');
    assert.equal(resolveModelRate('gemini-helium', gwOnly.rates).active.input, 1.8);
    assert.equal(resolveModelRate('gemini-4-neon', gwOnly.rates).active.input, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(gwDir, { recursive: true, force: true });
  }
});

test('Phase 2: validatePriceOverride, local override persistence, priority order, and reset survive refresh', async () => {
  // Validation rejects negative, NaN, Infinity, blank, non-numeric, and unsafe keys
  for (const [m, i, o] of [
    ['gemini-helium', -0.01, 1],
    ['gemini-helium', 1, -5],
    ['gemini-helium', '', 1],
    ['gemini-helium', 1, ''],
    ['gemini-helium', 'abc', 1],
    ['gemini-helium', Number.NaN, 1],
    ['gemini-helium', Number.POSITIVE_INFINITY, 1],
    ['__proto__', 1, 1],
    ['constructor', 1, 1],
    ['', 1, 1]
  ]) {
    assert.equal(validatePriceOverride(m, i, o).ok, false, `expected invalid for (${m}, ${i}, ${o})`);
  }
  assert.deepEqual(validatePriceOverride('Gemini Helium (High)', '0', 0), {
    ok: true,
    model: 'gemini-helium',
    input: 0,
    output: 0
  });

  const dir = mkdtempSync(join(tmpdir(), 'agy-price-override-'));
  try {
    const store = createPricingStore(dir, {
      env: {},
      fetcher: async () => ({
        ok: true,
        status: 200,
        text: async () => [
          '## Gemini 4 Neon {% id="gemini-4-neon" %}', '{% tab title="Standard" %}',
          '* Input price', '$3', '---', '* Output price', '$15', '---',
          '* Context caching price', '$0.15', '{% /tab %}'
        ].join('\n')
      }),
      gatewayFetcher: async url => String(url).endsWith('/api/pricing')
        ? {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              openai: {
                'gpt-6-3-astra': { input: 5, output: 20 },
                'custom-gpt-6-3-astra': { input: 7, output: 28 }
              },
              'opencode-go': {
                'hy4-flash': { input: 0.2, output: 0.8 }
              }
            })
          }
        : { ok: true, status: 200, text: async () => JSON.stringify({}) }
    });

    await store.refresh();

    // Baseline priority before overrides: gateway exact > gateway prefix-stripped > N/A
    assert.equal(resolveModelRate('custom-gpt-6-3-astra', store.get().rates).active.input, 7);
    assert.equal(resolveModelRate('custom-hy4-flash', store.get().rates).matchType, 'prefix-stripped');
    assert.equal(resolveModelRate('custom-hy4-flash', store.get().rates).active.input, 0.2);
    assert.equal(resolveModelRate('gemini-helium', store.get().rates), null);

    // Invalid writes throw without mutating state
    assert.throws(() => store.setOverride('gemini-helium', -1, 5));
    assert.throws(() => store.setOverride('gemini-helium', 1, 'not-a-number'));
    assert.equal(Object.keys(store.getOverrides()).length, 0);

    // User override on gemini-helium + custom-gpt-6-3-astra + $0 free model
    store.setOverride('gemini-helium', 1.25, 6.25);
    store.setOverride('custom-gpt-6-3-astra', 9, 36);
    store.setOverride('custom-free-model', 0, 0);
    const snap1 = store.get();
    const snap2 = store.get();
    assert.equal(snap1.rates, snap2.rates, 'unchanged get() should memoize merged rates reference');

    const helium = resolveModelRate('gemini-helium', snap1.rates);
    assert.equal(helium.sourceType, 'user');
    assert.equal(helium.matchType, 'override');
    assert.equal(helium.active.input, 1.25);
    assert.equal(helium.active.output, 6.25);
    assert.equal(estimateCost({ model: 'gemini-helium', inputTokens: 1_000_000, outputTokens: 1_000_000 }, snap1.rates), 7.5);

    // User override beats gateway exact match
    const customAstra = resolveModelRate('custom-gpt-6-3-astra', snap1.rates);
    assert.equal(customAstra.sourceType, 'user');
    assert.equal(customAstra.matchType, 'override');
    assert.equal(customAstra.active.input, 9);

    // Explicit $0 user override returns 0 (distinct from missing null)
    assert.equal(estimateCost({ model: 'custom-free-model', inputTokens: 500_000, outputTokens: 500_000 }, snap1.rates), 0);

    // Unsorted direct call to resolveModelRate still enforces user > gateway > official priority
    const unsorted = [
      { model: 'gemini-4-neon', input: 3, output: 15, cache: 0.15, sourceType: 'official' },
      { model: 'gemini-4-neon', input: 4, output: 16, cache: null, sourceType: 'gateway' },
      { model: 'gemini-4-neon', input: 1, output: 2, cache: null, sourceType: 'user' }
    ];
    assert.equal(resolveModelRate('gemini-4-neon', unsorted).sourceType, 'user');
    assert.equal(resolveModelRate('gemini-4-neon', unsorted.slice(0, 2)).sourceType, 'gateway');

    // Persistence across store reload and refresh()
    const reloaded = createPricingStore(dir, { env: {} });
    assert.equal(resolveModelRate('gemini-helium', reloaded.get().rates).active.output, 6.25);
    const refreshed = await store.refresh();
    assert.equal(resolveModelRate('gemini-helium', refreshed.rates).active.input, 1.25);
    assert.equal(resolveModelRate('custom-gpt-6-3-astra', refreshed.rates).active.input, 9);

    // Reset reverts to gateway exact (for custom-gpt-6-3-astra) or N/A (for gemini-helium)
    store.resetOverride('custom-gpt-6-3-astra');
    store.resetOverride('gemini-helium');
    assert.notEqual(store.get().rates, snap1.rates, 'resetOverride must invalidate memoized rates reference');
    assert.equal(resolveModelRate('custom-gpt-6-3-astra', store.get().rates).sourceType, 'gateway');
    assert.equal(resolveModelRate('custom-gpt-6-3-astra', store.get().rates).active.input, 7);
    assert.equal(resolveModelRate('gemini-helium', store.get().rates), null);

    // Verify pricing-overrides.json exists and stays clean
    const disk = JSON.parse(readFileSync(join(dir, 'pricing-overrides.json'), 'utf8'));
    assert.equal(disk.unit, 'USD/1M tokens');
    assert.equal(disk.currency, 'USD');
    assert.equal(disk.overrides['gemini-helium'], undefined);
    assert.deepEqual(Object.keys(disk.overrides), ['custom-free-model']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Phase 2: native-host RPC handles pricing.setOverride and pricing.resetOverride and validates negative inputs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-price-rpc-'));
  const dataDir = join(dir, 'data');
  mkdirSync(dataDir, { recursive: true });
  const portFile = join(dir, 'DevToolsActivePort');
  writeFileSync(portFile, '12356\n/devtools/browser/test\n');
  const originalFetch = globalThis.fetch;
  const target = { id: 'price-win', type: 'page', title: 'Local - Antigravity', url: 'https://127.0.0.1:5055/c/conv-price', webSocketDebuggerUrl: 'ws://127.0.0.1:12356/devtools/page/price-win' };
  globalThis.fetch = async () => ({ ok: true, json: async () => [target] });

  let capturedClient = null;
  let stop;
  try {
    stop = startNativeIntegration({
      portFile,
      dataDir,
      wsl: false,
      onStatus() {},
      parseSessionData: () => ({ conversationId: 'conv-price', requests: [], turns: [], errors: [] }),
      discover: async () => ['sampleNativeName'],
      connect: async () => {
        const listeners = new Set();
        const replies = [];
        const client = {
          listeners,
          replies,
          onEvent(fn) { listeners.add(fn); },
          emit(event) { return Promise.all([...listeners].map(fn => fn(event))); },
          socket: { addEventListener() {}, close() {} },
          async send(method, params = {}) {
            if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main-frame' } } };
            if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: 'script-price' };
            if (method === 'Runtime.evaluate') {
              const expr = String(params.expression || '');
              if (expr.includes('navigator.userAgent')) return { result: { value: { ua: 'Antigravity/2.35.2', isHub: true, sshKind: '', sshHost: '', title: target.title } } };
              if (expr.includes('globalThis.__agyPowertoolsReceive')) {
                const match = expr.match(/globalThis\.__agyPowertoolsReceive\?\.\((\d+),([\s\S]+)\)$/);
                if (match) replies.push({ id: Number(match[1]), payload: JSON.parse(match[2]) });
                return { result: { value: true } };
              }
              return { result: { value: false } };
            }
            return {};
          }
        };
        capturedClient = client;
        return client;
      }
    });

    await stop.ready;
    await capturedClient.emit({ method: 'Runtime.executionContextCreated', params: { context: { id: 21, origin: 'https://127.0.0.1:5055', auxData: { isDefault: true, frameId: 'main-frame' } } } });
    const rpc = async (id, body) => {
      await capturedClient.emit({
        method: 'Runtime.bindingCalled',
        params: { name: '__agyPowertoolsHost', executionContextId: 21, payload: JSON.stringify({ id, ...body }) }
      });
      return capturedClient.replies.find(r => r.id === id)?.payload;
    };

    const bad = await rpc(1, { method: 'pricing.setOverride', model: 'gemini-helium', input: -2, output: 5 });
    assert.ok(bad.error);

    const saved = await rpc(2, { method: 'pricing.setOverride', model: 'gemini-helium', input: 2.5, output: 12.5 });
    assert.equal(saved.overrides['gemini-helium'].input, 2.5);
    assert.equal(saved.overrides['gemini-helium'].output, 12.5);

    const dash1 = await rpc(3, { method: 'dashboard', force: false });
    assert.equal(dash1.pricing.overrides['gemini-helium'].input, 2.5);

    const reset = await rpc(4, { method: 'pricing.resetOverride', model: 'gemini-helium' });
    assert.equal(reset.overrides['gemini-helium'], undefined);

    const dash2 = await rpc(5, { method: 'dashboard', force: false });
    assert.equal(dash2.pricing.overrides['gemini-helium'], undefined);
  } finally {
    await stop?.();
    globalThis.fetch = originalFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('parseOfficialPricing supports heading {#gemini-...} with Standard HTML table format and ignores Batch/multi-tier tables', () => {
  const md = [
    '## Gemini Helium {#gemini-helium}',
    'Standard',
    '<table><thead><tr><th>Feature</th><th>Free Tier</th><th>Paid Tier, per 1M tokens in USD</th></tr></thead><tbody>',
    '<tr><th>Input price</th><th>Free of charge</th><th>$1.50</th></tr>',
    '<tr><td>Output price (including thinking tokens)</td><td>Free of charge</td><td>$7.50</td></tr>',
    '<tr><td>Context caching price</td><td>Free of charge</td><td>$0.075 Implicit caching only</td></tr>',
    '</tbody></table>',
    'Batch',
    '<table><tbody>',
    '<tr><th>Input price</th><th>Not available</th><th>$0.75</th></tr>',
    '<tr><td>Output price</td><td>Not available</td><td>$3.75</td></tr>',
    '</tbody></table>',
    '## Gemini 3.8 Flash {#gemini-3.8-flash}',
    'Standard',
    '<table><tbody>',
    '<tr><th>Input price</th><th>Free</th><td>$0.75 / $1.00 starting January 1, 2027</td></tr>',
    '<tr><td>Output price</td><td>Free</td><td>$3.75 / $5.00 starting January 1, 2027</td></tr>',
    '<tr><td>Context caching price</td><td>Free</td><td>$0.075 / $0.10 starting January 1, 2027</td></tr>',
    '</tbody></table>',
    '## Gemini Multi Tier {#gemini-9-multi}',
    'Standard',
    '<table><tbody>',
    '<tr><th>Input price</th><th>Free</th><td>$1.00 / $2.00</td></tr>',
    '<tr><td>Output price</td><td>Free</td><td>$4.00 / $8.00</td></tr>',
    '<tr><td>Context caching price</td><td>Free</td><td>$0.10 / $0.20</td></tr>',
    '</tbody></table>'
  ].join('\n');
  const parsed = parseOfficialPricing(md, '2026-12-22');
  assert.equal(parsed.length, 2);
  const helium = parsed.find(r => r.model === 'gemini-helium');
  assert.equal(helium.input, 1.5);
  assert.equal(helium.output, 7.5);
  assert.equal(helium.cache, 0.075);
  assert.equal(helium.sourceType, 'official');
  assert.equal(helium.unit, 'USD/1M tokens');
  assert.equal(helium.currency, 'USD');
  const flash = parsed.find(r => r.model === 'gemini-3.8-flash');
  assert.equal(flash.until, '2027-01-01');
  assert.equal(flash.next.input, 1);
  assert.equal(flash.next.output, 5);
  assert.equal(flash.next.cache, 0.1);
  assert.equal(parsed.some(r => r.model === 'gemini-9-multi'), false);
});

test('OpenCode Go: parseOpenCodeGoPricing normalizes dotted IDs, matches custom- models, preserves priority, and stays usable on failure', async () => {
  const samplePayload = {
    object: 'list',
    data: [
      {
        id: 'deepseek-v4.1-flash',
        type: 'chat',
        cost: {
          text: { input: { price: 0.15, cache: { read: 0.003 } }, output: { price: 0.6 } },
          multipliers: [{ factor: 2 }]
        }
      },
      {
        id: 'gpt-6-luna',
        type: 'chat',
        cost: {
          text: {
            input: { price: 0.1, cache: { read: 0.01, write: { '30m': 0.125, '12h': 0.25 } }, overrides: [{ price: 0.2 }] },
            output: { price: 0.5, overrides: [{ price: 0.75 }] }
          }
        }
      },
      {
        id: 'hy4-flash',
        type: 'chat',
        cost: { text: { input: { price: 0.07, cache: { read: 0.003 } }, output: { price: 0.281 } } }
      },
      {
        id: 'subq-savant-1.4-free',
        type: 'chat',
        cost: { text: { input: { price: 0, cache: { read: 0 } }, output: { price: 0 } } }
      },
      {
        id: 'gemini-embedding-2',
        type: 'embedding',
        cost: { text: { input: { price: 0.02 } } }
      },
      {
        id: 'gemini-4-neon',
        type: 'chat',
        cost: { text: { input: { price: 99, cache: { read: 9 } }, output: { price: 99 } } }
      }
    ]
  };
  const parsed = parseOpenCodeGoPricing(samplePayload, { date: '2026-12-22' });
  assert.equal(parsed.some(r => r.model === 'gemini-embedding-2'), false);
  const deepseek = resolveModelRate('custom-deepseek-v4-1-flash', parsed);
  assert.equal(deepseek.sourceType, 'opencode-go');
  assert.equal(deepseek.matchType, 'prefix-stripped');
  assert.equal(deepseek.active.input, 0.15);
  assert.equal(deepseek.active.output, 0.6);
  assert.equal(deepseek.active.cache, 0.003);
  assert.ok(deepseek.rate.note.includes('peak x2'));

  // Dotted query also resolves cleanly against normalized OpenCode Go entry
  assert.equal(resolveModelRate('deepseek-v4.1-flash', parsed).active.input, 0.15);

  const luna = resolveModelRate('custom-gpt-6-luna', parsed);
  assert.equal(luna.active.input, 0.1);
  assert.equal(luna.active.output, 0.5);
  assert.equal(luna.active.cacheWrite, 0.125);
  assert.equal(luna.active.cacheWriteTtl, '30m');
  assert.ok(luna.rate.note.includes('long-context'));

  const hy4 = resolveModelRate('custom-hy4-flash', parsed);
  assert.equal(hy4.active.input, 0.07);
  assert.equal(hy4.active.output, 0.281);

  const savant = resolveModelRate('custom-subq-savant-1-4-free', parsed);
  assert.equal(savant.active.input, 0);
  assert.equal(savant.active.output, 0);
  assert.equal(savant.source, OPENCODE_GO_DOCS);

  // Store caches OpenCode Go rates, enforces user > gateway > official > opencode-go, and survives failures
  const dir = mkdtempSync(join(tmpdir(), 'agy-opencode-pricing-'));
  try {
    let ocMode = 'ok';
    const seenUrls = [];
    const store = createPricingStore(dir, {
      env: {},
      fetcher: async () => ({
        ok: true,
        status: 200,
        text: async () => [
          '## Gemini Neon {#gemini-4-neon}',
          'Standard',
          '<table><tbody>',
          '<tr><th>Input price</th><th>Not available</th><th>$3.00</th></tr>',
          '<tr><td>Output price</td><td>Not available</td><td>$15.00</td></tr>',
          '<tr><td>Context caching price</td><td>Not available</td><td>$0.15</td></tr>',
          '</tbody></table>'
        ].join('\n')
      }),
      gatewayFetcher: async () => { throw new Error('gateway down'); },
      opencodeFetcher: async url => {
        seenUrls.push(url);
        if (ocMode === 'fail') throw new Error('opencode timeout');
        return { ok: true, status: 200, text: async () => JSON.stringify(samplePayload) };
      }
    });
    const live = await store.refresh();
    assert.deepEqual(seenUrls, [OPENCODE_GO_SOURCE]);
    assert.equal(resolveModelRate('gemini-4-neon', live.rates).sourceType, 'official');
    assert.equal(resolveModelRate('gemini-4-neon', live.rates).active.input, 3);
    assert.equal(resolveModelRate('custom-deepseek-v4-1-flash', live.rates).sourceType, 'opencode-go');
    assert.equal(resolveModelRate('custom-gpt-6-3-astra', live.rates), null);

    // Reload from disk keeps cached OpenCode Go rates
    const reloaded = createPricingStore(dir, { env: {} });
    assert.equal(resolveModelRate('custom-hy4-flash', reloaded.get().rates).active.output, 0.281);

    // OpenCode Go failure keeps previous cached rates without throwing
    ocMode = 'fail';
    const afterFail = await store.refresh();
    assert.equal(resolveModelRate('custom-hy4-flash', afterFail.rates).active.output, 0.281);

    // User override beats OpenCode Go
    store.setOverride('custom-hy4-flash', 1, 2);
    assert.equal(resolveModelRate('custom-hy4-flash', store.get().rates).sourceType, 'user');
    assert.equal(resolveModelRate('custom-hy4-flash', store.get().rates).active.input, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Gemini 4 codename aliases without version resolve to gemini-4-* without affecting gemini-helium or exact overrides', () => {
  const rates = [
    { model: 'gemini-4-carbon', input: 4, cache: 0.2, output: 20, sourceType: 'official' },
    { model: 'gemini-4-argon', input: 4, cache: 0.2, output: 20, sourceType: 'official' },
    { model: 'gemini-4-neon', input: 3, cache: 0.15, output: 15, sourceType: 'official' },
    { model: 'gemini-4-hydrogen', input: 1.5, cache: 0.075, output: 7.5, sourceType: 'official' },
    { model: 'gemini-helium', input: 1.5, cache: 0.075, output: 7.5, sourceType: 'official' }
  ];
  assert.equal(resolveModelRate('Gemini Neon (High)', rates).matchedModel, 'gemini-4-neon');
  assert.equal(resolveModelRate('Gemini Neon (Medium)', rates).active.input, 3);
  assert.equal(resolveModelRate('Gemini Hydrogen (High)', rates).matchedModel, 'gemini-4-hydrogen');
  assert.equal(resolveModelRate('Gemini Carbon', rates).matchedModel, 'gemini-4-carbon');
  assert.equal(resolveModelRate('Gemini Argon', rates).matchedModel, 'gemini-4-argon');
  assert.equal(resolveModelRate('Gemini Helium (High)', rates).matchedModel, 'gemini-helium');
  assert.ok(
    Math.abs(estimateCost({ model: 'Gemini Neon (High)', inputTokens: 1_000_000, outputTokens: 1_000_000 }, rates) - 18) < 1e-10
  );
  // Exact user override on gemini-neon still takes priority over alias fallback
  const withOverride = [{ model: 'gemini-neon', input: 9, output: 19, cache: null, sourceType: 'user' }, ...rates];
  assert.equal(resolveModelRate('Gemini Neon (High)', withOverride).sourceType, 'user');
  assert.equal(resolveModelRate('Gemini Neon (High)', withOverride).active.input, 9);
});

test('OpenCode Go: parseOpenCodeGoLimits extracts go/go-plus/go-teams caps and marks free models unlimited', async () => {
  const payload = {
    object: 'list',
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
      },
      {
        id: 'embed-model',
        type: 'embedding',
        go: { monthly_usage: { go: 10 } }
      }
    ]
  };
  const limits = parseOpenCodeGoLimits(payload, { source: OPENCODE_GO_DOCS, date: '2026-12-22' });
  assert.equal(limits.length, 2);
  assert.deepEqual(limits[0].monthlyUsage, { go: 100, 'go-plus': 200, 'go-teams': 105 });
  assert.equal(limits[0].model, 'deepseek-v4-1-flash');
  assert.equal(limits[0].unlimited, false);
  assert.equal(limits[1].model, 'subq-savant-1-4-free');
  assert.equal(limits[1].unlimited, true);

  const dir = mkdtempSync(join(tmpdir(), 'agy-go-limits-'));
  try {
    let failOc = false;
    const store = createPricingStore(dir, {
      env: {},
      fetcher: async () => ({ ok: false, status: 503, text: async () => '' }),
      gatewayFetcher: async () => { throw new Error('gw down'); },
      opencodeFetcher: async () => {
        if (failOc) throw new Error('offline');
        return { ok: true, status: 200, text: async () => JSON.stringify(payload) };
      }
    });
    const refreshed = await store.refresh();
    assert.equal(refreshed.opencodeLimits.length, 2);
    const reloaded = createPricingStore(dir, { env: {} });
    assert.deepEqual(reloaded.get().opencodeLimits[0].monthlyUsage, { go: 100, 'go-plus': 200, 'go-teams': 105 });

    failOc = true;
    await assert.rejects(() => store.refresh());
    assert.equal(store.get().opencodeLimits.length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
