/** Process-local, bounded diagnostics. No prompts, response text, URLs or credentials are retained. */
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface ModelUsageRate {
  inputPerM: number;
  cachedInputPerM?: number;
  outputPerM: number;
  longContextThreshold?: number;
  longInputPerM?: number;
  longCachedInputPerM?: number;
  longOutputPerM?: number;
}

export interface ModelUsageEntry {
  requests: number;
  measuredRequests: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  estimatedCostUsd: number;
  budgetExceededCount: number;
  lastBudgetExceededAt?: number;
  rate?: ModelUsageRate;
  budgetUsd?: number;
  expiresAt?: string;
}

export interface UsageLedgerSnapshot {
  totalEstimatedCostUsd: number;
  totalBudgetUsd?: number;
  remainingBudgetUsd?: number;
  budgetExceededCount: number;
  models: Record<string, ModelUsageEntry>;
}

export type DiagnosticOutcome = 'succeeded' | 'failed' | 'cancelled';
export type NativeRoute = 'google' | 'account-pool';
export interface DiagnosticRequest {
  id: string;
  timestamp: number;
  model: string;
  provider: string;
  stream: boolean;
  kind: 'request' | 'generation-test' | 'native';
  outcome: DiagnosticOutcome;
  status?: number;
  latencyMs: number;
  overflowFrom?: string;
  requestedModel?: string;
  route?: NativeRoute;
  correlationId?: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
}

export interface FailoverEvent {
  id: string;
  correlationId?: string;
  timestamp: number;
  requestedModel: string;
  overflowFrom?: string;
  targetModel: string;
  targetProvider: string;
  status?: number;
  outcome: DiagnosticOutcome;
  latencyMs: number;
  route?: NativeRoute;
}

export interface FailoverBucket {
  start: number;
  end: number;
  quota429: number;
  overflowAttempts: number;
  poolFailovers: number;
}

export interface FailoverCounters {
  quota429: number;
  overflowAttempts: number;
  overflowSucceeded: number;
  overflowFailed: number;
  poolFailovers: number;
}

const MAX_REQUESTS = 200;
const requests: DiagnosticRequest[] = [];
const counters: FailoverCounters = {
  quota429: 0,
  overflowAttempts: 0,
  overflowSucceeded: 0,
  overflowFailed: 0,
  poolFailovers: 0,
};
let epoch = 0;
let active = 0;
let startedAt = Date.now();
let ledgerPath: string | null = null;
const usageLedger = new Map<string, ModelUsageEntry>();

const finiteNonNegative = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;

function normalizeRate(raw: unknown): ModelUsageRate | undefined {
  const r = object(raw);
  const inputPerM = finiteNonNegative(r.inputPerM);
  const outputPerM = finiteNonNegative(r.outputPerM);
  if (inputPerM === undefined || outputPerM === undefined) return undefined;
  const cachedInputPerM = finiteNonNegative(r.cachedInputPerM);
  const longContextThreshold = count(r.longContextThreshold);
  const longInputPerM = finiteNonNegative(r.longInputPerM);
  const longCachedInputPerM = finiteNonNegative(r.longCachedInputPerM);
  const longOutputPerM = finiteNonNegative(r.longOutputPerM);
  return {
    inputPerM,
    outputPerM,
    ...(cachedInputPerM !== undefined ? { cachedInputPerM } : {}),
    ...(longContextThreshold !== undefined ? { longContextThreshold } : {}),
    ...(longInputPerM !== undefined ? { longInputPerM } : {}),
    ...(longCachedInputPerM !== undefined ? { longCachedInputPerM } : {}),
    ...(longOutputPerM !== undefined ? { longOutputPerM } : {}),
  };
}

function emptyUsageEntry(): ModelUsageEntry {
  return {
    requests: 0,
    measuredRequests: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    estimatedCostUsd: 0,
    budgetExceededCount: 0,
  };
}

function normalizeModelKey(model: string): string {
  return label(model)
    .replace(/^models\/[^/]+\//, '')
    .replace(/^models\//, '');
}

/** Compute estimated request cost in USD using optional tiered input/cached/output rates (per 1M tokens). */
export function estimateRequestCostUsd(
  usage: { inputTokens?: number; outputTokens?: number; cachedTokens?: number },
  rate?: ModelUsageRate,
): number | undefined {
  if (!rate) return undefined;
  const input = usage.inputTokens ?? 0;
  const output = usage.outputTokens ?? 0;
  const cached = Math.min(input, usage.cachedTokens ?? 0);
  const uncached = Math.max(0, input - cached);
  const isLong = rate.longContextThreshold !== undefined && input > rate.longContextThreshold;
  const inPerM = isLong ? (rate.longInputPerM ?? rate.inputPerM) : rate.inputPerM;
  const cachePerM = isLong
    ? (rate.longCachedInputPerM ?? rate.cachedInputPerM ?? inPerM)
    : (rate.cachedInputPerM ?? inPerM);
  const outPerM = isLong ? (rate.longOutputPerM ?? rate.outputPerM) : rate.outputPerM;
  return (uncached * inPerM + cached * cachePerM + output * outPerM) / 1_000_000;
}

function loadUsageLedger(): void {
  usageLedger.clear();
  if (!ledgerPath || !fs.existsSync(ledgerPath)) return;
  try {
    const parsed = object(JSON.parse(fs.readFileSync(ledgerPath, 'utf8')));
    const models = object(parsed.models);
    for (const [key, value] of Object.entries(models)) {
      const m = object(value);
      const entry = emptyUsageEntry();
      entry.requests = count(m.requests) ?? 0;
      entry.measuredRequests = count(m.measuredRequests) ?? 0;
      entry.inputTokens = count(m.inputTokens) ?? 0;
      entry.outputTokens = count(m.outputTokens) ?? 0;
      entry.cachedTokens = count(m.cachedTokens) ?? 0;
      entry.estimatedCostUsd = finiteNonNegative(m.estimatedCostUsd) ?? 0;
      entry.budgetExceededCount = count(m.budgetExceededCount) ?? 0;
      const lastExceeded = count(m.lastBudgetExceededAt);
      if (lastExceeded !== undefined) entry.lastBudgetExceededAt = lastExceeded;
      const rate = normalizeRate(m.rate);
      if (rate) entry.rate = rate;
      const budgetUsd = finiteNonNegative(m.budgetUsd);
      if (budgetUsd !== undefined) entry.budgetUsd = budgetUsd;
      if (typeof m.expiresAt === 'string' && m.expiresAt.trim()) entry.expiresAt = label(m.expiresAt.trim());
      usageLedger.set(label(key), entry);
    }
  } catch {
    // Corrupted ledger files must never break proxy or UI startup.
  }
}

function persistUsageLedger(): void {
  if (!ledgerPath) return;
  try {
    fs.mkdirSync(path.dirname(ledgerPath), { recursive: true });
    const models: Record<string, ModelUsageEntry> = {};
    for (const [key, entry] of usageLedger.entries()) models[key] = entry;
    const tmp = `${ledgerPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, models }, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, ledgerPath);
  } catch {
    // Best-effort persistence must never interrupt model requests.
  }
}

/** Enable persistent cumulative token/cost tracking; pass null to disable (for isolated tests). */
export function configureUsageLedger(filePath: string | null): void {
  ledgerPath = filePath;
  loadUsageLedger();
}

export function resetUsageLedger(): { success: true } {
  usageLedger.clear();
  persistUsageLedger();
  return { success: true };
}

function recordUsageLedger(
  model: string,
  usage: { inputTokens?: number; outputTokens?: number; cachedTokens?: number },
  budgetExceeded: boolean,
): void {
  const key = normalizeModelKey(model);
  if (!key) return;
  const hasUsage = usage.inputTokens !== undefined || usage.outputTokens !== undefined;
  const existing = usageLedger.get(key) ?? usageLedger.get(label(model));
  const entry = existing ?? emptyUsageEntry();
  const targetKey = existing && usageLedger.has(label(model)) ? label(model) : key;
  if (!existing && !ledgerPath && !hasUsage && !budgetExceeded) return;
  entry.requests += 1;
  if (hasUsage) {
    entry.measuredRequests += 1;
    entry.inputTokens += usage.inputTokens ?? 0;
    entry.outputTokens += usage.outputTokens ?? 0;
    entry.cachedTokens += usage.cachedTokens ?? 0;
    const cost = estimateRequestCostUsd(usage, entry.rate);
    if (cost !== undefined) entry.estimatedCostUsd += cost;
  }
  if (budgetExceeded) {
    entry.budgetExceededCount += 1;
    entry.lastBudgetExceededAt = Date.now();
  }
  usageLedger.set(targetKey, entry);
  persistUsageLedger();
}

export function getUsageLedgerSnapshot(): UsageLedgerSnapshot {
  const models: Record<string, ModelUsageEntry> = {};
  let totalEstimatedCostUsd = 0;
  let totalBudgetUsd = 0;
  let hasBudget = false;
  let budgetExceededCount = 0;
  for (const [key, entry] of usageLedger.entries()) {
    models[key] = { ...entry, ...(entry.rate ? { rate: { ...entry.rate } } : {}) };
    totalEstimatedCostUsd += entry.estimatedCostUsd;
    budgetExceededCount += entry.budgetExceededCount;
    if (entry.budgetUsd !== undefined) {
      hasBudget = true;
      totalBudgetUsd += entry.budgetUsd;
    }
  }
  return {
    totalEstimatedCostUsd,
    ...(hasBudget ? { totalBudgetUsd, remainingBudgetUsd: totalBudgetUsd - totalEstimatedCostUsd } : {}),
    budgetExceededCount,
    models,
  };
}
const label = (value: string) =>
  String(value)
    .replace(/[\x00-\x1f\x7f]/g, '')
    .slice(0, 160);
const count = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

export function beginDiagnosticRequest(input: {
  model: string;
  provider: string;
  stream: boolean;
  kind?: 'request' | 'generation-test' | 'native';
  overflowFrom?: string;
  requestedModel?: string;
  correlationId?: string;
}) {
  const id = randomUUID();
  const correlationId = input.correlationId ? label(input.correlationId) : undefined;
  const timestamp = Date.now();
  const requestEpoch = epoch;
  const usage: { inputTokens?: number; outputTokens?: number; cachedTokens?: number } = {};
  let finished = false;
  active += 1;
  const update = (key: keyof typeof usage, value: unknown) => {
    const measured = count(value);
    if (measured !== undefined) usage[key] = Math.max(usage[key] ?? 0, measured);
  };
  return {
    id,
    /** Usage belongs to the final attempted provider/model, not a sum of retry billing. */
    resetUsage(): void {
      if (finished) return;
      delete usage.inputTokens;
      delete usage.outputTokens;
      delete usage.cachedTokens;
    },
    observe(value: unknown, format: 'openai' | 'anthropic' | 'google'): void {
      if (finished || !value || typeof value !== 'object') return;
      const raw = object(value);
      const data = raw.response && typeof raw.response === 'object' ? object(raw.response) : raw;
      if (format === 'openai') {
        const u = object(data.usage);
        update('inputTokens', u.prompt_tokens);
        update('outputTokens', u.completion_tokens);
        update('cachedTokens', object(u.prompt_tokens_details).cached_tokens);
      } else if (format === 'anthropic') {
        const u = object(data.usage || object(data.message).usage);
        const uncached = count(u.input_tokens);
        if (uncached !== undefined)
          update(
            'inputTokens',
            uncached + (count(u.cache_read_input_tokens) ?? 0) + (count(u.cache_creation_input_tokens) ?? 0),
          );
        update('outputTokens', u.output_tokens);
        update('cachedTokens', u.cache_read_input_tokens);
      } else {
        const u = object(data.usageMetadata);
        update('inputTokens', u.promptTokenCount);
        update('outputTokens', u.candidatesTokenCount);
        update('cachedTokens', u.cachedContentTokenCount);
      }
    },
    finish(result: {
      outcome: DiagnosticOutcome;
      status?: number;
      model?: string;
      provider?: string;
      route?: NativeRoute;
      budgetExceeded?: boolean;
    }): void {
      if (finished) return;
      finished = true;
      active = Math.max(0, active - 1);
      if (requestEpoch !== epoch) return;
      const status = count(result.status);
      const validStatus = status !== undefined && status >= 100 && status <= 599 ? status : undefined;
      const resolvedModel = result.model ?? input.model;
      // Cumulative counters survive ring eviction; 403 is never counted as quota/overflow.
      if (validStatus === 429) counters.quota429 += 1;
      if (input.overflowFrom) {
        counters.overflowAttempts += 1;
        if (result.outcome === 'succeeded') counters.overflowSucceeded += 1;
        else if (result.outcome === 'failed') counters.overflowFailed += 1;
      }
      if (result.route === 'account-pool' && result.outcome === 'succeeded') {
        counters.poolFailovers += 1;
      }
      requests.unshift({
        id,
        timestamp,
        model: label(resolvedModel),
        provider: label(result.provider ?? input.provider),
        stream: input.stream,
        kind: input.kind || 'request',
        outcome: result.outcome,
        ...(validStatus !== undefined ? { status: validStatus } : {}),
        latencyMs: Math.max(0, Date.now() - timestamp),
        ...(input.overflowFrom ? { overflowFrom: label(input.overflowFrom) } : {}),
        ...(input.requestedModel &&
        input.requestedModel.replace(/^models\//, '') !== resolvedModel.replace(/^models\//, '')
          ? { requestedModel: label(input.requestedModel) }
          : {}),
        ...(result.route ? { route: result.route } : {}),
        ...(correlationId ? { correlationId } : {}),
        ...usage,
      });
      requests.length = Math.min(requests.length, MAX_REQUESTS);
      if (input.kind !== 'generation-test') {
        recordUsageLedger(resolvedModel, usage, Boolean(result.budgetExceeded));
      }
    },
  };
}

export function getFailoverTimeline(options: { bucketMs?: number } = {}) {
  const nativeById = new Map<string, DiagnosticRequest>();
  for (const r of requests) {
    if (r.kind === 'native') nativeById.set(r.id, r);
  }
  const linkedNativeIds = new Set<string>();
  const events: FailoverEvent[] = [];
  for (const r of requests) {
    if (r.overflowFrom) {
      const origin = r.correlationId ? nativeById.get(r.correlationId) : undefined;
      if (origin) linkedNativeIds.add(origin.id);
      events.push({
        id: r.id,
        ...(r.correlationId ? { correlationId: r.correlationId } : {}),
        timestamp: r.timestamp,
        requestedModel: r.requestedModel || origin?.model || r.overflowFrom,
        overflowFrom: r.overflowFrom,
        targetModel: r.model,
        targetProvider: r.provider,
        status: origin?.status ?? r.status,
        outcome: r.outcome,
        latencyMs: r.latencyMs,
        route: r.route,
      });
    } else if (r.route === 'account-pool' && r.outcome === 'succeeded') {
      events.push({
        id: r.id,
        timestamp: r.timestamp,
        requestedModel: r.requestedModel || r.model,
        targetModel: r.model,
        targetProvider: r.provider,
        status: r.status,
        outcome: r.outcome,
        latencyMs: r.latencyMs,
        route: r.route,
      });
    } else if (r.status === 429 && r.kind === 'native' && !linkedNativeIds.has(r.id)) {
      // Wait for pass 2 so linked native entries are always marked before emitting standalone 429s.
    }
  }
  for (const r of requests) {
    if (r.status === 429 && !r.overflowFrom && !linkedNativeIds.has(r.id) && r.kind === 'native') {
      events.push({
        id: r.id,
        timestamp: r.timestamp,
        requestedModel: r.requestedModel || r.model,
        targetModel: r.model,
        targetProvider: r.provider,
        status: r.status,
        outcome: r.outcome,
        latencyMs: r.latencyMs,
        route: r.route,
      });
    }
  }
  events.sort((a, b) => b.timestamp - a.timestamp);

  let minTs = Infinity;
  let maxTs = -Infinity;
  for (const r of requests) {
    if (r.status === 429 || r.overflowFrom || r.route === 'account-pool') {
      minTs = Math.min(minTs, r.timestamp);
      maxTs = Math.max(maxTs, r.timestamp);
    }
  }
  const span = Number.isFinite(minTs) && Number.isFinite(maxTs) ? maxTs - minTs : 0;
  const bucketMs =
    typeof options.bucketMs === 'number' && options.bucketMs > 0
      ? options.bucketMs
      : span > 2 * 60 * 60 * 1000
        ? 5 * 60 * 1000
        : 60 * 1000;

  const bucketMap = new Map<number, FailoverBucket>();
  for (const r of requests) {
    const is429 = r.status === 429;
    const isOverflow = Boolean(r.overflowFrom);
    const isPool = r.route === 'account-pool' && r.outcome === 'succeeded';
    if (!is429 && !isOverflow && !isPool) continue;
    const start = Math.floor(r.timestamp / bucketMs) * bucketMs;
    let bucket = bucketMap.get(start);
    if (!bucket) {
      bucket = { start, end: start + bucketMs, quota429: 0, overflowAttempts: 0, poolFailovers: 0 };
      bucketMap.set(start, bucket);
    }
    if (is429) bucket.quota429 += 1;
    if (isOverflow) bucket.overflowAttempts += 1;
    if (isPool) bucket.poolFailovers += 1;
  }
  const buckets = [...bucketMap.values()].sort((a, b) => a.start - b.start);

  return {
    counters: { ...counters },
    bucketMs,
    events,
    buckets,
  };
}

export function getDiagnostics() {
  const recentModels = getRecentModelNames();
  const total = (key: 'inputTokens' | 'outputTokens' | 'cachedTokens') =>
    requests.reduce((sum, r) => sum + (r[key] ?? 0), 0);
  return {
    success: true,
    startedAt,
    active,
    capacity: MAX_REQUESTS,
    summary: {
      requests: requests.length,
      succeeded: requests.filter((r) => r.outcome === 'succeeded').length,
      failed: requests.filter((r) => r.outcome === 'failed').length,
      cancelled: requests.filter((r) => r.outcome === 'cancelled').length,
      measuredRequests: requests.filter((r) => r.inputTokens !== undefined || r.outputTokens !== undefined).length,
      measuredInputRequests: requests.filter((r) => r.inputTokens !== undefined).length,
      measuredOutputRequests: requests.filter((r) => r.outputTokens !== undefined).length,
      measuredCachedRequests: requests.filter((r) => r.cachedTokens !== undefined).length,
      inputTokens: total('inputTokens'),
      outputTokens: total('outputTokens'),
      cachedTokens: total('cachedTokens'),
    },
    failover: getFailoverTimeline(),
    usageLedger: getUsageLedgerSnapshot(),
    recentModels,
    requests: requests.map((r) => ({ ...r })),
  };
}

export function getRecentModelNames(): string[] {
  return [
    ...new Set(requests.filter((r) => r.outcome === 'succeeded' && r.kind === 'request').map((r) => r.model)),
  ].slice(0, 5);
}

export function clearDiagnostics() {
  epoch += 1;
  requests.length = 0;
  counters.quota429 = 0;
  counters.overflowAttempts = 0;
  counters.overflowSucceeded = 0;
  counters.overflowFailed = 0;
  counters.poolFailovers = 0;
  startedAt = Date.now();
  return { success: true };
}
