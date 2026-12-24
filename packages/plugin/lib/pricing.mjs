import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWriteJson } from './atomic-fs.mjs';
import { createProxyFetcher } from './proxy.mjs';
const SOURCE = 'https://aistudio.google.com/docs/pricing';
const OPENCODE_GO_SOURCE = 'https://opencode.ai/inference/go/openai/v1/models';
const OPENCODE_GO_DOCS = 'https://opencode.ai/docs/go/';
const verifiedAt = '2026-11-19';
export const OPENCODE_GO_PLANS = Object.freeze(['go', 'go-plus', 'go-teams']);
export { OPENCODE_GO_SOURCE, OPENCODE_GO_DOCS };
export const PRICE_UNIT = 'USD/1M tokens';
export const PRICE_CURRENCY = 'USD';
export const KNOWN_PRICING_MODELS = Object.freeze(['gemini-helium']);
export const DEFAULT_GATEWAY_HOST = '127.0.0.1';
export const DEFAULT_GATEWAY_API_PORT = 51001;
const GATEWAY_TIMEOUT_MS = 3000;
const isPlainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isNonNegativeNumber = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
// Official Standard API prices, USD per million tokens. Output includes thinking.
const baseline = [
  { model: 'gemini-4-carbon', input:2, cache:.1, output:10, until:'2026-12-01', next:{input:4,cache:.2,output:20} },
  { model: 'gemini-4-argon', input:2, cache:.1, output:10, until:'2026-12-01', next:{input:4,cache:.2,output:20} },
  { model: 'gemini-4-neon', input:3, cache:.15, output:15 },
  { model: 'gemini-4-hydrogen', input:1.5, cache:.075, output:7.5 }
].map(r=>({...r,source:SOURCE,sourceType:'official',unit:PRICE_UNIT,currency:PRICE_CURRENCY,verifiedAt}));
const PARTNER_SOURCE='https://cloud.google.com/model-garden/partner-models/pricing';
const partnerBaseline=[{model:'claude-opus-5-5',input:4,output:20,cache:.2,cacheWrite:5,cacheWriteTtl:'5m'},{model:'claude-sonnet-5-5',input:2,output:10,cache:.1,cacheWrite:2.5,cacheWriteTtl:'5m'}].map(r=>({...r,source:PARTNER_SOURCE,sourceType:'official',unit:PRICE_UNIT,currency:PRICE_CURRENCY,verifiedAt}));
export function modelKey(label) { return String(label||'').toLowerCase().replace(/\([^)]*\)/g,'').trim().replace(/\s+/g,'-').replace(/(claude-(?:opus|sonnet|haiku)-\d+)\.(\d+)/,'$1-$2'); }
export function stripCustomPrefix(label) {
  const key = modelKey(label);
  if (!key.startsWith('custom-')) return null;
  const stripped = key.slice('custom-'.length).trim();
  return stripped || null;
}
function pricingKey(request) {
  const raw = String(request?.model || '').trim();
  if (/orchestrator/i.test(raw)) {
    if (request?.role === 'execution' && /^orchestrator\b/i.test(raw)) return 'gemini-4-hydrogen';
    const claude = raw.match(/claude[\s-]*(opus|sonnet|haiku)[\s-]*(\d+)[.-](\d+)/i);
    if (claude) return `claude-${claude[1].toLowerCase()}-${claude[2]}-${claude[3]}`;
    const gFlash = raw.match(/gemini[\s-]*(\d+(?:\.\d+)?)[\s-]*flash/i);
    if (gFlash) return `gemini-${gFlash[1]}-flash`;
    if (/hydrogen/i.test(raw)) return 'gemini-4-hydrogen';
    if (/neon/i.test(raw)) return 'gemini-4-neon';
    if (/argon/i.test(raw)) return 'gemini-4-argon';
    if (/carbon/i.test(raw)) return 'gemini-4-carbon';
    if (request?.role === 'execution') return 'gemini-4-hydrogen';
    return 'gemini-4-carbon';
  }
  return modelKey(raw);
}
export function resolveRate(rate, { pricingMode = 'promo', date } = {}) {
  if (!rate) return null;
  const day = date || new Date().toISOString().slice(0, 10);
  const hasScheduled = Boolean(rate.until && rate.next);
  const standard = hasScheduled ? rate.next : rate;
  const promoActive = Boolean(hasScheduled && day < rate.until);
  const active = pricingMode === 'standard' ? standard : (hasScheduled && day >= rate.until ? rate.next : rate);
  return { active, standard, promo: hasScheduled ? rate : null, hasScheduled, promoActive, until: rate.until || null };
}
const SOURCE_PRIORITY = Object.freeze({ user: 0, gateway: 1, official: 2, 'opencode-go': 3 });
const sourceRank = rate => Object.hasOwn(SOURCE_PRIORITY, rate?.sourceType) ? SOURCE_PRIORITY[rate.sourceType] : 2;
export const comparableKey = label => {
  let s = modelKey(label);
  while (/\d\.\d/.test(s)) s = s.replace(/(\d)\.(\d)/g, '$1-$2');
  return s;
};
function findBestRateMatch(targetKey, rates) {
  if (!targetKey || !Array.isArray(rates) || !rates.length) return null;
  const cmpTarget = comparableKey(targetKey);
  let exact = null;
  let bestPrefix = null;
  for (const candidate of rates) {
    if (!candidate?.model) continue;
    const cmpCandidate = comparableKey(candidate.model);
    if (targetKey === candidate.model || (cmpTarget && cmpTarget === cmpCandidate)) {
      if (!exact || sourceRank(candidate) < sourceRank(exact)) exact = candidate;
      continue;
    }
    if (targetKey.startsWith(`${candidate.model}-`) || (cmpCandidate && cmpTarget.startsWith(`${cmpCandidate}-`))) {
      if (
        !bestPrefix ||
        cmpCandidate.length > bestPrefix.cmpLen ||
        (cmpCandidate.length === bestPrefix.cmpLen && sourceRank(candidate) < sourceRank(bestPrefix.rate))
      ) {
        bestPrefix = { rate: candidate, cmpLen: cmpCandidate.length };
      }
    }
  }
  if (exact) return { rate: exact, matchKind: 'exact' };
  return bestPrefix ? { rate: bestPrefix.rate, matchKind: 'prefix' } : null;
}
const GEMINI_4_ALIAS_RE = /^gemini-(carbon|argon|neon|hydrogen)(?=-|$)/;
export function resolveModelRate(modelId, rates, options = {}) {
  if (!modelId || !Array.isArray(rates) || !rates.length) return null;
  const key = modelKey(modelId);
  if (!key) return null;
  let found = findBestRateMatch(key, rates);
  let strippedUsed = false;
  if (!found || found.matchKind !== 'exact') {
    const stripped = stripCustomPrefix(key);
    if (stripped) {
      const strippedFound = findBestRateMatch(stripped, rates);
      if (strippedFound && (!found || strippedFound.matchKind === 'exact')) {
        found = strippedFound;
        strippedUsed = true;
      }
    }
  }
  if (!found && GEMINI_4_ALIAS_RE.test(key)) {
    const aliasedKey = key.replace(GEMINI_4_ALIAS_RE, 'gemini-4-$1');
    found = findBestRateMatch(aliasedKey, rates);
  }
  if (!found) return null;
  const resolved = resolveRate(found.rate, {
    pricingMode: options?.pricingMode === 'standard' ? 'standard' : 'promo',
    date: options?.date
  });
  const active = resolved?.active || null;
  if (!active) return null;
  const sourceType = found.rate.sourceType || 'official';
  const matchType = sourceType === 'user'
    ? (strippedUsed ? 'override-prefix-stripped' : 'override')
    : (strippedUsed ? 'prefix-stripped' : found.matchKind);
  return {
    rate: found.rate,
    active,
    resolved,
    matchType,
    matchedModel: found.rate.model,
    source: found.rate.source || null,
    sourceType,
    unit: found.rate.unit || PRICE_UNIT,
    currency: found.rate.currency || PRICE_CURRENCY
  };
}
function resolveActiveRate(request, rates, options = {}) {
  if (!request || !Array.isArray(rates) || !rates.length) return null;
  const key = pricingKey(request);
  const date = request.timestampMs ? new Date(request.timestampMs).toISOString().slice(0, 10) : options?.date;
  const pricingMode = options?.pricingMode === 'standard' ? 'standard' : 'promo';
  return resolveModelRate(key, rates, { pricingMode, date })?.active || null;
}
export function estimateCost(request, rates, options = {}) {
  const active = resolveActiveRate(request, rates, options);
  if (!active || !isNonNegativeNumber(active.input) || !isNonNegativeNumber(active.output)) return null;
  const finiteTokens = value => Number.isFinite(value) ? value : 0;
  const cacheRate = isNonNegativeNumber(active.cache) ? active.cache : 0;
  const cost = (
    finiteTokens(request.inputTokens) * active.input +
    finiteTokens(request.cacheReadTokens) * cacheRate +
    finiteTokens(request.outputTokens) * active.output
  ) / 1e6;
  return Number.isFinite(cost) ? cost : null;
}
export function estimateCacheSavingsUsd(requests = [], rates = [], options = {}) {
  const list = Array.isArray(requests) ? requests : [];
  let savings = 0;
  for (const request of list) {
    const cacheRead = Number(request?.cacheReadTokens);
    if (!(Number.isFinite(cacheRead) && cacheRead > 0)) continue;
    const active = resolveActiveRate(request, rates, options);
    if (!active || !Number.isFinite(active.input) || !Number.isFinite(active.cache)) continue;
    const delta = Math.max(0, active.input - active.cache);
    if (delta > 0) savings += cacheRead * delta / 1e6;
  }
  return Number.isFinite(savings) && savings > 0 ? savings : 0;
}
export function parseOfficialPricing(markdown, date=new Date().toISOString().slice(0,10)) {
  const rates=[];
  const stripHtml=html=>String(html||'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
  const extractPrices=text=>text?.match(/\$([\d.]+)/g)?.map(s=>Number(s.slice(1))).filter(Number.isFinite)||[];
  for (const section of markdown.split(/^## /m).slice(1)) {
    const id=section.match(/id="(gemini-[^"]+)"/i)?.[1]||section.match(/^[^\n]*\{#(gemini-[^}\s]+)\}/i)?.[1];
    if (!id || /image|live|tts|embedding|robotics/.test(id)) continue;
    let input=[],output=[],cache=[],futureText='';
    const standardTab=section.split(/tab title="Standard"/)[1]?.split(/\{% \/tab %\}/)[0];
    if (standardTab) {
      const price=label=>{const chunk=standardTab.split(new RegExp(`\\* ${label}[^\\n]*\\n`,'i'))[1]?.split(/\n\s*---/)[0];return extractPrices(chunk);};
      input=price('Input price'); output=price('Output price'); cache=price('Context caching price');
      futureText=standardTab;
    } else {
      const standardTable=section.match(/(?:^|\n)Standard\s*\n+([\s\S]*?<\/table>)/i)?.[1];
      if (!standardTable) continue;
      const rows=[...standardTable.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
      const cellFor=labelRe=>{
        for (const row of rows) {
          const cells=[...row[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(m=>stripHtml(m[1]));
          if (cells.length>=2 && labelRe.test(cells[0])) return cells.length>=3?cells[2]:cells[cells.length-1];
        }
        return '';
      };
      const inCell=cellFor(/^Input price\b/i);
      const outCell=cellFor(/^Output price\b/i);
      const cacheCell=cellFor(/^Context caching price\b/i);
      input=extractPrices(inCell); output=extractPrices(outCell); cache=extractPrices(cacheCell);
      futureText=`${inCell} ${outCell} ${cacheCell}`;
    }
    if (!input.length||!output.length||!cache.length) continue;
    const r={model:id,input:input[0],output:output[0],cache:cache[0],source:SOURCE,sourceType:'official',unit:PRICE_UNIT,currency:PRICE_CURRENCY,verifiedAt:date};
    const future=futureText.match(/starting ([A-Z][a-z]+ \d{1,2}, \d{4})/i);
    if (future && input[1] != null && output[1] != null && cache[1] != null) {
      const parsedUntil = new Date(`${future[1]} 00:00:00 UTC`);
      if (Number.isFinite(parsedUntil.getTime())) {
        r.until = parsedUntil.toISOString().slice(0, 10);
        r.next = { input: input[1], output: output[1], cache: cache[1] };
      }
    }
    // Multi-tier and modality prices need a richer usage breakdown. Leave them unpriced.
    if(!r.until&&[input,output,cache].some(values=>values.length>1))continue;
    rates.push(r);
  }
  return rates;
}
export function parsePartnerPricing(html, date=new Date().toISOString().slice(0,10)) {
  if (typeof html !== 'string' || !html) return [];
  const matches=[];
  const re=/>\s*(?:Claude\s+)?(Opus|Sonnet|Haiku)\s+(\d+(?:\.\d+)?)\s*</gi;
  let m;
  while((m=re.exec(html))!==null){
    matches.push({family:m[1].toLowerCase(),version:m[2].replace(/\./g,'-'),index:m.index});
  }
  const seen=new Set(),rates=[];
  for(let i=0;i<matches.length;i++){
    const cur=matches[i],id=`claude-${cur.family}-${cur.version}`;
    if(seen.has(id))continue;
    const end=Math.min(i+1<matches.length?matches[i+1].index:html.length,cur.index+6500);
    const text=html.slice(cur.index,end).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
    const input=Number(text.match(/\bInput\s*\$([\d.]+)/i)?.[1]);
    const output=Number(text.match(/\bOutput\s*\$([\d.]+)/i)?.[1]);
    const cache=Number(text.match(/\bCache\s+(?:Hit|Read)\s*\$([\d.]+)/i)?.[1]);
    const cacheWrite=Number(text.match(/\b5m\s+Cache\s+Write\s*\$([\d.]+)/i)?.[1]);
    if([input,output,cache].every(Number.isFinite)){
      seen.add(id);
      rates.push({model:id,input,output,cache,...(Number.isFinite(cacheWrite)?{cacheWrite,cacheWriteTtl:'5m'}:{}),source:PARTNER_SOURCE,verifiedAt:date});
    }
  }
  return rates;
}
function parseEnvFile(text) {
  const parsed = {};
  if (typeof text !== 'string' || !text) return parsed;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(eq + 1).trim();
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
      try { value = JSON.parse(value); } catch { value = value.slice(1, -1); }
    } else if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
      value = value.slice(1, -1);
    }
    parsed[key] = value;
  }
  return parsed;
}
function normalizeGatewayOrigin(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}
export function resolveGatewayConfig({ home, env = process.env, gatewayDataDir = '', gatewayUrl = '', gatewayAuth = null } = {}) {
  const appData = typeof env?.ANTIGRAVITY_APP_DATA_DIR === 'string' && env.ANTIGRAVITY_APP_DATA_DIR.trim()
    ? env.ANTIGRAVITY_APP_DATA_DIR.trim()
    : (home ? join(home, '.gemini', 'antigravity') : '');
  const gwDir = gatewayDataDir
    || (typeof env?.AG_GATEWAY_DATA_DIR === 'string' && env.AG_GATEWAY_DATA_DIR.trim())
    || (appData ? join(appData, 'gateway') : '');
  let fileEnv = {};
  if (gwDir) {
    try { fileEnv = parseEnvFile(readFileSync(join(gwDir, '.env'), 'utf8')); } catch {}
  }
  const effective = { ...fileEnv, ...(env || {}) };
  let origin = gatewayUrl ? normalizeGatewayOrigin(gatewayUrl) : null;
  if (!origin) {
    const rawHost = String(effective.AG_GATEWAY_HOST || DEFAULT_GATEWAY_HOST).trim();
    const connectHost = rawHost === '0.0.0.0' ? '127.0.0.1' : rawHost === '::' ? '[::1]' : (rawHost.includes(':') && !rawHost.startsWith('[') ? `[${rawHost}]` : rawHost);
    const parsedPort = Number.parseInt(String(effective.API_PORT || DEFAULT_GATEWAY_API_PORT), 10);
    const port = Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : DEFAULT_GATEWAY_API_PORT;
    origin = normalizeGatewayOrigin(`http://${connectHost}:${port}`);
  }
  const user = gatewayAuth && typeof gatewayAuth === 'object'
    ? String(gatewayAuth.user ?? gatewayAuth.username ?? '').trim()
    : String(effective.DASHBOARD_USER || '').trim();
  const password = gatewayAuth && typeof gatewayAuth === 'object'
    ? String(gatewayAuth.password ?? '')
    : String(effective.DASHBOARD_PASSWORD || '');
  const headers = { Accept: 'application/json' };
  if (password) {
    headers.Authorization = `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`;
  }
  return { origin, headers, dataDir: gwDir || null };
}
function lookupProviderModelEntry(providerTable, rawTarget) {
  if (!isPlainObject(providerTable) || typeof rawTarget !== 'string' || !rawTarget.trim()) return null;
  const target = rawTarget.trim();
  const toValidPrice = (key, val) => {
    if (!isPlainObject(val) || !isNonNegativeNumber(val.input) || !isNonNegativeNumber(val.output)) return null;
    return {
      gatewayModel: key,
      input: val.input,
      output: val.output,
      cache: isNonNegativeNumber(val.cache) ? val.cache : null,
      ...(isNonNegativeNumber(val.cacheWrite) ? { cacheWrite: val.cacheWrite, cacheWriteTtl: typeof val.cacheWriteTtl === 'string' && val.cacheWriteTtl ? val.cacheWriteTtl : '5m' } : {})
    };
  };
  const exact = toValidPrice(target, providerTable[target]);
  if (exact) return exact;
  const normTarget = modelKey(target);
  let bestPrefix = null;
  for (const [key, val] of Object.entries(providerTable)) {
    if (!key || key === 'default' || key.startsWith('$') || key.startsWith('_')) continue;
    const price = toValidPrice(key, val);
    if (!price) continue;
    const normKey = modelKey(key);
    if (normKey === normTarget) return price;
    if (normKey && normTarget.startsWith(`${normKey}-`) && (!bestPrefix || normKey.length > bestPrefix.len)) {
      bestPrefix = { len: normKey.length, price };
    }
  }
  return bestPrefix ? bestPrefix.price : null;
}
export function parseGatewayPricing(pricingPayload, modelsPayload = null, { source = '', date = new Date().toISOString().slice(0, 10) } = {}) {
  if (!isPlainObject(pricingPayload)) return [];
  const ratesByModel = new Map();
  const priority = isPlainObject(modelsPayload) && Array.isArray(modelsPayload._global_provider_priority)
    ? modelsPayload._global_provider_priority.map(p => String(p || '').trim()).filter(Boolean)
    : [];
  const providerNames = Object.keys(pricingPayload).filter(k => k && !k.startsWith('$') && !k.startsWith('_') && isPlainObject(pricingPayload[k]));
  const orderedProviders = [
    ...priority.filter(p => providerNames.includes(p)),
    ...providerNames.filter(p => !priority.includes(p))
  ];
  const putRate = (model, info) => {
    const id = modelKey(model);
    if (!id || id === 'default' || ratesByModel.has(id)) return;
    ratesByModel.set(id, {
      model: id,
      input: info.input,
      output: info.output,
      cache: info.cache ?? null,
      ...(info.cacheWrite != null ? { cacheWrite: info.cacheWrite, cacheWriteTtl: info.cacheWriteTtl || '5m' } : {}),
      source: source || null,
      sourceType: 'gateway',
      provider: info.provider || null,
      gatewayModel: info.gatewayModel || id,
      ...(info.matchKind ? { matchKind: info.matchKind } : {}),
      unit: PRICE_UNIT,
      currency: PRICE_CURRENCY,
      verifiedAt: date
    });
  };
  for (const provider of orderedProviders) {
    const table = pricingPayload[provider];
    for (const [rawModel, val] of Object.entries(table)) {
      if (!rawModel || rawModel === 'default' || rawModel.startsWith('$') || rawModel.startsWith('_')) continue;
      if (!isPlainObject(val) || !isNonNegativeNumber(val.input) || !isNonNegativeNumber(val.output)) continue;
      putRate(rawModel, {
        input: val.input,
        output: val.output,
        cache: isNonNegativeNumber(val.cache) ? val.cache : null,
        ...(isNonNegativeNumber(val.cacheWrite) ? { cacheWrite: val.cacheWrite, cacheWriteTtl: typeof val.cacheWriteTtl === 'string' && val.cacheWriteTtl ? val.cacheWriteTtl : '5m' } : {}),
        provider,
        gatewayModel: rawModel
      });
    }
  }
  if (isPlainObject(modelsPayload)) {
    if (isPlainObject(modelsPayload._provider_models)) {
      for (const [alias, provMap] of Object.entries(modelsPayload._provider_models)) {
        if (!alias || alias === 'default' || alias.startsWith('_') || !isPlainObject(provMap)) continue;
        const aliasProviders = [
          ...priority.filter(p => Object.hasOwn(provMap, p)),
          ...Object.keys(provMap).filter(p => !priority.includes(p))
        ];
        for (const provider of aliasProviders) {
          const mapped = provMap[provider];
          const primaryTarget = Array.isArray(mapped) ? mapped[0] : mapped;
          if (typeof primaryTarget !== 'string' || !primaryTarget.trim()) continue;
          const found = lookupProviderModelEntry(pricingPayload[provider], primaryTarget);
          if (found) {
            putRate(alias, { ...found, provider, matchKind: 'alias' });
            break;
          }
        }
      }
    }
    for (const [alias, target] of Object.entries(modelsPayload)) {
      if (!alias || alias === 'default' || alias.startsWith('_') || typeof target !== 'string' || !target.trim()) continue;
      for (const provider of orderedProviders) {
        const found = lookupProviderModelEntry(pricingPayload[provider], target);
        if (found) {
          putRate(alias, { ...found, provider, matchKind: 'alias' });
          break;
        }
      }
    }
  }
  return [...ratesByModel.values()];
}
function sanitizeGatewayError(err) {
  const msg = typeof err?.message === 'string' && err.message.trim() ? err.message.trim() : 'Gateway request failed';
  return msg.replace(/Basic\s+[A-Za-z0-9+/=]+/gi, 'Basic [REDACTED]').slice(0, 180);
}
function cachedJsonFile(path, normalize) {
  let cached;
  return {
    read(missing = null) {
      let stamp;
      try {
        const stat = statSync(path);
        stamp = `${stat.mtimeMs}:${stat.size}`;
      } catch {
        cached = undefined;
        return missing;
      }
      if (cached?.stamp === stamp) return cached.value;
      let raw;
      try { raw = readFileSync(path, 'utf8'); }
      catch { return null; }
      let value = null;
      try { value = normalize(JSON.parse(raw)); } catch {}
      cached = { stamp, value };
      return value;
    },
    invalidate() { cached = undefined; }
  };
}

const FORBIDDEN_MODEL_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const parseNonNegativePrice = value => {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const num = Number(value.trim());
    return Number.isFinite(num) && num >= 0 ? num : null;
  }
  return null;
};
export function validatePriceOverride(rawModel, rawInput, rawOutput) {
  const model = modelKey(rawModel);
  if (!model || model.length > 160 || CONTROL_CHARS_RE.test(model) || FORBIDDEN_MODEL_KEYS.has(model)) {
    return { ok: false, error: 'Invalid model ID' };
  }
  const input = parseNonNegativePrice(rawInput);
  if (input == null) {
    return { ok: false, error: 'Input price must be a non-negative number' };
  }
  const output = parseNonNegativePrice(rawOutput);
  if (output == null) {
    return { ok: false, error: 'Output price must be a non-negative number' };
  }
  return { ok: true, model, input, output };
}
function normalizeOverridesMap(raw) {
  const source = isPlainObject(raw?.overrides) ? raw.overrides : (isPlainObject(raw) ? raw : {});
  const out = {};
  for (const [k, v] of Object.entries(source)) {
    if (!isPlainObject(v)) continue;
    const checked = validatePriceOverride(k, v.input, v.output);
    if (!checked.ok) continue;
    out[checked.model] = {
      input: checked.input,
      output: checked.output,
      ...(typeof v.updatedAt === 'string' && v.updatedAt ? { updatedAt: v.updatedAt } : {})
    };
  }
  return out;
}
function overridesToRates(overrides) {
  return Object.entries(overrides || {}).map(([model, entry]) => ({
    model,
    input: entry.input,
    output: entry.output,
    cache: null,
    source: null,
    sourceType: 'user',
    unit: PRICE_UNIT,
    currency: PRICE_CURRENCY,
    ...(entry.updatedAt ? { updatedAt: entry.updatedAt } : {})
  }));
}
export function parseOpenCodeGoPricing(payload, { source = OPENCODE_GO_DOCS, date = new Date().toISOString().slice(0, 10) } = {}) {
  const list = Array.isArray(payload?.data) ? payload.data : null;
  if (!list) return [];
  const seen = new Set();
  const rates = [];
  for (const item of list) {
    if (!isPlainObject(item) || typeof item.id !== 'string' || !item.id.trim()) continue;
    if (item.type && item.type !== 'chat') continue;
    const textCost = item.cost?.text;
    const input = textCost?.input?.price;
    const output = textCost?.output?.price;
    if (!isNonNegativeNumber(input) || !isNonNegativeNumber(output)) continue;
    const id = comparableKey(item.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const cache = isNonNegativeNumber(textCost?.input?.cache?.read) ? textCost.input.cache.read : null;
    const rawWrite = textCost?.input?.cache?.write;
    let cacheWrite = null;
    let cacheWriteTtl = null;
    if (isNonNegativeNumber(rawWrite)) {
      cacheWrite = rawWrite;
      cacheWriteTtl = '5m';
    } else if (isPlainObject(rawWrite)) {
      const preferred = ['5m', '30m', '1h', '12h'].find(k => isNonNegativeNumber(rawWrite[k]));
      const ttl = preferred || Object.keys(rawWrite).find(k => isNonNegativeNumber(rawWrite[k]));
      if (ttl) {
        cacheWrite = rawWrite[ttl];
        cacheWriteTtl = ttl;
      }
    }
    const notes = [];
    if (Array.isArray(item.cost?.multipliers) && item.cost.multipliers.length > 0) {
      const factor = item.cost.multipliers.find(m => typeof m?.factor === 'number' && m.factor > 1)?.factor;
      notes.push(factor ? `Base off-peak rate (peak x${factor})` : 'Has time-based multiplier');
    }
    if ((Array.isArray(textCost?.input?.overrides) && textCost.input.overrides.length > 0) ||
        (Array.isArray(textCost?.output?.overrides) && textCost.output.overrides.length > 0)) {
      notes.push('Base tier rate (long-context tier higher)');
    }
    rates.push({
      model: id,
      input,
      output,
      cache,
      ...(cacheWrite != null ? { cacheWrite, cacheWriteTtl } : {}),
      source,
      sourceType: 'opencode-go',
      canonicalModel: item.id.trim(),
      ...(notes.length ? { note: notes.join('; ') } : {}),
      unit: PRICE_UNIT,
      currency: PRICE_CURRENCY,
      verifiedAt: date
    });
  }
  return rates;
}
export function parseOpenCodeGoLimits(payload, { source = OPENCODE_GO_DOCS, date = new Date().toISOString().slice(0, 10) } = {}) {
  const list = Array.isArray(payload?.data) ? payload.data : null;
  if (!list) return [];
  const seen = new Set();
  const limits = [];
  for (const item of list) {
    if (!isPlainObject(item) || typeof item.id !== 'string' || !item.id.trim()) continue;
    if (item.type && item.type !== 'chat') continue;
    const id = comparableKey(item.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const rawUsage = isPlainObject(item.go?.monthly_usage) ? item.go.monthly_usage : null;
    const monthlyUsage = {
      go: isNonNegativeNumber(rawUsage?.go) ? rawUsage.go : null,
      'go-plus': isNonNegativeNumber(rawUsage?.['go-plus']) ? rawUsage['go-plus'] : null,
      'go-teams': isNonNegativeNumber(rawUsage?.['go-teams']) ? rawUsage['go-teams'] : null
    };
    const unlimited = OPENCODE_GO_PLANS.every(plan => monthlyUsage[plan] === null);
    limits.push({
      model: id,
      canonicalModel: item.id.trim(),
      monthlyUsage,
      unlimited,
      source,
      verifiedAt: date
    });
  }
  return limits;
}
function mergePricingRates(overrideRates = [], gatewayRates = [], externalRates = [], defaults = [], opencodeRates = []) {
  const seen = new Set();
  const merged = [];
  for (const list of [overrideRates, gatewayRates, externalRates, defaults, opencodeRates]) {
    for (const rate of Array.isArray(list) ? list : []) {
      if (!rate?.model || seen.has(rate.model)) continue;
      seen.add(rate.model);
      merged.push(rate);
    }
  }
  return merged;
}

export function createPricingStore(directory, { home, env, fetcher, gatewayFetcher, opencodeFetcher, gatewayDataDir, gatewayUrl, gatewayAuth, gatewayTimeoutMs = GATEWAY_TIMEOUT_MS } = {}) {
  const path=join(directory,'pricing.json');
  const overridesPath=join(directory,'pricing-overrides.json');
  const defaults=[...baseline,...partnerBaseline];
  const emptyOverrides = Object.freeze({});
  const snapshot = {
    rates: defaults,
    gatewayRates: [],
    opencodeRates: [],
    opencodeLimits: [],
    knownModels: [...KNOWN_PRICING_MODELS],
    unit: PRICE_UNIT,
    currency: PRICE_CURRENCY,
    gateway: { status: 'idle', url: null, checkedAt: null, error: null },
    checkedAt: verifiedAt,
    source: SOURCE,
    status: 'snapshot'
  };
  const file = cachedJsonFile(path, data => {
    if (!Array.isArray(data?.rates)) return null;
    const cachedGw = Array.isArray(data.gatewayRates) ? data.gatewayRates : data.rates.filter(r => r?.sourceType === 'gateway');
    const cachedOc = Array.isArray(data.opencodeRates) ? data.opencodeRates : data.rates.filter(r => r?.sourceType === 'opencode-go');
    const cachedOcLimits = Array.isArray(data.opencodeLimits) ? data.opencodeLimits : [];
    return {
      ...data,
      rates: [...data.rates, ...defaults.filter(r => !data.rates.some(p => p.model === r.model))],
      gatewayRates: cachedGw,
      opencodeRates: cachedOc,
      opencodeLimits: cachedOcLimits,
      knownModels: Array.isArray(data.knownModels) && data.knownModels.length ? [...new Set([...KNOWN_PRICING_MODELS, ...data.knownModels])] : [...KNOWN_PRICING_MODELS],
      unit: PRICE_UNIT,
      currency: PRICE_CURRENCY,
      gateway: isPlainObject(data.gateway) ? data.gateway : { status: 'idle', url: null, checkedAt: null, error: null }
    };
  });
  const overridesFile = cachedJsonFile(overridesPath, data => normalizeOverridesMap(data));
  let memoBase = null;
  let memoOverrides = null;
  let memoValue = null;
  const getOverrides = () => overridesFile.read(emptyOverrides) ?? emptyOverrides;
  const get = () => {
    const base = file.read() ?? snapshot;
    const overrides = getOverrides();
    if (memoBase === base && memoOverrides === overrides && memoValue) return memoValue;
    const overrideRates = overridesToRates(overrides);
    const hasOverrides = overrideRates.length > 0;
    const value = {
      ...base,
      overrides,
      rates: hasOverrides ? mergePricingRates(overrideRates, base.rates, [], []) : base.rates
    };
    memoBase = base;
    memoOverrides = overrides;
    memoValue = value;
    return value;
  };
  const writeOverrides = nextMap => {
    atomicWriteJson(overridesPath, {
      version: 1,
      unit: PRICE_UNIT,
      currency: PRICE_CURRENCY,
      overrides: nextMap
    });
    overridesFile.invalidate();
    memoOverrides = null;
    memoValue = null;
    return get();
  };
  const setOverride = (rawModel, rawInput, rawOutput) => {
    const checked = validatePriceOverride(rawModel, rawInput, rawOutput);
    if (!checked.ok) throw new Error(checked.error);
    const next = { ...getOverrides() };
    next[checked.model] = {
      input: checked.input,
      output: checked.output,
      updatedAt: new Date().toISOString()
    };
    return writeOverrides(next);
  };
  const resetOverride = rawModel => {
    const key = modelKey(rawModel);
    if (!key || FORBIDDEN_MODEL_KEYS.has(key)) throw new Error('Invalid model ID');
    const current = getOverrides();
    if (!Object.hasOwn(current, key)) return get();
    const next = { ...current };
    delete next[key];
    return writeOverrides(next);
  };
  const fetchGateway = async () => {
    const cfg = resolveGatewayConfig({ home, env, gatewayDataDir, gatewayUrl, gatewayAuth });
    const gwSource = cfg.origin ? `${cfg.origin}/api/pricing` : null;
    if (!cfg.origin) {
      return { ok: false, gateway: { status: 'invalid', url: null, checkedAt: new Date().toISOString(), error: 'Invalid gateway URL' }, rates: [] };
    }
    const doGwFetch = gatewayFetcher || globalThis.fetch;
    if (typeof doGwFetch !== 'function') {
      return { ok: false, gateway: { status: 'unavailable', url: gwSource, checkedAt: new Date().toISOString(), error: 'Fetch unavailable' }, rates: [] };
    }
    const checkedAt = new Date().toISOString();
    try {
      const pricingRes = await doGwFetch(`${cfg.origin}/api/pricing`, {
        headers: cfg.headers,
        signal: AbortSignal.timeout(gatewayTimeoutMs)
      });
      if (!pricingRes?.ok) {
        const status = pricingRes?.status;
        const authErr = status === 401 || status === 403;
        return {
          ok: false,
          gateway: {
            status: authErr ? 'auth-required' : 'unavailable',
            url: gwSource,
            checkedAt,
            error: authErr ? `Gateway auth required (HTTP ${status})` : `Gateway HTTP ${status || 'error'}`
          },
          rates: []
        };
      }
      const pricingPayload = typeof pricingRes.text === 'function'
        ? JSON.parse(await pricingRes.text())
        : (typeof pricingRes.json === 'function' ? await pricingRes.json() : null);
      if (!isPlainObject(pricingPayload)) {
        return { ok: false, gateway: { status: 'invalid', url: gwSource, checkedAt, error: 'Invalid gateway pricing schema' }, rates: [] };
      }
      let modelsPayload = null;
      try {
        const modelsRes = await doGwFetch(`${cfg.origin}/api/models`, {
          headers: cfg.headers,
          signal: AbortSignal.timeout(gatewayTimeoutMs)
        });
        if (modelsRes?.ok) {
          const parsedModels = typeof modelsRes.text === 'function'
            ? JSON.parse(await modelsRes.text())
            : (typeof modelsRes.json === 'function' ? await modelsRes.json() : null);
          if (isPlainObject(parsedModels)) modelsPayload = parsedModels;
        }
      } catch {}
      const rates = parseGatewayPricing(pricingPayload, modelsPayload, { source: gwSource, date: checkedAt.slice(0, 10) });
      return { ok: true, gateway: { status: 'ok', url: gwSource, checkedAt, error: null }, rates };
    } catch (err) {
      return { ok: false, gateway: { status: 'unavailable', url: gwSource, checkedAt, error: sanitizeGatewayError(err) }, rates: [] };
    }
  };
  return {get,getOverrides,setOverride,resetOverride,async refresh(){
    const current = file.read() ?? snapshot;
    const doFetch=fetcher||createProxyFetcher({...(home!==undefined?{home}:{}),...(env!==undefined?{env}:{})});
    const doOpenCodeFetch = opencodeFetcher || (!fetcher ? doFetch : null);
    const [mainRes,partnerRes,gwRes,ocRes]=await Promise.allSettled([
      doFetch(SOURCE,{headers:{Accept:'text/markdown'},signal:AbortSignal.timeout(10000),timeoutMs:10000}),
      doFetch(PARTNER_SOURCE,{signal:AbortSignal.timeout(8000),timeoutMs:8000}),
      fetchGateway(),
      doOpenCodeFetch
        ? doOpenCodeFetch(OPENCODE_GO_SOURCE,{headers:{Accept:'application/json'},signal:AbortSignal.timeout(8000),timeoutMs:8000})
        : Promise.resolve(null)
    ]);
    const gwResult = gwRes.status === 'fulfilled'
      ? gwRes.value
      : { ok: false, gateway: { status: 'unavailable', url: null, checkedAt: new Date().toISOString(), error: sanitizeGatewayError(gwRes.reason) }, rates: [] };
    let officialRates = [];
    let externalOk = false;
    let externalError = null;
    if (mainRes.status === 'fulfilled' && mainRes.value?.ok) {
      const parsedOfficial = parseOfficialPricing(await mainRes.value.text());
      if (parsedOfficial.length) {
        officialRates = parsedOfficial.map(r => ({ ...r, sourceType: 'official', unit: PRICE_UNIT, currency: PRICE_CURRENCY }));
        externalOk = true;
      } else {
        externalError = Error('官方价格页面格式已变化');
      }
    } else {
      externalError = Error(`价格查询失败 (${mainRes.status==='fulfilled'?mainRes.value?.status:'network'})`);
    }
    let opencodeRates = [];
    let opencodeLimits = [];
    let opencodeOk = false;
    try {
      if (ocRes.status === 'fulfilled' && ocRes.value?.ok) {
        const ocJson = typeof ocRes.value.text === 'function'
          ? JSON.parse(await ocRes.value.text())
          : (typeof ocRes.value.json === 'function' ? await ocRes.value.json() : null);
        const parsedOc = parseOpenCodeGoPricing(ocJson, { source: OPENCODE_GO_DOCS });
        const parsedLimits = parseOpenCodeGoLimits(ocJson, { source: OPENCODE_GO_DOCS });
        if (parsedOc.length) {
          opencodeRates = parsedOc;
          opencodeOk = true;
        }
        if (parsedLimits.length) {
          opencodeLimits = parsedLimits;
        }
      }
    } catch {}
    if (!externalOk && !gwResult.ok && !opencodeOk && !opencodeLimits.length) throw externalError;
    let partnerRates=[];
    try{
      if(partnerRes.status==='fulfilled'&&partnerRes.value?.ok){
        partnerRates=parsePartnerPricing(await partnerRes.value.text()).map(r => ({ ...r, sourceType: 'official', unit: PRICE_UNIT, currency: PRICE_CURRENCY }));
      }
    }catch{}
    const prevNonGateway = current.rates.filter(r => r?.sourceType !== 'gateway' && r?.sourceType !== 'user' && r?.sourceType !== 'opencode-go');
    const prevClaude = prevNonGateway.filter(r => r.model.startsWith('claude-'));
    const externalMerged = externalOk
      ? [...officialRates, ...(partnerRates.length ? partnerRates : prevClaude)]
      : prevNonGateway;
    const nextGatewayRates = gwResult.ok ? gwResult.rates : (Array.isArray(current.gatewayRates) ? current.gatewayRates : []);
    const nextOpencodeRates = opencodeOk ? opencodeRates : (Array.isArray(current.opencodeRates) ? current.opencodeRates : []);
    const nextOpencodeLimits = opencodeLimits.length ? opencodeLimits : (Array.isArray(current.opencodeLimits) ? current.opencodeLimits : []);
    const mergedRates = mergePricingRates([], nextGatewayRates, externalMerged, defaults, nextOpencodeRates);
    const data={
      rates: mergedRates,
      gatewayRates: nextGatewayRates,
      opencodeRates: nextOpencodeRates,
      opencodeLimits: nextOpencodeLimits,
      knownModels: [...KNOWN_PRICING_MODELS],
      unit: PRICE_UNIT,
      currency: PRICE_CURRENCY,
      gateway: gwResult.gateway,
      checkedAt:new Date().toISOString(),
      source: externalOk ? SOURCE : (gwResult.ok ? gwResult.gateway.url : OPENCODE_GO_DOCS),
      status: externalOk ? 'live' : (gwResult.ok ? 'gateway' : 'opencode-go')
    };
    atomicWriteJson(path,data);
    file.invalidate();
    memoBase = null;
    memoValue = null;
    return get();
  }};
}
export const DEFAULT_CNY_RATE = 6.7;
export const CURRENCY_META = Object.freeze({
  USD: Object.freeze({ code: 'USD', symbol: '$', decimals: 2, fallback: 1, min: 1, max: 1, label: 'USD ($)' }),
  CNY: Object.freeze({ code: 'CNY', symbol: '¥', decimals: 2, fallback: DEFAULT_CNY_RATE, min: 3, max: 15, label: 'CNY (¥)' }),
  HKD: Object.freeze({ code: 'HKD', symbol: 'HK$', decimals: 2, fallback: 7.8, min: 4, max: 16, label: 'HKD (HK$)' }),
  TWD: Object.freeze({ code: 'TWD', symbol: 'NT$', decimals: 2, fallback: 32.5, min: 15, max: 65, label: 'TWD (NT$)' }),
  EUR: Object.freeze({ code: 'EUR', symbol: '€', decimals: 2, fallback: 0.92, min: 0.4, max: 2.5, label: 'EUR (€)' }),
  GBP: Object.freeze({ code: 'GBP', symbol: '£', decimals: 2, fallback: 0.79, min: 0.35, max: 2.0, label: 'GBP (£)' }),
  JPY: Object.freeze({ code: 'JPY', symbol: '¥', decimals: 0, fallback: 150, min: 50, max: 400, label: 'JPY (¥)' }),
  KRW: Object.freeze({ code: 'KRW', symbol: '₩', decimals: 0, fallback: 1380, min: 600, max: 3500, label: 'KRW (₩)' }),
  THB: Object.freeze({ code: 'THB', symbol: '฿', decimals: 2, fallback: 34.5, min: 15, max: 70, label: 'THB (฿)' }),
  SGD: Object.freeze({ code: 'SGD', symbol: 'S$', decimals: 2, fallback: 1.34, min: 0.6, max: 3.0, label: 'SGD (S$)' }),
  CAD: Object.freeze({ code: 'CAD', symbol: 'C$', decimals: 2, fallback: 1.38, min: 0.6, max: 3.0, label: 'CAD (C$)' }),
  AUD: Object.freeze({ code: 'AUD', symbol: 'A$', decimals: 2, fallback: 1.54, min: 0.7, max: 3.5, label: 'AUD (A$)' }),
  BRL: Object.freeze({ code: 'BRL', symbol: 'R$', decimals: 2, fallback: 5.8, min: 2, max: 15, label: 'BRL (R$)' }),
  TRY: Object.freeze({ code: 'TRY', symbol: '₺', decimals: 2, fallback: 34.5, min: 5, max: 200, label: 'TRY (₺)' }),
  VND: Object.freeze({ code: 'VND', symbol: '₫', decimals: 0, fallback: 25400, min: 10000, max: 60000, label: 'VND (₫)' }),
  RUB: Object.freeze({ code: 'RUB', symbol: '₽', decimals: 2, fallback: 96, min: 20, max: 400, label: 'RUB (₽)' })
});
export const CURRENCIES = Object.freeze(Object.keys(CURRENCY_META));
export const FX_CURRENCIES = Object.freeze(CURRENCIES.filter(code => code !== 'USD'));
export const DEFAULT_FX_RATES = Object.freeze(
  Object.fromEntries(FX_CURRENCIES.map(code => [code, CURRENCY_META[code].fallback]))
);
const FX_SOURCES = Object.freeze([
  'https://open.er-api.com/v6/latest/USD',
  'https://api.frankfurter.app/latest?from=USD&to=CNY,HKD,EUR,GBP,JPY,KRW,THB,SGD,CAD,AUD,BRL,TRY'
]);
const FX_TIMEOUT_MS = 5000;
const stripTrailingZero = s => s.replace(/\.0+$|(\.\d*[1-9])0+$/, '$1');
export function isValidFxRate(val, currency = 'CNY') {
  const meta = Object.hasOwn(CURRENCY_META, currency) ? CURRENCY_META[currency] : null;
  if (!meta) return false;
  return typeof val === 'number' && Number.isFinite(val) && val > 0 && val >= meta.min && val <= meta.max;
}
export function formatCurrency(usdValue, currency = 'USD', fxRates = null) {
  if (usdValue == null || !Number.isFinite(Number(usdValue))) return '-';
  const code = Object.hasOwn(CURRENCY_META, currency) ? currency : 'USD';
  const meta = CURRENCY_META[code];
  let rate = 1;
  if (code !== 'USD') {
    const candidate = typeof fxRates === 'number'
      ? (code === 'CNY' ? fxRates : null)
      : fxRates?.[code];
    rate = isValidFxRate(candidate, code) ? candidate : meta.fallback;
  }
  const amt = Number(usdValue) * rate;
  const abs = Math.abs(amt);
  const sign = amt < 0 ? '-' : '';
  const sym = meta.symbol;
  if (meta.decimals === 0) {
    if (abs === 0) return `${sym}0`;
    if (abs >= 1) return `${sign}${sym}${Math.round(abs).toLocaleString('en-US')}`;
    if (abs >= 0.01) return `${sign}${sym}${stripTrailingZero(abs.toFixed(2))}`;
    return `${sign}< ${sym}0.01`;
  }
  return `${sign}${sym}${abs.toFixed(abs !== 0 && abs < 0.01 ? 4 : 2)}`;
}
export function parseExchangeRate(json, currency = 'CNY') {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
  if (json.result != null && json.result !== 'success') return null;
  const val = json.rates?.[currency];
  return isValidFxRate(val, currency) ? val : null;
}
export function parseExchangeRates(json) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
  if (json.result != null && json.result !== 'success') return null;
  if (!json.rates || typeof json.rates !== 'object' || Array.isArray(json.rates)) return null;
  const parsed = {};
  let count = 0;
  for (const cur of FX_CURRENCIES) {
    const val = json.rates[cur];
    if (isValidFxRate(val, cur)) {
      parsed[cur] = val;
      count++;
    }
  }
  return count > 0 ? parsed : null;
}
export function createExchangeRateStore(directory, { home, env, fetcher, ttlMs = 24 * 60 * 60 * 1000 } = {}) {
  const path = join(directory, 'fx-rate.json');
  let inFlight = null;
  let memoryFallback = null;
  const normalizeCode = currency => (Object.hasOwn(CURRENCY_META, currency) && currency !== 'USD' ? currency : 'CNY');
  const extractValidRates = data => {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const rates = {};
    let count = 0;
    if (data.rates && typeof data.rates === 'object' && !Array.isArray(data.rates)) {
      for (const cur of FX_CURRENCIES) {
        if (isValidFxRate(data.rates[cur], cur)) {
          rates[cur] = data.rates[cur];
          count++;
        }
      }
    }
    if (rates.CNY == null) {
      if (isValidFxRate(data.rate, 'CNY')) {
        rates.CNY = data.rate;
        count++;
      } else if (isValidFxRate(data.usdToCny, 'CNY')) {
        rates.CNY = data.usdToCny;
        count++;
      }
    }
    if (rates.THB == null && isValidFxRate(data.usdToThb, 'THB')) {
      rates.THB = data.usdToThb;
      count++;
    }
    if (count === 0) return null;
    const updatedAt = typeof data.updatedAt === 'number' && Number.isFinite(data.updatedAt) && data.updatedAt > 0
      ? data.updatedAt
      : null;
    const source = typeof data.source === 'string' && data.source ? data.source : 'cache';
    return { rates, source, updatedAt };
  };
  const file = cachedJsonFile(path, extractValidRates);
  const readRecord = () => file.read(memoryFallback);
  const formatEntry = (rec, currency = 'CNY') => {
    if (currency === 'USD') return { rate: 1, source: 'base', updatedAt: null };
    const code = normalizeCode(currency);
    const val = rec?.rates?.[code];
    if (rec && isValidFxRate(val, code)) {
      return { rate: val, source: rec.source, updatedAt: rec.updatedAt };
    }
    return { rate: CURRENCY_META[code].fallback, source: 'fallback', updatedAt: null };
  };
  const get = (currency = 'CNY') => formatEntry(readRecord(), currency);
  const getRates = () => {
    const rec = readRecord();
    const out = {};
    for (const cur of FX_CURRENCIES) {
      out[cur] = rec && isValidFxRate(rec.rates[cur], cur) ? rec.rates[cur] : CURRENCY_META[cur].fallback;
    }
    return out;
  };
  const isFresh = entry => typeof entry?.updatedAt === 'number' && Number.isFinite(entry.updatedAt) && (Date.now() - entry.updatedAt) < ttlMs;
  const isStale = (currency = 'CNY') => currency === 'USD' ? false : !isFresh(get(currency));
  const save = record => {
    try {
      atomicWriteJson(path, record);
      file.invalidate();
      memoryFallback = null;
    } catch {
      memoryFallback = extractValidRates(record);
    }
  };
  const refresh = ({ force = false, currency = 'CNY' } = {}) => {
    if (currency === 'USD') return Promise.resolve({ rate: 1, source: 'base', updatedAt: null });
    const code = normalizeCode(currency);
    const cached = get(code);
    if (!force && isFresh(cached)) return Promise.resolve(cached);
    if (inFlight) return inFlight.then(() => get(code));
    const run = (async () => {
      try {
        const doFetch = fetcher || createProxyFetcher({ ...(home !== undefined ? { home } : {}), ...(env !== undefined ? { env } : {}) });
        for (const url of FX_SOURCES) {
          try {
            const res = await doFetch(url, {
              headers: { Accept: 'application/json' },
              signal: AbortSignal.timeout(FX_TIMEOUT_MS),
              timeoutMs: FX_TIMEOUT_MS
            });
            if (!res?.ok) continue;
            const json = typeof res.text === 'function'
              ? JSON.parse(await res.text())
              : (typeof res.json === 'function' ? await res.json() : null);
            const parsed = parseExchangeRates(json);
            if (!parsed) continue;
            const prev = readRecord();
            const updatedAt = Date.now();
            const mergedRates = {};
            for (const cur of FX_CURRENCIES) {
              mergedRates[cur] = parsed[cur] ?? prev?.rates?.[cur] ?? CURRENCY_META[cur].fallback;
            }
            const record = {
              rate: mergedRates.CNY,
              usdToCny: mergedRates.CNY,
              rates: mergedRates,
              source: url,
              updatedAt
            };
            save(record);
            return formatEntry(record, code);
          } catch {}
        }
      } catch {}
      return get(code);
    })().finally(() => {
      if (inFlight === run) inFlight = null;
    });
    inFlight = run;
    return run;
  };
  return { get, getRates, refresh, isStale };
}
