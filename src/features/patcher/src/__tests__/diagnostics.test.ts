import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  beginDiagnosticRequest,
  clearDiagnostics,
  configureUsageLedger,
  estimateRequestCostUsd,
  getDiagnostics,
  resetUsageLedger,
} from '../diagnostics';

beforeEach(() => {
  configureUsageLedger(null);
  resetUsageLedger();
  clearDiagnostics();
});
afterEach(() => {
  configureUsageLedger(null);
  resetUsageLedger();
});
describe('bounded proxy diagnostics', () => {
  it('retains usage from only the final attempted provider and forgets missing fields from failed attempts', () => {
    const request = beginDiagnosticRequest({ model: 'models/primary', provider: 'anthropic', stream: true });
    request.observe(
      { message: { usage: { input_tokens: 100, cache_read_input_tokens: 60, output_tokens: 5 } } },
      'anthropic',
    );
    request.resetUsage();
    request.observe({ usage: { prompt_tokens: 12, completion_tokens: 2 } }, 'openai');
    request.finish({ outcome: 'succeeded', status: 200, model: 'models/fallback', provider: 'openai' });
    expect(getDiagnostics().requests[0]).toMatchObject({
      model: 'models/fallback',
      provider: 'openai',
      inputTokens: 12,
      outputTokens: 2,
    });
    expect(getDiagnostics().requests[0]).not.toHaveProperty('cachedTokens');
    expect(getDiagnostics().summary.requests).toBe(1);
  });
  it('retains measured usage only and never records request or response payloads', () => {
    const request = beginDiagnosticRequest({ model: 'models/test', provider: 'openai', stream: true });
    expect(getDiagnostics().active).toBe(1);
    request.observe(
      {
        choices: [{ delta: { content: 'secret-response' } }],
        apiKey: 'secret-key',
        usage: { prompt_tokens: 100, completion_tokens: 7, prompt_tokens_details: { cached_tokens: 60 } },
      },
      'openai',
    );
    request.observe({ usage: { prompt_tokens: 100, completion_tokens: 9 } }, 'openai');
    request.finish({ outcome: 'succeeded', status: 200 });
    request.finish({ outcome: 'failed', status: 500 });
    const snapshot = getDiagnostics();
    expect(snapshot.active).toBe(0);
    expect(snapshot.summary).toMatchObject({
      requests: 1,
      succeeded: 1,
      inputTokens: 100,
      outputTokens: 9,
      cachedTokens: 60,
    });
    expect(JSON.stringify(snapshot)).not.toMatch(/secret-|choices|apiKey|content/);
    expect(snapshot.recentModels).toEqual(['models/test']);
  });

  it('combines Anthropic cache usage and final output without double counting events', () => {
    const request = beginDiagnosticRequest({ model: 'models/claude', provider: 'anthropic', stream: true });
    request.observe(
      {
        type: 'message_start',
        message: {
          usage: { input_tokens: 10, cache_read_input_tokens: 30, cache_creation_input_tokens: 20, output_tokens: 1 },
        },
      },
      'anthropic',
    );
    request.observe({ type: 'message_delta', usage: { output_tokens: 12 } }, 'anthropic');
    request.finish({ outcome: 'succeeded', status: 200 });
    expect(getDiagnostics().requests[0]).toMatchObject({ inputTokens: 60, outputTokens: 12, cachedTokens: 30 });
  });

  it('reads native Gemini envelopes but leaves missing or invalid usage unknown', () => {
    const known = beginDiagnosticRequest({ model: 'models/gemini', provider: 'google', stream: false });
    known.observe(
      { response: { usageMetadata: { promptTokenCount: 22, candidatesTokenCount: 3, cachedContentTokenCount: 4 } } },
      'google',
    );
    known.finish({ outcome: 'succeeded' });
    const unknown = beginDiagnosticRequest({ model: 'models/custom', provider: 'custom', stream: false });
    unknown.observe({ usage: { prompt_tokens: -1, completion_tokens: '24' } }, 'openai');
    unknown.finish({ outcome: 'failed', status: 401 });
    expect(getDiagnostics().requests[0]).not.toHaveProperty('inputTokens');
    expect(getDiagnostics().requests[0]).not.toHaveProperty('outputTokens');
    expect(getDiagnostics().summary).toMatchObject({ measuredRequests: 1, inputTokens: 22, outputTokens: 3 });
  });

  it('limits history, separates test requests from recent models and returns detached data', () => {
    for (let index = 0; index < 210; index++) {
      const request = beginDiagnosticRequest({
        model: `models/${index}`,
        provider: 'custom',
        stream: false,
        kind: 'generation-test',
      });
      request.finish({ outcome: 'succeeded' });
    }
    const snapshot = getDiagnostics();
    expect(snapshot.requests).toHaveLength(200);
    expect(snapshot.recentModels).toEqual([]);
    snapshot.requests[0].model = 'changed';
    expect(getDiagnostics().requests[0].model).toBe('models/209');
  });

  it('clearing during a request prevents that old request from repopulating history', () => {
    const request = beginDiagnosticRequest({ model: 'models/test', provider: 'custom', stream: false });
    clearDiagnostics();
    expect(getDiagnostics()).toMatchObject({ active: 1, requests: [] });
    request.finish({ outcome: 'cancelled' });
    expect(getDiagnostics()).toMatchObject({ active: 0, requests: [] });
  });

  it('correlates native 429 with overflow target, excludes 403, and keeps counters after eviction', () => {
    const native = beginDiagnosticRequest({
      model: 'gemini-3-pro',
      provider: 'google',
      stream: true,
      kind: 'native',
    });
    native.finish({ outcome: 'cancelled', status: 429, route: 'google' });
    const overflow = beginDiagnosticRequest({
      model: 'custom-fast',
      provider: 'openai',
      stream: true,
      kind: 'request',
      overflowFrom: 'gemini-3-pro',
      requestedModel: 'gemini-3-pro',
      correlationId: native.id,
    });
    overflow.finish({ outcome: 'succeeded', status: 200 });

    const forbidden = beginDiagnosticRequest({
      model: 'gemini-3-pro',
      provider: 'google',
      stream: false,
      kind: 'native',
    });
    forbidden.finish({ outcome: 'failed', status: 403, route: 'google' });

    const pooled = beginDiagnosticRequest({
      model: 'gemini-3-flash',
      provider: 'google',
      stream: false,
      kind: 'native',
    });
    pooled.finish({ outcome: 'succeeded', status: 200, route: 'account-pool' });

    const snapshot = getDiagnostics();
    expect(snapshot.failover.counters).toEqual({
      quota429: 1,
      overflowAttempts: 1,
      overflowSucceeded: 1,
      overflowFailed: 0,
      poolFailovers: 1,
    });
    expect(snapshot.failover.events.find((e) => e.overflowFrom === 'gemini-3-pro')).toMatchObject({
      correlationId: native.id,
      requestedModel: 'gemini-3-pro',
      targetModel: 'custom-fast',
      status: 429,
      outcome: 'succeeded',
    });
    expect(snapshot.failover.buckets.length).toBeGreaterThanOrEqual(1);

    // Push past MAX_REQUESTS (200) and verify cumulative counters survive eviction.
    for (let i = 0; i < 205; i++) {
      const r = beginDiagnosticRequest({ model: `m/${i}`, provider: 'custom', stream: false });
      r.finish({ outcome: 'succeeded', status: 200 });
    }
    expect(getDiagnostics().requests).toHaveLength(200);
    expect(getDiagnostics().failover.counters.quota429).toBe(1);
    expect(getDiagnostics().failover.counters.overflowSucceeded).toBe(1);

    clearDiagnostics();
    expect(getDiagnostics().failover.counters.quota429).toBe(0);
    expect(getDiagnostics().failover.events).toEqual([]);
  });

  it('persists tiered USD spend and budget-exceeded counts across clearDiagnostics and reloads', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-ledger-'));
    const ledgerFile = path.join(dir, 'usage_ledger.json');
    try {
      const rate = {
        inputPerM: 7.04,
        cachedInputPerM: 0.352,
        outputPerM: 35.2,
        longContextThreshold: 272_000,
        longInputPerM: 14.08,
        longCachedInputPerM: 0.704,
        longOutputPerM: 52.8,
      };
      // Standard tier: 100k input (40k cached, 60k uncached), 10k output
      expect(estimateRequestCostUsd({ inputTokens: 100_000, cachedTokens: 40_000, outputTokens: 10_000 }, rate)).toBeCloseTo(
        (60_000 * 7.04 + 40_000 * 0.352 + 10_000 * 35.2) / 1_000_000,
        8,
      );
      // Long-context tier: 300k input (50k cached, 250k uncached), 2k output
      expect(estimateRequestCostUsd({ inputTokens: 300_000, cachedTokens: 50_000, outputTokens: 2_000 }, rate)).toBeCloseTo(
        (250_000 * 14.08 + 50_000 * 0.704 + 2_000 * 52.8) / 1_000_000,
        8,
      );

      fs.writeFileSync(
        ledgerFile,
        JSON.stringify({
          version: 1,
          models: {
            'gpt-6.3-astra': {
              requests: 0,
              measuredRequests: 0,
              inputTokens: 0,
              outputTokens: 0,
              cachedTokens: 0,
              estimatedCostUsd: 0,
              budgetExceededCount: 0,
              rate,
              budgetUsd: 200,
              expiresAt: '2027-02-28',
            },
          },
        }),
      );
      configureUsageLedger(ledgerFile);
      const req = beginDiagnosticRequest({ model: 'models/custom/gpt-6.3-astra', provider: 'custom', stream: true });
      req.observe(
        { usage: { prompt_tokens: 100_000, completion_tokens: 10_000, prompt_tokens_details: { cached_tokens: 40_000 } } },
        'openai',
      );
      req.finish({ outcome: 'succeeded', status: 200 });

      const exhausted = beginDiagnosticRequest({ model: 'models/custom/gpt-6.3-astra', provider: 'custom', stream: false });
      exhausted.finish({ outcome: 'failed', status: 429, budgetExceeded: true });

      clearDiagnostics();
      configureUsageLedger(ledgerFile);
      const ledger = getDiagnostics().usageLedger;
      expect(ledger.totalBudgetUsd).toBe(200);
      expect(ledger.budgetExceededCount).toBe(1);
      expect(ledger.models['gpt-6.3-astra']).toMatchObject({
        requests: 2,
        measuredRequests: 1,
        inputTokens: 100_000,
        outputTokens: 10_000,
        cachedTokens: 40_000,
        budgetExceededCount: 1,
        expiresAt: '2027-02-28',
      });
      expect(ledger.totalEstimatedCostUsd).toBeCloseTo(
        (60_000 * 7.04 + 40_000 * 0.352 + 10_000 * 35.2) / 1_000_000,
        8,
      );
      expect(ledger.remainingBudgetUsd).toBeCloseTo(200 - ledger.totalEstimatedCostUsd, 8);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
