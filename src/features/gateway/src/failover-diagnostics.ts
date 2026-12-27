/** Process-local, bounded Gateway failover and 429 retry diagnostics (no prompts, responses, URLs, or keys). */
import { randomUUID } from 'node:crypto';

export type GatewayFailoverKind = 'retry-429' | 'retry' | 'failover' | 'model-fallback' | 'exhausted';

export interface GatewayFailoverEvent {
  id: string;
  timestamp: number;
  requestedModel: string;
  provider: string;
  resolvedModel: string;
  attempt: number;
  kind: GatewayFailoverKind;
  status?: number;
  waitMs?: number;
  fallback?: boolean;
}

export interface GatewayFailoverCounters {
  rateLimited429: number;
  retries: number;
  providerFailovers: number;
  modelFallbacks: number;
  exhausted: number;
}

export interface GatewayFailoverBucket {
  start: number;
  end: number;
  rateLimited429: number;
  retries: number;
  failovers: number;
}

const MAX_EVENTS = 200;
const events: GatewayFailoverEvent[] = [];
const counters: GatewayFailoverCounters = {
  rateLimited429: 0,
  retries: 0,
  providerFailovers: 0,
  modelFallbacks: 0,
  exhausted: 0,
};
let startedAt = Date.now();

const label = (value: unknown): string =>
  String(value ?? '')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .slice(0, 160);

const safeInt = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

export function recordFailoverEvent(input: {
  requestedModel: string;
  provider: string;
  resolvedModel: string;
  attempt: number;
  kind: GatewayFailoverKind;
  status?: number;
  waitMs?: number;
  fallback?: boolean;
  timestamp?: number;
}): GatewayFailoverEvent {
  const timestamp = safeInt(input.timestamp) ?? Date.now();
  const status = safeInt(input.status);
  const waitMs = safeInt(input.waitMs);
  const entry: GatewayFailoverEvent = {
    id: randomUUID(),
    timestamp,
    requestedModel: label(input.requestedModel),
    provider: label(input.provider),
    resolvedModel: label(input.resolvedModel),
    attempt: safeInt(input.attempt) ?? 1,
    kind: input.kind,
    ...(status !== undefined && status >= 100 && status <= 599 ? { status } : {}),
    ...(waitMs !== undefined ? { waitMs } : {}),
    ...(input.fallback ? { fallback: true } : {}),
  };

  if (input.kind === 'retry-429') {
    counters.rateLimited429 += 1;
    counters.retries += 1;
  } else if (input.kind === 'retry') {
    counters.retries += 1;
  } else if (input.kind === 'failover') {
    counters.providerFailovers += 1;
  } else if (input.kind === 'model-fallback') {
    counters.modelFallbacks += 1;
  } else if (input.kind === 'exhausted') {
    counters.exhausted += 1;
  }

  events.unshift(entry);
  if (events.length > MAX_EVENTS) events.length = MAX_EVENTS;
  return { ...entry };
}

export function getFailoverDiagnostics(options: { bucketMs?: number } = {}) {
  let minTs = Infinity;
  let maxTs = -Infinity;
  for (const e of events) {
    minTs = Math.min(minTs, e.timestamp);
    maxTs = Math.max(maxTs, e.timestamp);
  }
  const span = Number.isFinite(minTs) && Number.isFinite(maxTs) ? maxTs - minTs : 0;
  const bucketMs =
    typeof options.bucketMs === 'number' && options.bucketMs > 0
      ? options.bucketMs
      : span > 2 * 60 * 60 * 1000
        ? 5 * 60 * 1000
        : 60 * 1000;

  const bucketMap = new Map<number, GatewayFailoverBucket>();
  for (const e of events) {
    const start = Math.floor(e.timestamp / bucketMs) * bucketMs;
    let bucket = bucketMap.get(start);
    if (!bucket) {
      bucket = { start, end: start + bucketMs, rateLimited429: 0, retries: 0, failovers: 0 };
      bucketMap.set(start, bucket);
    }
    if (e.kind === 'retry-429') {
      bucket.rateLimited429 += 1;
      bucket.retries += 1;
    } else if (e.kind === 'retry') {
      bucket.retries += 1;
    } else if (e.kind === 'failover' || e.kind === 'model-fallback' || e.kind === 'exhausted') {
      bucket.failovers += 1;
    }
  }
  const buckets = [...bucketMap.values()].sort((a, b) => a.start - b.start);

  return {
    startedAt,
    capacity: MAX_EVENTS,
    bucketMs,
    counters: { ...counters },
    buckets,
    events: events.map((e) => ({ ...e })),
  };
}

export function clearFailoverDiagnostics(): { ok: true } {
  events.length = 0;
  counters.rateLimited429 = 0;
  counters.retries = 0;
  counters.providerFailovers = 0;
  counters.modelFallbacks = 0;
  counters.exhausted = 0;
  startedAt = Date.now();
  return { ok: true };
}
