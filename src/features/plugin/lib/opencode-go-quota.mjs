import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { comparableKey, estimateCost, OPENCODE_GO_DOCS, OPENCODE_GO_PLANS, OPENCODE_GO_SOURCE, resolveModelRate } from './pricing.mjs';

export { OPENCODE_GO_PLANS };

const OPENCODE_GO_PATH_RE = /^\/(?:inference|zen)\/go(?:\/|$)/;
const isPlainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const finiteNonNegative = value => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0);
const optionalNonNegative = value => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);

function readJsonFile(filePath) {
  try {
    if (!filePath || !existsSync(filePath)) return null;
    const raw = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function isOpenCodeGoApiUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const url = new URL(rawUrl.trim());
    return url.origin === 'https://opencode.ai' && OPENCODE_GO_PATH_RE.test(url.pathname);
  } catch {
    return false;
  }
}

function normalizeConfiguredId(raw) {
  return String(raw || '')
    .trim()
    .replace(/^models\/[^/]+\//i, '')
    .replace(/^models\//i, '')
    .trim();
}

/** Read only non-secret OpenCode Go model metadata from custom_models.json. */
export function readOpenCodeGoConfiguredModels(appDataDir) {
  const parsed = readJsonFile(appDataDir ? join(appDataDir, 'custom_models.json') : '');
  const list = Array.isArray(parsed?.models) ? parsed.models : [];
  const seen = new Set();
  const result = [];
  for (const item of list) {
    if (!isPlainObject(item)) continue;
    const provider = String(item.provider || '').trim().toLowerCase();
    if (provider !== 'opencode-go' && !isOpenCodeGoApiUrl(item.apiUrl)) continue;
    const externalId = normalizeConfiguredId(item.externalModelName || item.name);
    if (!externalId) continue;
    const key = comparableKey(externalId);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push({
      id: externalId,
      key,
      displayName: typeof item.displayName === 'string' && item.displayName.trim() ? item.displayName.trim() : externalId
    });
  }
  return result;
}

function emptyLedgerEntry() {
  return {
    requests: 0,
    measuredRequests: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    estimatedCostUsd: 0,
    budgetExceededCount: 0,
    lastBudgetExceededAt: null
  };
}

function mergeLedgerEntry(target, raw) {
  if (!isPlainObject(raw)) return;
  target.requests += finiteNonNegative(raw.requests);
  target.measuredRequests += finiteNonNegative(raw.measuredRequests);
  target.inputTokens += finiteNonNegative(raw.inputTokens);
  target.outputTokens += finiteNonNegative(raw.outputTokens);
  target.cachedTokens += finiteNonNegative(raw.cachedTokens);
  target.estimatedCostUsd += finiteNonNegative(raw.estimatedCostUsd);
  target.budgetExceededCount += finiteNonNegative(raw.budgetExceededCount);
  const lastExceeded = optionalNonNegative(raw.lastBudgetExceededAt);
  if (lastExceeded !== null && (target.lastBudgetExceededAt === null || lastExceeded > target.lastBudgetExceededAt)) {
    target.lastBudgetExceededAt = lastExceeded;
  }
}

export function readUsageLedger(appDataDir) {
  const filePath = appDataDir ? join(appDataDir, 'usage_ledger.json') : '';
  const parsed = readJsonFile(filePath);
  if (!parsed) return { present: false, byKey: new Map() };
  const rawModels = isPlainObject(parsed.models) ? parsed.models : {};
  const byKey = new Map();
  for (const [rawKey, entry] of Object.entries(rawModels)) {
    const key = comparableKey(normalizeConfiguredId(rawKey));
    if (!key) continue;
    const acc = byKey.get(key) || emptyLedgerEntry();
    mergeLedgerEntry(acc, entry);
    byKey.set(key, acc);
  }
  return { present: true, byKey };
}

function normalizeMonthlyUsage(raw) {
  if (!isPlainObject(raw)) return { go: null, 'go-plus': null, 'go-teams': null };
  return {
    go: optionalNonNegative(raw.go),
    'go-plus': optionalNonNegative(raw['go-plus']),
    'go-teams': optionalNonNegative(raw['go-teams'])
  };
}

function clampDay(year, monthIndex, billingDay) {
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  return Math.min(billingDay, lastDay);
}

/** Resolve active billing cycle start/next reset for a billing day (1..31), or null when cumulative. */
export function resolveBillingCycle(nowInput = new Date(), billingDay = null) {
  if (!Number.isInteger(billingDay) || billingDay < 1 || billingDay > 31) {
    return { billingDay: null, cycleKey: null, cycleStartAt: null, nextResetAt: null };
  }
  const now = nowInput instanceof Date ? nowInput : new Date(nowInput);
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const day = now.getUTCDate();
  const curMonthDay = clampDay(year, month, billingDay);
  const startYear = day >= curMonthDay ? year : (month === 0 ? year - 1 : year);
  const startMonth = day >= curMonthDay ? month : (month === 0 ? 11 : month - 1);
  const startDay = clampDay(startYear, startMonth, billingDay);
  const nextYear = startMonth === 11 ? startYear + 1 : startYear;
  const nextMonth = startMonth === 11 ? 0 : startMonth + 1;
  const nextDay = clampDay(nextYear, nextMonth, billingDay);
  const startIso = `${startYear}-${String(startMonth + 1).padStart(2, '0')}-${String(startDay).padStart(2, '0')}`;
  const startMs = Date.UTC(startYear, startMonth, startDay, 0, 0, 0, 0);
  const nextMs = Date.UTC(nextYear, nextMonth, nextDay, 0, 0, 0, 0);
  return {
    billingDay,
    cycleKey: startIso,
    cycleStartAt: new Date(startMs).toISOString(),
    nextResetAt: new Date(nextMs).toISOString()
  };
}

/** Classify spend ratio against cap/budget: >= 100% or budgetExceededCount > 0 -> exceeded, >= 80% -> warning. */
export function classifyBudgetAlert(usedUsd, limitUsd, budgetExceededCount = 0) {
  if (finiteNonNegative(budgetExceededCount) > 0) return 'exceeded';
  if (typeof limitUsd !== 'number' || !Number.isFinite(limitUsd) || limitUsd <= 0) return 'none';
  if (typeof usedUsd !== 'number' || !Number.isFinite(usedUsd) || usedUsd < 0) return 'none';
  const ratio = usedUsd / limitUsd;
  if (ratio >= 1) return 'exceeded';
  if (ratio >= 0.8) return 'warning';
  return 'none';
}

function subtractBaseline(entry, baseline) {
  if (!isPlainObject(baseline)) return entry;
  return {
    ...entry,
    requests: Math.max(0, entry.requests - finiteNonNegative(baseline.requests)),
    measuredRequests: Math.max(0, entry.measuredRequests - finiteNonNegative(baseline.measuredRequests)),
    inputTokens: Math.max(0, entry.inputTokens - finiteNonNegative(baseline.inputTokens)),
    outputTokens: Math.max(0, entry.outputTokens - finiteNonNegative(baseline.outputTokens)),
    cachedTokens: Math.max(0, entry.cachedTokens - finiteNonNegative(baseline.cachedTokens)),
    estimatedCostUsd: Math.max(0, entry.estimatedCostUsd - finiteNonNegative(baseline.estimatedCostUsd)),
    budgetExceededCount: Math.max(0, entry.budgetExceededCount - finiteNonNegative(baseline.budgetExceededCount))
  };
}

/** Build a non-destructive baseline snapshot of usage_ledger.json for the active billing cycle. */
export function createCycleBaselineSnapshot(appDataDir, cycleKey, nowInput = new Date()) {
  const ledger = readUsageLedger(appDataDir);
  const models = {};
  for (const [key, entry] of ledger.byKey.entries()) {
    models[key] = {
      requests: entry.requests,
      measuredRequests: entry.measuredRequests,
      inputTokens: entry.inputTokens,
      outputTokens: entry.outputTokens,
      cachedTokens: entry.cachedTokens,
      estimatedCostUsd: entry.estimatedCostUsd,
      budgetExceededCount: entry.budgetExceededCount
    };
  }
  const now = nowInput instanceof Date ? nowInput : new Date(nowInput);
  return {
    cycleKey: cycleKey || 'manual',
    capturedAt: now.toISOString(),
    models
  };
}

/**
 * Compare local cumulative (or billing-cycle delta) usage_ledger.json totals against OpenCode Go monthly caps.
 * Never reads or returns API keys, headers, or URL credentials.
 */
export function buildOpenCodeGoQuotaSnapshot({
  appDataDir = '',
  rates = [],
  opencodeLimits = [],
  plan = 'go',
  pricingMode = 'standard',
  checkedAt = null,
  billingDay = null,
  cycleBaseline = null,
  now = new Date()
} = {}) {
  const selectedPlan = OPENCODE_GO_PLANS.includes(plan) ? plan : 'go';
  const cycleInfo = resolveBillingCycle(now, billingDay);
  const activeBaseline =
    isPlainObject(cycleBaseline) &&
    isPlainObject(cycleBaseline.models) &&
    (cycleInfo.cycleKey ? cycleBaseline.cycleKey === cycleInfo.cycleKey : cycleBaseline.cycleKey === 'manual')
      ? cycleBaseline
      : null;
  const cycle = {
    ...cycleInfo,
    hasBaseline: Boolean(activeBaseline),
    baselineCapturedAt: activeBaseline?.capturedAt || null,
    isPartial: Boolean(cycleInfo.cycleKey && !activeBaseline)
  };
  const configured = readOpenCodeGoConfiguredModels(appDataDir);
  if (!configured.length) {
    return {
      available: false,
      source: OPENCODE_GO_SOURCE,
      docsUrl: OPENCODE_GO_DOCS,
      plan: selectedPlan,
      checkedAt: checkedAt || null,
      hasLimits: Array.isArray(opencodeLimits) && opencodeLimits.length > 0,
      ledgerPresent: false,
      cycle,
      models: [],
      totals: {
        configuredCount: 0,
        measuredModels: 0,
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        estimatedCostUsd: 0,
        cappedLimitUsd: 0,
        budgetExceededCount: 0,
        alertLevel: 'none',
        warningCount: 0,
        exceededCount: 0
      }
    };
  }

  const ledger = readUsageLedger(appDataDir);
  const limitByKey = new Map();
  for (const item of Array.isArray(opencodeLimits) ? opencodeLimits : []) {
    if (!isPlainObject(item)) continue;
    const key = comparableKey(item.model || item.canonicalModel);
    if (!key || limitByKey.has(key)) continue;
    limitByKey.set(key, {
      monthlyUsage: normalizeMonthlyUsage(item.monthlyUsage),
      unlimited: Boolean(item.unlimited),
      verifiedAt: typeof item.verifiedAt === 'string' ? item.verifiedAt : null
    });
  }

  const mode = pricingMode === 'promo' ? 'promo' : 'standard';
  const models = [];
  const totals = {
    configuredCount: configured.length,
    measuredModels: 0,
    requests: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    estimatedCostUsd: 0,
    cappedLimitUsd: 0,
    budgetExceededCount: 0,
    alertLevel: 'none',
    warningCount: 0,
    exceededCount: 0
  };

  for (const model of configured) {
    const rawEntry = ledger.byKey.get(model.key) || emptyLedgerEntry();
    const modelBaseline = activeBaseline?.models?.[model.key] || null;
    const entry = modelBaseline ? subtractBaseline(rawEntry, modelBaseline) : rawEntry;
    const limitEntry = limitByKey.get(model.key) || null;
    const monthlyUsage = limitEntry ? limitEntry.monthlyUsage : { go: null, 'go-plus': null, 'go-teams': null };
    const limitUsd = monthlyUsage[selectedPlan];
    const hasTokens = entry.inputTokens > 0 || entry.outputTokens > 0 || entry.cachedTokens > 0;
    const cachedTokens = Math.min(entry.inputTokens, entry.cachedTokens);
    const uncachedInputTokens = Math.max(0, entry.inputTokens - cachedTokens);
    const resolved = resolveModelRate(model.id, rates, { pricingMode: mode });

    let estimatedCostUsd = 0;
    let costSource = null;
    if (hasTokens) {
      // usage_ledger.inputTokens includes cachedTokens; pricing.estimateCost expects uncached input + cacheReadTokens.
      const computed = estimateCost(
        {
          model: model.id,
          inputTokens: uncachedInputTokens,
          cacheReadTokens: cachedTokens,
          outputTokens: entry.outputTokens
        },
        rates,
        { pricingMode: mode }
      );
      if (computed !== null && Number.isFinite(computed)) {
        estimatedCostUsd = computed;
        costSource = resolved?.sourceType || 'official';
      } else if (entry.estimatedCostUsd > 0) {
        estimatedCostUsd = entry.estimatedCostUsd;
        costSource = 'ledger';
      } else {
        estimatedCostUsd = null;
      }
    } else if (entry.requests > 0 && entry.measuredRequests === 0) {
      estimatedCostUsd = null;
    }

    const usedFraction = limitUsd !== null && limitUsd > 0 && estimatedCostUsd !== null
      ? estimatedCostUsd / limitUsd
      : null;
    const remainingFraction = usedFraction !== null ? Math.max(0, Math.min(1, 1 - usedFraction)) : null;
    const remainingUsd = limitUsd !== null && estimatedCostUsd !== null ? Math.max(0, limitUsd - estimatedCostUsd) : null;
    const overLimit = limitUsd !== null && estimatedCostUsd !== null && estimatedCostUsd > limitUsd;
    const unlimited = Boolean(limitEntry && (limitEntry.unlimited || limitUsd === null));
    const alertLevel = classifyBudgetAlert(estimatedCostUsd, limitUsd, entry.budgetExceededCount);
    if (alertLevel === 'exceeded') {
      totals.exceededCount += 1;
      totals.alertLevel = 'exceeded';
    } else if (alertLevel === 'warning') {
      totals.warningCount += 1;
      if (totals.alertLevel === 'none') totals.alertLevel = 'warning';
    }

    totals.requests += entry.requests;
    totals.inputTokens += entry.inputTokens;
    totals.outputTokens += entry.outputTokens;
    totals.cachedTokens += cachedTokens;
    totals.budgetExceededCount += entry.budgetExceededCount;
    if (entry.measuredRequests > 0) totals.measuredModels += 1;
    if (estimatedCostUsd !== null) totals.estimatedCostUsd += estimatedCostUsd;
    if (limitUsd !== null) totals.cappedLimitUsd += limitUsd;

    models.push({
      id: model.id,
      displayName: model.displayName,
      requests: entry.requests,
      measuredRequests: entry.measuredRequests,
      inputTokens: entry.inputTokens,
      uncachedInputTokens,
      outputTokens: entry.outputTokens,
      cachedTokens,
      estimatedCostUsd,
      costSource,
      monthlyUsage,
      limitUsd,
      remainingUsd,
      usedFraction,
      remainingFraction,
      overLimit,
      unlimited,
      alertLevel,
      baselineApplied: Boolean(modelBaseline),
      limitMissing: !limitEntry,
      budgetExceededCount: entry.budgetExceededCount,
      note: resolved?.active?.note || null
    });
  }

  return {
    available: true,
    source: OPENCODE_GO_SOURCE,
    docsUrl: OPENCODE_GO_DOCS,
    plan: selectedPlan,
    checkedAt: checkedAt || null,
    hasLimits: limitByKey.size > 0,
    ledgerPresent: ledger.present,
    cycle,
    models,
    totals
  };
}
