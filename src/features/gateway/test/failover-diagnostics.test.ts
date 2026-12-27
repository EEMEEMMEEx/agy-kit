import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearFailoverDiagnostics,
  getFailoverDiagnostics,
  recordFailoverEvent,
} from '../src/failover-diagnostics.js';

test('gateway failover diagnostics tracks counters past ring cap, buckets, and resets on clear', () => {
  clearFailoverDiagnostics();
  recordFailoverEvent({
    requestedModel: 'gemini-3-pro',
    provider: 'openrouter',
    resolvedModel: 'google/gemini-3-pro',
    attempt: 1,
    kind: 'retry-429',
    status: 429,
    waitMs: 10000,
    timestamp: 1000,
  });
  recordFailoverEvent({
    requestedModel: 'gemini-3-pro',
    provider: 'openrouter',
    resolvedModel: 'google/gemini-3-flash',
    attempt: 1,
    kind: 'model-fallback',
    timestamp: 2000,
  });
  recordFailoverEvent({
    requestedModel: 'gemini-3-pro',
    provider: 'nvidia',
    resolvedModel: 'meta/llama-3',
    attempt: 2,
    kind: 'failover',
    fallback: true,
    timestamp: 3000,
  });
  for (let i = 0; i < 205; i++) {
    recordFailoverEvent({
      requestedModel: `m/${i}`,
      provider: 'custom',
      resolvedModel: `m/${i}`,
      attempt: 1,
      kind: 'retry',
      timestamp: 4000 + i * 10,
    });
  }
  const snap = getFailoverDiagnostics();
  assert.equal(snap.events.length, 200);
  assert.equal(snap.counters.rateLimited429, 1);
  assert.equal(snap.counters.retries, 206);
  assert.equal(snap.counters.modelFallbacks, 1);
  assert.equal(snap.counters.providerFailovers, 1);
  assert.ok(snap.buckets.length >= 1);

  clearFailoverDiagnostics();
  const cleared = getFailoverDiagnostics();
  assert.equal(cleared.events.length, 0);
  assert.equal(cleared.counters.rateLimited429, 0);
  assert.equal(cleared.counters.retries, 0);
});
