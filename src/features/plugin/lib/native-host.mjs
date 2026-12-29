import { walFileStamp } from './database.mjs';
import { KIT_VERSION } from './shared-version.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import * as fsp from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { atomicWriteFile } from './atomic-fs.mjs';
import { devToolsPortFile } from './paths.mjs';
import { getAppDataDir } from './session-parser.mjs';
import { createNativeDeclarationCache } from './native-cache.mjs';
import { checkForUpdates, createUpdateCheckStore, projectInfo } from './updates.mjs';
import { startUpdate, updateStatus } from './update-manager.mjs';
export { declaredNativeNames } from './native-cache.mjs';
import { AUTO_SWITCH_QUOTA_GROUPS, createSettingsStore, DEFAULT_SETTINGS, exportSettingsPayload, sanitizeImportedSettings } from './settings.mjs';
import { createUsageSyncCoordinator } from './usage-sync.mjs';
import { shortModelName } from './context.mjs';
import { isBufferedTailFlush, modelIdentity } from './dashboard.mjs';
import { createExchangeRateStore, createPricingStore, CURRENCY_META, DEFAULT_FX_RATES, estimateCacheSavingsUsd, estimateCost, FX_CURRENCIES, isValidFxRate } from './pricing.mjs';
import { buildOpenCodeGoQuotaSnapshot, createCycleBaselineSnapshot, resolveBillingCycle } from './opencode-go-quota.mjs';
import { deleteCustomModel, listCustomModelsWithUsage, testCustomModel, toggleCustomModel, upsertCustomModel } from './kit-models-store.mjs';
import { createQuotaTracker } from './quota.mjs';
import { createAccountsStore } from './accounts.mjs';
import { installationPaths, updateInstalledComponentSettings } from './lifecycle.mjs';
import { checkProxyPortOpen, inspectProxyRuntime, probeProxyConnectivity } from './proxy.mjs';
import { detectLocalProxies } from './proxy-detect.mjs';
import { estimateRequestsCost, summarizeSubagentSession } from './subagents.mjs';
import { copyLocalFile, createMacDirectLauncher, createWindowsDirectLauncher, discoverOpenWithApps, inspectMacDirectLauncher, inspectProxyAutoRelaunchState, inspectWindowsDirectLauncher, isRemoteSshEnvironment, manualLaunchCommand, openFileWithApp, openLocalFile, readLocalFileForAttach, removeMacDirectLauncher, removeWindowsDirectLauncher, resetProxyAutoRelaunchCircuit, resolveVerifiedLocalFilePath, revealMacDirectLauncher, revealWindowsDirectLauncher, scheduleRelaunchWithDebugPort, verifyRelaunchStarted } from './launcher.mjs';
import { createRemoteTelemetryBridge, parseSshWindowTitle, resolveRemotePosixPath } from './ssh-remote.mjs';
import { createSshAccountStore } from './ssh-account.mjs';
import { createSshHostAccountsManager } from './ssh-accounts-store.mjs';
import { sshHostScope } from './credential-vault.mjs';
import { createWslCdpBridge, isWslEnvironment } from './wsl.mjs';
import { searchTranscriptsAsync } from './transcript-search.mjs';
import { AI_PROTOCOLS, DEFAULT_BASE_URLS, listModels as listAiModels, testConnection as testAiConnection, validateAiEndpoint } from './ai-provider.mjs';
import { createAiProvidersStore } from './ai-providers-store.mjs';
import { createCodexQuotaReader } from './codex-bridge.mjs';
import { createExternalAgentService, normalizeConversationId, writeActiveConversationContext } from './external-agent.mjs';
import { createThinkingTranslator } from './translator.mjs';
import { createConversationTitleAutoRenamer } from './conversation-title-translator.mjs';
import { createIntentPredictor } from './intent-predictor.mjs';
import { sanitizeAutoAllowLogEntry } from './native-auto-allow.mjs';
import { createRehydrateGuard, extractRehydrateContext } from './rehydrate.mjs';
import { createStreamStallTracker, createWakeDetector } from './ls-watchdog.mjs';
export { sanitizeAutoAllowLogEntry };

const isAuxSessionRequest = r => r?.kind === 'compaction' || r?.role === 'compaction' || r?.kind === 'checkpoint' || r?.role === 'checkpoint';

function buildSessionModelBreakdown(requests = [], rates = [], pricingOptions = {}) {
  const nonAux = (Array.isArray(requests) ? requests : []).filter(r => r && !isAuxSessionRequest(r));
  const groups = new Map();
  for (const r of nonAux) {
    const rawModel = typeof r.model === 'string' ? r.model.trim() : '';
    if (!rawModel) continue;
    const identity = modelIdentity(rawModel).id || rawModel.toLowerCase();
    let entry = groups.get(identity);
    if (!entry) {
      entry = {
        id: identity,
        modelName: rawModel,
        shortName: shortModelName(rawModel),
        requests: [],
        requestCount: 0,
        totalTokens: 0,
        streamOut: 0,
        streamDur: 0,
        wholeOut: 0,
        wholeDur: 0,
        tpsSum: 0,
        tpsCount: 0
      };
      groups.set(identity, entry);
    }
    entry.modelName = rawModel;
    entry.requests.push(r);
    entry.requestCount += 1;
    const inTok = Number.isFinite(Number(r.inputTokens)) && Number(r.inputTokens) > 0 ? Number(r.inputTokens) : 0;
    const cacheTok = Number.isFinite(Number(r.cacheReadTokens)) && Number(r.cacheReadTokens) > 0 ? Number(r.cacheReadTokens) : 0;
    const outTok = Number.isFinite(Number(r.outputTokens)) && Number(r.outputTokens) > 0 ? Number(r.outputTokens) : 0;
    entry.totalTokens += inTok + cacheTok + outTok;
    if (outTok > 0) {
      const fullDuration = Number.isFinite(r.durationMs) && r.durationMs > 0
        ? r.durationMs
        : (Number.isFinite(r.ttftMs) && Number.isFinite(r.streamingMs) && (r.ttftMs + r.streamingMs) > 0 ? r.ttftMs + r.streamingMs : null);
      const streamMode = r.tpsMode === 'stream' || (r.tpsMode == null && r.streamingMs > 0 && r.tpsDurationMs === r.streamingMs);
      const bufferedTail = streamMode && isBufferedTailFlush(outTok, r.streamingMs, fullDuration);
      const isStream = streamMode && !bufferedTail;
      const duration = bufferedTail
        ? fullDuration
        : (r.tpsDurationMs > 0 ? r.tpsDurationMs : (isStream && r.streamingMs > 0 ? r.streamingMs : fullDuration));
      if (duration > 0) {
        if (isStream) {
          entry.streamOut += outTok;
          entry.streamDur += duration;
        } else {
          entry.wholeOut += outTok;
          entry.wholeDur += duration;
        }
      }
    }
    if (Number.isFinite(Number(r.tps)) && Number(r.tps) > 0) {
      entry.tpsSum += Number(r.tps);
      entry.tpsCount += 1;
    }
  }
  if (groups.size <= 1) return [];
  const shortCounts = new Map();
  for (const entry of groups.values()) {
    shortCounts.set(entry.shortName, (shortCounts.get(entry.shortName) || 0) + 1);
  }
  return [...groups.values()].map(entry => {
    const shortName = shortCounts.get(entry.shortName) > 1
      ? entry.modelName.replace(/\s*\((?:low|medium|high|xhigh|extra\s+high|max|minimal|thinking)\)\s*/gi, ' ').trim()
      : entry.shortName;
    const weightedDur = entry.streamDur > 0 ? entry.streamDur : entry.wholeDur;
    const weightedOut = entry.streamDur > 0 ? entry.streamOut : entry.wholeOut;
    const avgTps = weightedDur > 0
      ? Number((weightedOut * 1000 / weightedDur).toFixed(1))
      : (entry.tpsCount > 0 ? Number((entry.tpsSum / entry.tpsCount).toFixed(1)) : null);
    return {
      id: entry.id,
      modelName: entry.modelName,
      shortName,
      requestCount: entry.requestCount,
      totalTokens: entry.totalTokens,
      avgTps,
      costUsd: estimateRequestsCost(entry.requests, rates, pricingOptions)
    };
  }).sort((a, b) => b.totalTokens - a.totalTokens || b.requestCount - a.requestCount || a.shortName.localeCompare(b.shortName));
}

export function pricedSession(parsed, rates, settings, date) {
  const requests = parsed.requests || [];
  const pricingOptions = { pricingMode: settings?.pricingMode || 'standard', date };
  const cost = list => estimateRequestsCost(list, rates, pricingOptions);
  // Honor the parser's generation owner, including null for requests without a turn.
  // Older payloads and checkpoint requests still use their original step index.
  // Ordinary turns price generation requests only; pure compaction turns price checkpoints only.
  // The session total still prices the original request list exactly once.
  const indexed = requests.map(request => ({ request, index: Object.hasOwn(request, 'turnStepIndexStart') ? request.turnStepIndexStart : request.stepIndex }))
    .filter(({ index }) => Number.isInteger(index)).sort((a, b) => a.index - b.index);
  let next = 0;
  const turns = (parsed.turns || []).map(turn => {
    while (next < indexed.length && indexed[next].index < turn.stepIndexStart) next++;
    const isCompactionTurn = turn.isCompactionTurn === true && !turn.requestCount;
    const turnRequests = [];
    while (next < indexed.length && indexed[next].index <= turn.stepIndexEnd) {
      const { request } = indexed[next++];
      if (isAuxSessionRequest(request) === isCompactionTurn) turnRequests.push(request);
    }
    return { ...turn, costUsd: turnRequests.length ? cost(turnRequests) : null };
  });
  const cacheSavingsUsd = estimateCacheSavingsUsd(requests, rates, pricingOptions);
  const modelBreakdown = buildSessionModelBreakdown(requests, rates, pricingOptions);
  return { ...parsed, turns, costUsd: cost(requests), cacheSavingsUsd, modelBreakdown, settings };
}

const scriptPath = join(dirname(fileURLToPath(import.meta.url)), 'native-ui.js');
const defaultPluginDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HUB_TITLE_RE = /(?:(?:^| - |\(\d+\) )Antigravity(?:\s*(?:\([^)]+\)|\[[^\]]+\]))?|(?:\s|^)(?:\((?:SSH|WSL):\s*[^)]+\)|\[(?:SSH|WSL):\s*[^\]]+\]))$/;
const HUB_PATH_RE = /^\/(?:c\/[a-zA-Z0-9][a-zA-Z0-9_~-]{0,127}|powertools|customizations|automations)(?:\/|$)/;
const SWARM_TARGET_RE = /^plugin:\/\/swarm--swarm_board-/i;
// Antigravity 2.40+ serves the Hub over loopback HTTP; 2.39 and earlier used HTTPS.
const isLoopbackPage = target => {
  try {
    const url = new URL(target.url);
    return target.type === 'page' && (url.protocol === 'https:' || url.protocol === 'http:') && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  } catch { return false; }
};
export const isHubTarget = target => {
  if (!isLoopbackPage(target)) return false;
  try {
    return HUB_TITLE_RE.test(target.title || '') || HUB_PATH_RE.test(new URL(target.url).pathname);
  } catch { return false; }
};
export const isSwarmTarget = target => target?.type === 'iframe' && SWARM_TARGET_RE.test(target?.url || '');

export function connectCdp(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const pending = new Map();
    let sequence = 0;
    const listeners = new Set();
    const timeout = setTimeout(() => { socket.close(); reject(new Error('调试接口连接超时')); }, 4000);
    const close = () => {
      for (const p of pending.values()) { clearTimeout(p.timer); p.reject(new Error('调试接口已断开')); }
      pending.clear();
    };
    socket.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('调试接口不可用')); });
    socket.addEventListener('close', close);
    socket.addEventListener('message', event => {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      const p = pending.get(message.id);
      if (p) {
        clearTimeout(p.timer); pending.delete(message.id);
        if (message.error) p.reject(new Error(message.error.message)); else p.resolve(message.result);
      } else for (const listener of listeners) listener(message);
    });
    socket.addEventListener('open', () => {
      clearTimeout(timeout);
      resolve({
        socket,
        onEvent: listener => listeners.add(listener),
        send(method, params = {}) {
          if (socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error('调试接口已断开'));
          return new Promise((resolve, reject) => {
            const id = ++sequence;
            const timeoutMs = ['Page.captureScreenshot', 'Runtime.evaluate', 'Runtime.getProperties', 'Runtime.callFunctionOn'].includes(method) ? 15000 : 5000;
            const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} 超时`)); }, timeoutMs);
            pending.set(id, { resolve, reject, timer });
            socket.send(JSON.stringify({ id, method, params }));
          });
        }
      });
    });
  });
}

export async function hydrateClosureScope(client, { probeExpressions = ['globalThis.createFileRoute', 'globalThis.createLazyFileRoute'], chunkSize = 500 } = {}) {
  const objectGroup = `agy-closure-scope-${randomUUID().slice(0, 8)}`;
  try {
    let closureObjectIds = [];
    for (const expression of probeExpressions) {
      const evaluated = await client.send('Runtime.evaluate', { expression, objectGroup });
      const fnId = evaluated?.result?.type === 'function' ? evaluated.result.objectId : null;
      if (!fnId) continue;
      const props = await client.send('Runtime.getProperties', { objectId: fnId, ownProperties: false });
      const scopesProp = (props?.internalProperties || []).find(p => p.name === '[[Scopes]]');
      const scopesId = scopesProp?.value?.objectId;
      if (!scopesId) continue;
      const scopes = await client.send('Runtime.getProperties', { objectId: scopesId, ownProperties: true });
      const closures = (scopes?.result || []).filter(
        p => p.value?.objectId && p.value?.subtype === 'internal#scope' && /^Closure\b/.test(p.value?.description || '')
      );
      if (closures.length) {
        closureObjectIds = closures.map(c => c.value.objectId);
        break;
      }
    }
    if (!closureObjectIds.length) return { hydrated: false, count: 0 };

    const seen = new Set();
    const entries = [];
    for (const closureId of closureObjectIds) {
      const vars = await client.send('Runtime.getProperties', { objectId: closureId, ownProperties: true });
      for (const prop of vars?.result || []) {
        const name = prop?.name;
        const val = prop?.value;
        if (!name || seen.has(name) || !/^[A-Za-z_$][\w$]*$/.test(name)) continue;
        if (!val?.objectId) continue;
        if (val.type !== 'function' && (val.type !== 'object' || val.subtype === 'null')) continue;
        seen.add(name);
        entries.push({ name, objectId: val.objectId });
      }
    }
    if (!entries.length) return { hydrated: false, count: 0 };

    const mapEval = await client.send('Runtime.evaluate', {
      expression: '(globalThis.__agyClosureScope = Object.create(null))',
      objectGroup,
    });
    const mapObjectId = mapEval?.result?.objectId;
    if (!mapObjectId) return { hydrated: false, count: 0 };

    const step = Math.max(1, Math.min(1000, Number(chunkSize) || 500));
    for (let i = 0; i < entries.length; i += step) {
      const slice = entries.slice(i, i + step);
      const names = slice.map(e => e.name);
      await client.send('Runtime.callFunctionOn', {
        objectId: mapObjectId,
        functionDeclaration: `function(){var n=${JSON.stringify(names)};for(var i=0;i<n.length;i++)this[n[i]]=arguments[i];}`,
        arguments: slice.map(e => ({ objectId: e.objectId })),
      });
    }
    return { hydrated: true, count: entries.length };
  } catch {
    return { hydrated: false, count: 0 };
  } finally {
    await client.send('Runtime.releaseObjectGroup', { objectGroup }).catch(() => {});
  }
}

export function findIdentifier(result, keys = ['conversationId', 'conversation_id', 'cascadeId', 'cascade_id']) {
  if (!result || typeof result !== 'object') return null;
  for (const key of keys) if (typeof result[key] === 'string' && result[key]) return result[key];
  for (const value of Object.values(result)) {
    if (value && typeof value === 'object') { const id = findIdentifier(value, keys); if (id) return id; }
  }
  return null;
}

const nativeDeclarations=createNativeDeclarationCache();
const pluginVersion=KIT_VERSION;
const CUSTOM_I18N_MAX_BYTES = 512 * 1024;
const PASTE_HOST_BINDING = '__agyKitPasteHost';
const PASTE_FILE_MAX_BYTES = 32 * 1024 * 1024;
const PASTE_BASE64_MAX_LENGTH = Math.ceil(PASTE_FILE_MAX_BYTES / 3) * 4;
const PASTE_FILE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const PASTE_FILE_MAX_DIR_BYTES = 256 * 1024 * 1024;

async function prunePastedTextFiles(dir, savedName, savedSize) {
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  const files = [];
  let totalBytes = savedSize;
  for (const entry of entries) {
    if (entry.name === savedName || !/^pasted-.*\.txt$/.test(entry.name) || !entry.isFile()) continue;
    const path = join(dir, entry.name);
    const info = await fsp.lstat(path).catch(() => null);
    if (!info?.isFile()) continue;
    files.push({ path, size: info.size, mtimeMs: info.mtimeMs });
    totalBytes += info.size;
  }
  const cutoff = Date.now() - PASTE_FILE_MAX_AGE_MS;
  files.sort((a, b) => a.mtimeMs - b.mtimeMs);
  for (const { path, size, mtimeMs } of files) {
    if (mtimeMs >= cutoff && totalBytes <= PASTE_FILE_MAX_DIR_BYTES) break;
    try {
      await fsp.unlink(path);
      totalBytes -= size;
    } catch { /* Cleanup is best effort. */ }
  }
}

const CUSTOM_I18N_MAX_ENTRIES = 2000;
const CUSTOM_I18N_MAX_ENTRY_CHARS = 2000;
export const CUSTOM_CSS_MAX_BYTES = 256 * 1024;

import { getLocalePack, LANGUAGE_LABELS, SUPPORTED_LANGUAGES } from './locales/index.mjs';

export function loadCustomI18n(dataDir = join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-kit'), language = 'zh-CN') {
  const filePath = join(dataDir, 'custom-i18n.json');
  try {
    const st = statSync(filePath);
    if (!st.isFile() || st.size <= 0 || st.size > CUSTOM_I18N_MAX_BYTES) return [];
    const raw = JSON.parse(readFileSync(filePath, 'utf8'));
    const builtIn = language === 'zh-CN' || language === 'zh-TW';
    const parsed = raw?.[language] || (builtIn ? raw : {});
    const pairs = [];
    const pushPair = (k, v) => {
      if (pairs.length >= CUSTOM_I18N_MAX_ENTRIES) return;
      if (typeof k !== 'string' || typeof v !== 'string') return;
      const cleanK = k.trim(), cleanV = v.trim();
      if (!cleanK || !cleanV || cleanK.length > CUSTOM_I18N_MAX_ENTRY_CHARS || cleanV.length > CUSTOM_I18N_MAX_ENTRY_CHARS) return;
      pairs.push([cleanK, cleanV]);
    };
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (Array.isArray(item)) pushPair(item[0], item[1]);
      }
    } else if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed)) pushPair(k, v);
    }
    return pairs;
  } catch {
    return [];
  }
}

export function loadCustomCss(dataDir) {
  let fd;
  try {
    const path = join(dataDir, 'custom.css');
    const before = lstatSync(path);
    if (before.isSymbolicLink() || !before.isFile()) return '';
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > CUSTOM_CSS_MAX_BYTES) return '';
    // Windows 没有 O_NOFOLLOW，读取前再核对路径和已打开的文件。
    const after = lstatSync(path);
    if (after.isSymbolicLink() || !after.isFile() ||
        [before, after].some(entry => entry.dev !== st.dev || entry.ino !== st.ino)) return '';
    const buffer = Buffer.allocUnsafe(CUSTOM_CSS_MAX_BYTES + 1);
    let bytes = 0;
    while (bytes < buffer.length) {
      const count = readSync(fd, buffer, bytes, buffer.length - bytes, null);
      if (count === 0) break;
      bytes += count;
    }
    return bytes > CUSTOM_CSS_MAX_BYTES ? '' : buffer.toString('utf8', 0, bytes);
  } catch {
    return '';
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function saveCustomCss(dataDir, css) {
  if (typeof css !== 'string') throw new TypeError('Custom CSS must be a string');
  css = css.replaceAll('\r\n', '\n').toWellFormed();
  const bytes = Buffer.byteLength(css, 'utf8');
  if (bytes > CUSTOM_CSS_MAX_BYTES) throw new Error('Custom CSS exceeds 256 KB limit');
  const path = join(dataDir, 'custom.css');
  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error('Custom CSS path must not be a symbolic link');
  }
  atomicWriteFile(path, css);
  return { ok: true, css, path, bytes, maxBytes: CUSTOM_CSS_MAX_BYTES };
}

const customCssActive = settings => Boolean(settings?.enabled && settings?.customCssEnabled === true);
const customCssExpression = (css, active, revision) =>
  `globalThis.__agyApplyCustomCss?.(${JSON.stringify(css)},${JSON.stringify(active)},${JSON.stringify(revision)});`;

function customCssFileStamp(filePath) {
  try {
    const st = lstatSync(filePath);
    return `${st.dev}:${st.ino}:${st.mode}:${st.mtimeMs}:${st.ctimeMs}:${st.size}`;
  } catch {
    return '';
  }
}

function statStamp(filePath) {
  try {
    const st = statSync(filePath);
    return `${Math.trunc(st.mtimeMs)}:${st.size}`;
  } catch {
    return '0:0';
  }
}

let unknownWalSequence = 0;

export function conversationStateFilesStamp(conversationId, appDataDir = getAppDataDir()) {
  if (!conversationId || !/^[a-zA-Z0-9][a-zA-Z0-9_~-]{0,127}$/.test(conversationId)) return '';
  const brainDir = join(appDataDir, 'brain', conversationId);
  const logsDir = join(brainDir, '.system_generated', 'logs');
  const dbBase = join(appDataDir, 'conversations', `${conversationId}.db`);
  const walStamp = walFileStamp(`${dbBase}-wal`);
  return [
    statStamp(join(logsDir, 'transcript.jsonl')),
    statStamp(dbBase),
    walStamp === null ? `err:${++unknownWalSequence}` : walStamp || '0:0',
    statStamp(join(logsDir, 'telemetry.jsonl')),
    statStamp(join(logsDir, 'powertools-telemetry.jsonl')),
    statStamp(join(brainDir, 'task.md'))
  ].join('|');
}

function loadNativeBundle() {
  const dir = dirname(scriptPath);
  const dashboard = readFileSync(join(dir, 'dashboard.mjs'), 'utf8').replaceAll('export function', 'function');
  const cache = readFileSync(join(dir, 'cache.mjs'), 'utf8').replaceAll('export function', 'function');
  const accountHelpers = readFileSync(join(dir, 'account-helpers.mjs'), 'utf8').replaceAll('export function', 'function');
  const zhTw = readFileSync(join(dir, 'zh-tw.mjs'), 'utf8').replaceAll('export function', 'function');
  const treemap = readFileSync(join(dir, 'treemap.mjs'), 'utf8').replaceAll('export function', 'function');
  const bindings = readFileSync(join(dir, 'native-bindings.js'), 'utf8');
  const sshPaste = readFileSync(join(dir, 'native-ssh-paste.mjs'), 'utf8').replaceAll('export function', 'function');
  const sidebarDrop = readFileSync(join(dir, 'native-sidebar-drop.mjs'), 'utf8').replaceAll('export function', 'function');
  const composerDrop = readFileSync(join(dir, 'native-composer-drop.mjs'), 'utf8').replaceAll('export function', 'function');
  const autoAllow = readFileSync(join(dir, 'native-auto-allow.mjs'), 'utf8').replaceAll('export function', 'function');
  const scripts = [sshPaste, sidebarDrop, composerDrop, autoAllow, ...['native-client.js', 'native-i18n.js', 'calendar-vendor.js', 'native-fonts.js', 'native-panels.js', 'native-sidebar-monitor.js', 'native-ui.js'].map(name => readFileSync(join(dir, name), 'utf8'))].join('\n');
  const bundleHash = createHash('sha256').update([pluginVersion, dashboard, cache, accountHelpers, zhTw, treemap, bindings, scripts].join('\n')).digest('hex').slice(0, 16);
  return { dashboard, cache, accountHelpers, zhTw, treemap, bindings, scripts, bundleHash };
}

export function nativeBundleHash() {
  return loadNativeBundle().bundleHash;
}

export function nativeSource(origin,declaredNames=[],{dataDir=join(homedir(),'.gemini','antigravity','plugin_data','agy-kit'), settingsObj=createSettingsStore(dataDir).get(), fxRate, fxRates, customCss, customCssRevision=0, bundle}={}) {
  const { dashboard, cache, accountHelpers, zhTw, treemap, bindings, scripts, bundleHash } = bundle || loadNativeBundle();
  const aliases=['B','HC','IC','JC','KC','GC','Uy','XP','UP','TP','VP','dq','k0','Sy','kT','lT','mT','nT','um','HU','I','tc','Wb','IJ','LN','VD','Wz','YF','MUa','Gy','Shd','createProjectMsg','convActions'];
  const customI18n=loadCustomI18n(dataDir,settingsObj.language);
  const resolvedCustomCss=typeof customCss==='string'?customCss:(customCssActive(settingsObj)?loadCustomCss(dataDir):'');
  const storedFx=createExchangeRateStore(dataDir).getRates();
  const resolvedFxRates={};
  for(const cur of FX_CURRENCIES){
    const cand=fxRates&&typeof fxRates==='object'?fxRates[cur]:undefined;
    resolvedFxRates[cur]=isValidFxRate(cand,cur)?cand:storedFx[cur];
  }
  if(isValidFxRate(fxRate,'CNY'))resolvedFxRates.CNY=fxRate;
  const resolvedFxRate=resolvedFxRates.CNY;
  return `if(location.origin===${JSON.stringify(origin)} && window===window.top && (globalThis.__agyKit?.version!==${JSON.stringify(pluginVersion)}||globalThis.__agyKit?.bundleHash!==${JSON.stringify(bundleHash)}||globalThis.__agyKit?.status?.healthy===false) && !globalThis.__agyNativeBootPending){
globalThis.__agyKitVersion=${JSON.stringify(pluginVersion)};
globalThis.__agyBundleHash=${JSON.stringify(bundleHash)};
globalThis.__agyDefaultSettings=${JSON.stringify(DEFAULT_SETTINGS)};
globalThis.__agyPasteFileMaxBytes=${PASTE_FILE_MAX_BYTES};
globalThis.__agyInitialSettings=${JSON.stringify(settingsObj)};
globalThis.__agyFxRate=${JSON.stringify(resolvedFxRate)};
globalThis.__agyFxRates=${JSON.stringify(resolvedFxRates)};
globalThis.__agyCurrencyMeta=${JSON.stringify(CURRENCY_META)};
globalThis.__agyLanguages=${JSON.stringify(LANGUAGE_LABELS)};
globalThis.__agyLocalePack=${JSON.stringify(getLocalePack(settingsObj.language))};
globalThis.__agyCustomI18n=${JSON.stringify(customI18n)};
globalThis.__agyCustomCss=${JSON.stringify(resolvedCustomCss)};
globalThis.__agyCustomCssRevision=${JSON.stringify(customCssRevision)};
globalThis.__agyProject=${JSON.stringify(projectInfo())};\nglobalThis.__agyPlatform=${JSON.stringify(process.platform)};\n(()=>{${dashboard}\n${cache}\n${accountHelpers}\n${zhTw}\n${treemap}\nglobalThis.__agyToZhTw=toZhTw;\nglobalThis.__agyTreemap={buildTreemapNodes,layoutSquarifiedTreemap};\nglobalThis.__agyDashboard={modelIdentity,timestampToMs,resolveWeeklyQuotaWindow,dateRange,summarizeRequests,subscriptionIdentity,cacheObservation,distributionModels,summarizeDevices,distributionDevices,projectIdentity,summarizeProjects,distributionProjects,annotateCacheAnomalies,isBufferedTailFlush,resolveRequestSpeed,robustPeakTps};\nglobalThis.__agyAccounts={resolveCurrentAccount,quotaGroupMeta,resolveModelQuotaGroup,accountBucketStatus,summarizeAccountQuota,formatRelativeTime,formatResetCountdown,formatCompactCountdown,accountInitials,selectAutoSwitchCandidate};})();\n${bindings}\nglobalThis.__agyNativeBootPending=true;\n(function boot(){if(!document.head||!document.body||!globalThis.ReactDOM?.createRoot||!globalThis.createFileRoute){setTimeout(boot,100);return;}try{globalThis.__agyKit?.dispose();const resolved=globalThis.__agyResolveNativeBindings(${JSON.stringify(declaredNames)});globalThis.__agyNativeBindings=resolved.bindings;globalThis.__agyNativeBindingNames=resolved.names;delete globalThis.__agyCompatibilityError;(function({${aliases.join(',')}}){\n${scripts}\n})(resolved.bindings);}catch(error){globalThis.__agyCompatibilityError=error.message;console.error(error);}finally{delete globalThis.__agyNativeBootPending;}})();\n}`;
}

export function swarmI18nSource(settingsObj, { dataDir = join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-kit'), customCss, customCssRevision = 0 } = {}) {
  settingsObj ??= createSettingsStore(dataDir).get();
  const zhTw = readFileSync(join(dirname(scriptPath), 'zh-tw.mjs'), 'utf8').replaceAll('export function', 'function');
  const i18n = readFileSync(join(dirname(scriptPath), 'native-i18n.js'), 'utf8');
  const initial = {
    enabled: settingsObj?.enabled !== false,
    customCssEnabled: settingsObj?.customCssEnabled === true,
    language: SUPPORTED_LANGUAGES.includes(settingsObj?.language) ? settingsObj.language : DEFAULT_SETTINGS.language
  };
  const customI18n = loadCustomI18n(dataDir,initial.language);
  const resolvedCustomCss = typeof customCss === 'string' ? customCss : (customCssActive(initial) ? loadCustomCss(dataDir) : '');
  return `if(${SWARM_TARGET_RE}.test(location.href)){
globalThis.__agyInitialSettings=${JSON.stringify(initial)};
globalThis.__agyLanguages=${JSON.stringify(LANGUAGE_LABELS)};
globalThis.__agyLocalePack=${JSON.stringify(getLocalePack(initial.language))};
globalThis.__agyCustomI18n=${JSON.stringify(customI18n)};
globalThis.__agyCustomCssRevision=${JSON.stringify(customCssRevision)};
{
  const styleId = 'agy-kit-custom-css';
  let active = ${JSON.stringify(customCssActive(initial))};
  const syncStyle = () => {
    const css = globalThis.__agyCustomCss;
    let style = document.getElementById(styleId);
    if (!active || !css) { style?.remove(); return; }
    if (!document.head) return;
    if (!style) {
      style = document.createElement('style');
      style.id = styleId;
    }
    if (style.textContent !== css) style.textContent = css;
    if (style.parentNode !== document.head || style.nextSibling) document.head.append(style);
  };
  const applyCss = (css, enabled, rev = globalThis.__agyCustomCssRevision) => {
    if (typeof rev === 'number' && typeof globalThis.__agyCustomCssRevision === 'number' && rev < globalThis.__agyCustomCssRevision) return;
    if (typeof enabled === 'boolean') active = enabled;
    globalThis.__agyCustomCss = typeof css === 'string' ? css : '';
    syncStyle();
    globalThis.__agyCustomCssRevision = globalThis.__agyCustomCssAppliedRev = rev;
    globalThis.__agyCustomCssAppliedActive = active;
  };
  globalThis.__agyApplyCustomCss = applyCss;
  if (!document.head) document.addEventListener('DOMContentLoaded', () => {
    if (globalThis.__agyApplyCustomCss === applyCss) syncStyle();
  }, { once: true });
  applyCss(${JSON.stringify(resolvedCustomCss)});
}
(()=>{${zhTw}\nglobalThis.__agyToZhTw=toZhTw;})();\n${i18n}\nglobalThis.__agyLocalization?.apply(globalThis.__agyInitialSettings.enabled?globalThis.__agyInitialSettings.language:'en',false);\n}`;
}

const AUTO_ALLOW_LOG_MAX_ENTRIES = 200;
const AUTO_ALLOW_LOG_MAX_BYTES = 128 * 1024;

export function appendAutoAllowLog(dataDir, rawEntry, { maxEntries = AUTO_ALLOW_LOG_MAX_ENTRIES } = {}) {
  const entry = sanitizeAutoAllowLogEntry(rawEntry);
  if (!entry) return null;
  const logPath = join(dataDir, 'auto-allow.jsonl');
  mkdirSync(dataDir, { recursive: true });
  appendFileSync(logPath, JSON.stringify(entry) + '\n', 'utf8');
  try {
    const raw = readFileSync(logPath, 'utf8');
    const lines = raw.split(/\r?\n/).filter(Boolean);
    if (lines.length > maxEntries || Buffer.byteLength(raw, 'utf8') > AUTO_ALLOW_LOG_MAX_BYTES) {
      let keptLines = lines.slice(-maxEntries);
      let kept = keptLines.join('\n') + '\n';
      while (keptLines.length > 1 && Buffer.byteLength(kept, 'utf8') > AUTO_ALLOW_LOG_MAX_BYTES) {
        keptLines = keptLines.slice(1);
        kept = keptLines.join('\n') + '\n';
      }
      atomicWriteFile(logPath, kept, { encoding: 'utf8' });
    }
  } catch { /* Best-effort rotation. */ }
  return entry;
}

export function readAutoAllowLog(dataDir, { limit = 50 } = {}) {
  const logPath = join(dataDir, 'auto-allow.jsonl');
  if (!existsSync(logPath)) return [];
  try {
    const lines = readFileSync(logPath, 'utf8').split(/\r?\n/).filter(Boolean);
    const slice = limit > 0 ? lines.slice(-limit) : lines;
    const out = [];
    for (const line of slice) {
      try { out.push(JSON.parse(line)); } catch {}
    }
    return out;
  } catch { return []; }
}

const isTransientTimeoutError = error => {
  const name = error?.name || '';
  const code = error?.code || error?.cause?.code || '';
  return name === 'TimeoutError' || name === 'AbortError' || code === 'ABORT_ERR' || code === 'UND_ERR_HEADERS_TIMEOUT' || code === 'UND_ERR_BODY_TIMEOUT';
};

export function startNativeIntegration({ parseSessionData, portFile, dataDir = join(homedir(),'.gemini','antigravity','plugin_data','agy-kit'), onStatus = console.log, onMissingDebugPort, onDebugPortReady, connect=connectCdp,discover=nativeDeclarations, remoteTelemetry, wsl = isWslEnvironment(), createCdpBridge = createWslCdpBridge, scheduleRelaunch = scheduleRelaunchWithDebugPort, verifyRelaunch = verifyRelaunchStarted, installUpdate = startUpdate, settings = createSettingsStore(dataDir), accountsStore, accountsVault, sshHostAccountsStore, fxStore, macLauncher, windowsLauncher, detectProxies: detectProxiesOverride, translator: translatorOverride, titleRenamer: titleRenamerOverride, conversationServiceFetcher, intentPredictor: intentPredictorOverride, aiProvidersStore: aiProvidersStoreOverride, aiProvider: aiProviderOverride, externalAgent: externalAgentOverride, platform = process.platform, home, env = process.env, pluginDir = defaultPluginDir, forceReload = false, nowFn = Date.now }) {
  const bootBundle = loadNativeBundle();
  const expectedBundleHash = bootBundle.bundleHash;
  const resolvedHome = home || installationPaths().home;
  const rehydrateGuard = createRehydrateGuard(dataDir);
  const wakeDetector = createWakeDetector({ nowFn });
  const watchdog = createStreamStallTracker();
  const pricing = createPricingStore(dataDir, { home: resolvedHome, env });
  const fx = fxStore || createExchangeRateStore(dataDir, { home: resolvedHome, env });
  const quota = createQuotaTracker(dataDir);
  const updateChecks = createUpdateCheckStore(dataDir, { check: opts => checkForUpdates({ ...opts, home: resolvedHome }) });
  updateChecks.setChannel(settings.get().updateChannel);
  const thinkingTranslator = translatorOverride || createThinkingTranslator({ dataDir, home: resolvedHome, env });
  const intentPredictor = intentPredictorOverride || createIntentPredictor();
  const aiProviders = aiProvidersStoreOverride || createAiProvidersStore(dataDir);
  const externalAgent = externalAgentOverride || createExternalAgentService({ dataDir, home: resolvedHome, providerStore: aiProviders });
  const readCodexQuota = createCodexQuotaReader({ home: resolvedHome, env, platform });
  const codexQuotaEnabled = () => {
    const { enabled, overviewQuota, overviewCodexQuota } = settings.get();
    return enabled !== false && overviewQuota === true && overviewCodexQuota === true;
  };
  const aiProvider = {
    validateAiEndpoint: aiProviderOverride?.validateAiEndpoint || validateAiEndpoint,
    listModels: aiProviderOverride?.listModels || listAiModels,
    testConnection: aiProviderOverride?.testConnection || testAiConnection
  };
  const redactSecret = (msg, ...secrets) => {
    let text = typeof msg === 'string' ? msg : String(msg || '');
    for (const secret of secrets) {
      const key = typeof secret === 'string' ? secret.trim() : '';
      if (key && key.length >= 4) text = text.split(key).join('[REDACTED]');
    }
    return text;
  };
  const resolveModelConfig = rawModelRef => {
    const found = aiProviders.resolveModel(rawModelRef);
    if (!found.ok) {
      return { ok: false, code: found.code, error: found.error };
    }
    const endpoint = aiProvider.validateAiEndpoint({
      protocol: found.protocol,
      baseUrl: found.baseUrl,
      apiKey: found.apiKey,
      requireKeyForRemote: true
    });
    if (!endpoint.ok) {
      return { ok: false, code: endpoint.code, error: endpoint.error };
    }
    const resolvedProtocol = endpoint.protocol || endpoint.provider || found.protocol;
    return {
      ok: true,
      provider: resolvedProtocol,
      protocol: resolvedProtocol,
      baseUrl: endpoint.baseUrl || DEFAULT_BASE_URLS[resolvedProtocol] || found.baseUrl,
      apiKey: found.apiKey,
      model: found.model
    };
  };
  const updateComponentSettings = (update, options) => updateInstalledComponentSettings({ home, pluginDir, dataDir }, settings, update, options);
  let optionalComponentsMigrated = false;
  const hasTitleSinceSetting = Object.hasOwn(DEFAULT_SETTINGS, 'betaSidebarTitleTranslateSince');
  if (hasTitleSinceSetting && settings.get().betaSidebarTitleTranslate === true && !(settings.get().betaSidebarTitleTranslateSince > 0)) {
    settings.set({ betaSidebarTitleTranslateSince: Date.now() });
  }
  const titleRenamer = titleRenamerOverride || createConversationTitleAutoRenamer({
    getSettings: () => settings.get(),
    translator: thinkingTranslator,
    resolveModelConfig,
    env,
    fetcher: conversationServiceFetcher,
    dataDir
  });
  titleRenamer.sync();
  const resolveProviderEndpoint = request => {
    const providerId = typeof request?.providerId === 'string' ? request.providerId.trim() : '';
    let protocol;
    let baseUrl;
    let apiKey;
    if (providerId) {
      const saved = aiProviders.get(providerId);
      if (!saved) {
        return { ok: false, code: 'provider-not-found', error: `AI provider not found: ${providerId}` };
      }
      protocol = (typeof request.protocol === 'string' && request.protocol.trim())
        ? request.protocol
        : ((typeof request.provider === 'string' && request.provider.trim()) ? request.provider : saved.protocol);
      baseUrl = request.baseUrl !== undefined ? request.baseUrl : saved.baseUrl;
      apiKey = request.apiKey !== undefined ? request.apiKey : saved.apiKey;
    } else {
      protocol = request?.protocol || request?.provider || '';
      baseUrl = request?.baseUrl;
      apiKey = typeof request?.apiKey === 'string' ? request.apiKey : '';
    }
    const normalizedProto = String(protocol || '').trim().toLowerCase();
    const cleanKey = typeof apiKey === 'string' ? apiKey.trim() : '';
    const endpoint = aiProvider.validateAiEndpoint({
      protocol,
      baseUrl,
      apiKey: cleanKey,
      requireKeyForRemote: true
    });
    if (!endpoint.ok) {
      return { ok: false, code: endpoint.code, error: endpoint.error };
    }
    const resolvedProtocol = endpoint.protocol || endpoint.provider || (AI_PROTOCOLS.includes(normalizedProto) ? normalizedProto : '');
    return {
      ok: true,
      provider: resolvedProtocol,
      protocol: resolvedProtocol,
      baseUrl: endpoint.baseUrl || DEFAULT_BASE_URLS[resolvedProtocol] || '',
      apiKey: cleanKey
    };
  };
  const abortClientBetaRequests = client => {
    if (!client) return;
    for (const map of [client.translateAborts, client.predictAborts]) {
      if (!map) continue;
      for (const ctrl of map.values()) {
        try { ctrl.abort(); } catch {}
      }
      map.clear();
    }
    client.activityBatchReqIds?.clear();
  };
  const abortAllBetaMap = mapName => {
    for (const c of clients.values()) {
      const map = c?.[mapName];
      if (!map) continue;
      for (const ctrl of map.values()) {
        try { ctrl.abort(); } catch {}
      }
      map.clear();
      if (mapName === 'translateAborts') c?.activityBatchReqIds?.clear();
    }
  };
  const abortAllActivityBatches = () => {
    for (const c of clients.values()) {
      const map = c?.translateAborts;
      if (!map) continue;
      for (const [reqId, ctrl] of [...map.entries()]) {
        if (c.activityBatchReqIds?.has(reqId) || reqId.startsWith('act-')) {
          map.delete(reqId);
          c.activityBatchReqIds?.delete(reqId);
          try { ctrl.abort(); } catch {}
        }
      }
    }
  };
  const proxySettingsChanged = (a, b) => (
    a?.proxyEnabled !== b?.proxyEnabled ||
    a?.proxyUrl !== b?.proxyUrl ||
    a?.proxyBypass !== b?.proxyBypass ||
    a?.proxyForceHttp1 !== b?.proxyForceHttp1
  );
  const remote = remoteTelemetry ?? createRemoteTelemetryBridge({ onStatus: message => status(message) });
  const sshAccounts = createSshAccountStore(dataDir);
  const sshQuotaTrackers = new Map();
  const sshQuotaFor = host => {
    const scope = sshHostScope(host);
    if (!sshQuotaTrackers.has(scope)) {
      sshQuotaTrackers.set(scope, createQuotaTracker(join(dataDir, 'ssh-quota', scope)));
    }
    return sshQuotaTrackers.get(scope);
  };
  const usageSync = createUsageSyncCoordinator({
    dataDir,
    appDataDirGetter: () => env.AGY_KIT_APP_DATA_DIR || join(resolvedHome, '.gemini', 'antigravity'),
    settingsGetter: () => settings.get(),
    quotaTracker: quota,
    remoteBridge: remote,
    sshAccountStore: sshAccounts,
    env,
    home: resolvedHome
  });
  const macInspect = macLauncher?.inspect || inspectMacDirectLauncher;
  const macCreate = macLauncher?.create || createMacDirectLauncher;
  const macRemove = macLauncher?.remove || removeMacDirectLauncher;
  const macReveal = macLauncher?.reveal || revealMacDirectLauncher;
  const winInspect = windowsLauncher?.inspect || inspectWindowsDirectLauncher;
  const winCreate = windowsLauncher?.create || createWindowsDirectLauncher;
  const winRemove = windowsLauncher?.remove || removeWindowsDirectLauncher;
  const winReveal = windowsLauncher?.reveal || revealWindowsDirectLauncher;
  const runDetectLocalProxies = typeof detectProxiesOverride === 'function' ? detectProxiesOverride : detectLocalProxies;
  let wslBridge = null, usingWslBridge = false;
  let openWithCache = null, openWithCachedAt = 0;
  const listOpenWithApps = () => {
    const nowMs = Date.now();
    if (!openWithCache || nowMs - openWithCachedAt > 60000) {
      openWithCache = discoverOpenWithApps().map(({ id, label, kind, icon }) => ({ id, label, kind, icon }));
      openWithCachedAt = nowMs;
    }
    return openWithCache;
  };
  let switchTail = Promise.resolve();
  let switchRequested = false;
  let relaunchPendingUntil = 0;
  const switchBusyError = () => new Error('正在切换账号或重启 Antigravity，请稍候');
  const runSwitchExclusive = (operation, { switchRequest = false, waitForRelaunch = switchRequest } = {}) => {
    if (switchRequest && switchRequested) return Promise.reject(switchBusyError());
    if (switchRequest) switchRequested = true;
    const run = switchTail.then(() => {
      if (waitForRelaunch && Date.now() < relaunchPendingUntil) throw switchBusyError();
      return operation();
    }).finally(() => {
      if (switchRequest) switchRequested = false;
    });
    switchTail = run.catch(() => {});
    return run;
  };
  const runRelaunch = async (opts = {}) => {
    const scheduled = scheduleRelaunch({ dataDir, home: resolvedHome, env, platform, wsl, pluginDir, ...opts });
    const verified = await verifyRelaunch(scheduled, { dataDir });
    if (!verified?.scheduled || verified?.manualRestartRequired) {
      let manualCommand = '';
      try { manualCommand = manualLaunchCommand({ home: resolvedHome, env, platform, wsl }) || (verified?.target ? `"${verified.target}" --remote-debugging-port=0` : ''); } catch {}
      return {
        ...(verified || {}),
        scheduled: false,
        confirmed: false,
        manualRestartRequired: true,
        reason: verified?.reason || 'relaunch-blocked',
        manualCommand
      };
    }
    relaunchPendingUntil = Date.now() + 10000;
    return verified;
  };
  const triggerRelaunch = (opts = {}) => runSwitchExclusive(() => runRelaunch(opts), { switchRequest: true });
  // Account RPCs hold the lock over both preflight and relaunch. The account
  // store calls the unlocked inner launcher rather than acquiring it twice.
  const accounts = accountsStore || createAccountsStore(dataDir, {
    platform, env, home: resolvedHome, wsl, vault: accountsVault, relaunch: runRelaunch
  });
  const sshHostAccounts = sshHostAccountsStore || createSshHostAccountsManager(dataDir, {
    remote,
    sshAccountLedger: sshAccounts
  });
  const activePortFile = devToolsPortFile({ portFile, platform, env, home: resolvedHome, wsl });
  const clients = new Map();
  let pasteSaveTail = Promise.resolve();
  const canAutoSwitchSsh = async (host, credentialScopes) => {
    const windows = [...clients.values()].filter(client => client.sshHost || client.sshKind === 'ssh');
    const blocked = await Promise.all(windows.map(async client => {
      try {
        const result = await client.send('Runtime.evaluate', {
          expression: `(()=>{const adapter=globalThis.__agyNativeAdapter;const summaries=adapter?.store?.()?.getState?.()?.trajectorySummaries?.summaries;return adapter?.active&&summaries?adapter.runningConversationIds().length===0:false;})()`,
          returnByValue: true
        });
        if (result.result?.value === true && !result.exceptionDetails) return false;
      } catch { /* A window with unavailable status could still be running a turn. */ }
      if (!client.sshHost || client.sshHost === (host?.host ?? host) || !credentialScopes?.length) return true;
      try {
        const connection = client.sshConnection ?? remote.resolveConnection?.(client.sshHost, { liveWindow: true }) ?? client.sshHost;
        const other = await remote.accountInspect(connection);
        return !other?.credentialScopes?.length || other.credentialScopes.some(scope => credentialScopes.includes(scope));
      } catch {
        return true;
      }
    }));
    return !blocked.some(Boolean);
  };
  const swarmClients = new Map();
  const localStateCache = new Map();
  const subagentStatsCache = new Map();
  const externalWindowContexts = new Map();
  let lastExternalContextSig = '';
  const flushExternalActiveContext = () => {
    if (!settings.get().externalSubagents) return;
    const windows = [];
    const runningSet = new Set();
    const subagentParents = {};
    for (const ctx of externalWindowContexts.values()) {
      windows.push({
        targetId: ctx.targetId,
        conversationId: ctx.conversationId,
        focused: ctx.focused,
        cwd: ctx.cwd,
        updatedAt: ctx.updatedAt
      });
      for (const rid of ctx.runningConversationIds || []) runningSet.add(rid);
      if (ctx.subagentParents && typeof ctx.subagentParents === 'object') {
        for (const [k, v] of Object.entries(ctx.subagentParents)) {
          if (k && v && k !== v) subagentParents[k] = v;
        }
      }
    }
    windows.sort((a, b) => (Number(b.focused) - Number(a.focused)) || (b.updatedAt - a.updatedAt));
    const activeConversationId = windows.find(w => w.focused && w.conversationId)?.conversationId
      || windows.find(w => w.conversationId)?.conversationId
      || '';
    const runningConversationIds = [...runningSet];
    const sig = JSON.stringify({
      activeConversationId,
      runningConversationIds,
      subagentParents,
      windows: windows.map(w => [w.targetId, w.conversationId, w.focused ? 1 : 0, w.cwd])
    });
    if (sig === lastExternalContextSig) return;
    lastExternalContextSig = sig;
    try {
      writeActiveConversationContext(dataDir, {
        activeConversationId,
        runningConversationIds,
        subagentParents,
        windows,
        updatedAt: Date.now()
      });
    } catch { /* Ignore non-fatal context snapshot write failure. */ }
  };
  const observeExternalWindowContext = (targetId, { conversationId = '', focused, runningConversationIds, subagentParents, cwd = '' } = {}) => {
    const prev = externalWindowContexts.get(targetId);
    const nextConvId = normalizeConversationId(conversationId);
    const nextFocused = typeof focused === 'boolean' ? focused : (prev ? prev.focused : true);
    const nextRunning = Array.isArray(runningConversationIds)
      ? [...new Set(runningConversationIds.map(normalizeConversationId).filter(Boolean))]
      : (prev?.runningConversationIds || []);
    const nextParents = (subagentParents && typeof subagentParents === 'object' && !Array.isArray(subagentParents))
      ? Object.fromEntries(
          Object.entries(subagentParents)
            .map(([k, v]) => [normalizeConversationId(k), normalizeConversationId(v)])
            .filter(([k, v]) => k && v && k !== v)
        )
      : (prev?.subagentParents || {});
    const nextCwd = typeof cwd === 'string' && cwd.trim()
      ? cwd.trim()
      : (prev && prev.conversationId === nextConvId ? prev.cwd : '');
    externalWindowContexts.set(targetId, {
      targetId,
      conversationId: nextConvId || (prev?.conversationId || ''),
      focused: nextFocused,
      runningConversationIds: nextRunning,
      subagentParents: nextParents,
      cwd: nextCwd,
      updatedAt: Date.now()
    });
    flushExternalActiveContext();
  };
  let stateRevSeq = 0;
  const customI18nPath = join(dataDir, 'custom-i18n.json');
  let customI18nStamp = statStamp(customI18nPath);
  const customCssPath = join(dataDir, 'custom.css');
  let customCssStamp = customCssActive(settings.get()) ? customCssFileStamp(customCssPath) : '';
  let customCssRevision = 0;
  let stopped = false, polling = false, lastStatus = '', debugPortReached = false, lastPageTargets = [];
  const status = message => { if (message !== lastStatus) { lastStatus = message; onStatus(`[native-ui] ${message}`); } };
  let lastCodexWorkerFinishedAt = 0;
  let codexWorkerStatusStamp = '';
  function pollCodexWorkerCompletion() {
    if (!codexQuotaEnabled() || isRemoteSshEnvironment({ platform, env, wsl })) {
      codexWorkerStatusStamp = '';
      return;
    }
    const workerDir = join(dataDir, 'external-workers');
    const stamp = `${statStamp(join(workerDir, 'live-status'))}:${statStamp(join(workerDir, 'live-status.json'))}`;
    if (stamp === codexWorkerStatusStamp) return;
    codexWorkerStatusStamp = stamp;
    // Desktop and MCP workers publish terminal records to the same status directory.
    observeCodexWorkerCompletion(externalAgent.getWorkerStatus?.()?.recent);
  }
  function observeCodexWorkerCompletion(recent) {
    if (!codexQuotaEnabled() || !Array.isArray(recent)) return;
    const worker = recent.reduce((latest, item) => item?.backend === 'codex' && Number.isFinite(item.finishedAt) &&
      item.finishedAt > (latest?.finishedAt ?? lastCodexWorkerFinishedAt) ? item : latest, null);
    if (!worker) return;
    lastCodexWorkerFinishedAt = worker.finishedAt;
    if (Date.now() - worker.finishedAt > 60_000) return;
    void readCodexQuota({ finishedAt: worker.finishedAt, ephemeral: worker.ephemeral === true }).then(codexQuota => {
      if (stopped || !codexQuotaEnabled()) return;
      const expression = `globalThis.__agyKitSetCodexQuota?.(${JSON.stringify(codexQuota)})`;
      for (const client of clients.values()) {
        if (!client.sshHost && client.sshKind !== 'ssh') void client.send('Runtime.evaluate', { expression }).catch(() => {});
      }
    }).catch(() => {});
  }
  const knownAccountCount = () => { try { return accounts.count?.() ?? accounts.list().accounts.length; } catch { return 0; } };
  const broadcastCustomCss = (css, { settingsObj = settings.get(), revision = customCssRevision } = {}) => {
    const active = customCssActive(settingsObj);
    const expr = customCssExpression(css, active, revision);
    for (const c of clients.values()) {
      void c.send('Runtime.evaluate', { expression: expr }).catch(() => {});
    }
    for (const sc of swarmClients.values()) {
      void sc.send('Runtime.evaluate', { expression: expr }).catch(() => {});
    }
  };
  const syncSwarmLanguage = prevSettings => {
    const cur = settings.get();
    const lang = cur.enabled ? cur.language : 'en';
    const active = customCssActive(cur);
    const activeChanged = active !== customCssActive(prevSettings);
    const css = active ? loadCustomCss(dataDir) : '';
    if (activeChanged) {
      customCssRevision += 1;
      customCssStamp = active ? customCssFileStamp(customCssPath) : '';
    }
    const cssExpr = customCssExpression(css, active, customCssRevision);
    if (activeChanged) {
      for (const client of clients.values()) {
        void client.send('Runtime.evaluate', { expression: cssExpr }).catch(() => {});
      }
    }
    for (const swarmClient of swarmClients.values()) {
      void swarmClient.send('Runtime.evaluate', {
        expression: `globalThis.__agyLocalePack=${JSON.stringify(getLocalePack(lang))};globalThis.__agyCustomI18n=${JSON.stringify(loadCustomI18n(dataDir,lang))};globalThis.__agyLocalization?.apply(${JSON.stringify(lang)},false);${activeChanged ? cssExpr : ''}`
      }).catch(() => {});
    }
  };
  let lastFxAttemptAt = 0;
  const FX_RETRY_COOLDOWN_MS = 5 * 60 * 1000;
  const readFxRates = () => (fx.getRates ? fx.getRates() : { ...DEFAULT_FX_RATES, CNY: fx.get().rate });
  const broadcastFxRate = (rate, rates) => {
    const validCny = isValidFxRate(rate, 'CNY');
    const validRates = Boolean(rates && typeof rates === 'object');
    if (!validCny && !validRates) return;
    const cnyVal = validCny ? rate : (validRates && isValidFxRate(rates.CNY, 'CNY') ? rates.CNY : null);
    for (const client of clients.values()) {
      void client.send('Runtime.evaluate', {
        expression: `globalThis.__agyKitSetFxRate?.(${JSON.stringify(cnyVal)},${JSON.stringify(validRates ? rates : null)})`
      }).catch(() => {});
    }
  };
  const triggerFxRefresh = ({ forceCooldown = false, force = false } = {}) => {
    const currency = settings.get().currency || 'USD';
    if (currency === 'USD') return;
    if (!force && !fx.isStale?.(currency)) return;
    const nowMs = Date.now();
    if (!force && !forceCooldown && lastFxAttemptAt > 0 && nowMs - lastFxAttemptAt < FX_RETRY_COOLDOWN_MS) return;
    lastFxAttemptAt = nowMs;
    const prevRates = readFxRates();
    void fx.refresh({ force, currency }).then(() => {
      if (stopped) return;
      const nextRates = readFxRates();
      const changed = FX_CURRENCIES.some(cur =>
        typeof nextRates[cur] === 'number' && Math.abs(nextRates[cur] - (prevRates[cur] ?? 0)) > 1e-6
      );
      if (changed) {
        broadcastFxRate(nextRates.CNY, nextRates);
      }
    }).catch(() => {});
  };
  triggerFxRefresh();
  const attachSwarm = async target => {
    const client = await connect(target.webSocketDebuggerUrl);
    client.endpoint = target.webSocketDebuggerUrl;
    client.url = target.url;
    swarmClients.set(target.id, client);
    client.socket.addEventListener('close', () => { if (swarmClients.get(target.id) === client) swarmClients.delete(target.id); });
    const cur = settings.get();
    const source = swarmI18nSource(cur, {dataDir, customCss: customCssActive(cur) ? loadCustomCss(dataDir) : '', customCssRevision});
    try {
      await client.send('Page.enable');
      const installed = await client.send('Page.addScriptToEvaluateOnNewDocument', { source });
      client.scriptId = installed?.identifier || '';
    } catch { /* Some iframe targets do not support Page.addScriptToEvaluateOnNewDocument. */ }
    const result = await client.send('Runtime.evaluate', { expression: source });
    if (result?.exceptionDetails) throw new Error(result.exceptionDetails.text);
  };
  const attach = async target => {
    const client = await connect(target.webSocketDebuggerUrl);
    const origin = new URL(target.url).origin;
    const contexts = new Set();
    let mainFrame;
    let contextRevision = 0;
    let dispatchBinding;
    const invalidateProbe = () => {
      contextRevision += 1;
      client.probeResolved = false;
      if (client.sshHost) {
        client.sshKind = 'ssh';
        client.sshHost = '';
        client.sshConnection = null;
      }
      abortClientBetaRequests(client);
    };
    client.probeResolved = false;
    // Runtime.enable emits existing contexts before its response. Track them
    // immediately and install the RPC dispatcher only after verifying the hub.
    client.onEvent(event => {
      if (event.method === 'Runtime.executionContextCreated') {
        const context = event.params.context;
        if (context.origin === origin && context.auxData?.isDefault && context.auxData.frameId === mainFrame) {
          if (contexts.size && !contexts.has(context.id)) {
            contexts.clear();
            invalidateProbe();
          }
          contexts.add(context.id);
        }
        return;
      }
      if (event.method === 'Runtime.executionContextDestroyed') {
        if (contexts.delete(event.params.executionContextId)) invalidateProbe();
        return;
      }
      if (event.method === 'Runtime.executionContextsCleared') {
        contexts.clear();
        invalidateProbe();
        return;
      }
      if (event.method === 'Runtime.consoleAPICalled' && (event.params?.type === 'error' || event.params?.type === 'warning')) {
        if (settings.get().lsWatchdog !== false) {
          const text = (Array.isArray(event.params?.args) ? event.params.args : [])
            .map(a => (typeof a?.value === 'string' ? a.value : typeof a?.description === 'string' ? a.description : ''))
            .filter(Boolean)
            .join(' ');
          if (text) watchdog.recordConsoleMessage(text, nowFn());
        }
        return;
      }
      return dispatchBinding?.(event);
    });
    const probeHost = async (contextId = contexts.values().next().value) => {
      const revision = contextRevision;
      const agent = await client.send('Runtime.evaluate', {
        expression: `(async()=>{const ua=navigator.userAgent||'';const ssh=globalThis.sshRemote;let sshHost='';if(ssh?.kind==='ssh'&&typeof ssh.getState==='function'){try{const st=await ssh.getState();if(typeof st?.currentHost==='string')sshHost=st.currentHost.trim();}catch{}}const isHub=location.origin===${JSON.stringify(origin)}&&Boolean(/Antigravity\\//.test(ua)||globalThis.electronNative||globalThis.sshRemote||globalThis.createFileRoute);return{ua,isHub,sshKind:ssh?.kind||'',sshHost,title:typeof document!=='undefined'?document.title||'':''};})()`,
        awaitPromise: true,
        returnByValue: true,
        ...(contextId === undefined ? {} : { contextId })
      });
      const probe = agent?.result?.value;
      if (agent?.exceptionDetails || probe?.isHub !== true || contextRevision !== revision) return;
      client.sshKind = String(probe.sshKind || '');
      client.sshHost = String(probe.sshHost || '').trim()
        || parseSshWindowTitle(probe.title)
        || parseSshWindowTitle(target.title);
      client.sshConnection = null;
      client.probeResolved = true;
      return probe;
    };
    let probe;
    try {
      mainFrame = (await client.send('Page.getFrameTree')).frameTree.frame.id;
      await client.send('Runtime.enable');
      for (let attempt = 0; attempt < 3 && !stopped; attempt += 1) {
        if (attempt) await delay(150);
        probe = await probeHost().catch(() => undefined);
        if (probe) break;
      }
    } catch (error) {
      client.socket.close();
      throw error;
    }
    if (!probe || !client.probeResolved || stopped) {
      client.socket.close();
      return;
    }
    const isSshWindow = () => Boolean(client.sshHost || client.sshKind === 'ssh');
    const windowConnection = () => {
      if (!client.sshHost) return '';
      if (!client.sshConnection) client.sshConnection = remote.resolveConnection?.(client.sshHost, { liveWindow: true }) ?? client.sshHost;
      return client.sshConnection;
    };
    const resolveHost = async () => {
      if (client.sshHost) return windowConnection();
      if (client.sshKind !== 'ssh') return '';
      try {
        const res = await client.send('Runtime.evaluate', {
          expression: `(async()=>{let sshHost='';const ssh=globalThis.sshRemote;if(ssh?.kind==='ssh'&&typeof ssh.getState==='function'){try{const st=await ssh.getState();if(typeof st?.currentHost==='string')sshHost=st.currentHost.trim();}catch{}}return{sshHost,title:typeof document!=='undefined'?document.title||'':''};})()`,
          awaitPromise: true,
          returnByValue: true
        });
        const v = res.result?.value;
        const found = (v && typeof v === 'object' && v.sshHost ? String(v.sshHost).trim() : '')
          || (v && typeof v === 'object' ? parseSshWindowTitle(v.title) : '');
        if (found) client.sshHost = found;
      } catch { /* Keep unresolved if renderer is navigating. */ }
      return windowConnection();
    };
    const sshStateCache = new Map();
    client.translateAborts = new Map();
    client.activityBatchReqIds = new Set();
    client.predictAborts = new Map();
    clients.set(target.id, client);
    client.socket.addEventListener('close', () => {
      abortClientBetaRequests(client);
      if (externalWindowContexts.delete(target.id)) flushExternalActiveContext();
      if(clients.get(target.id)===client)clients.delete(target.id);
    });
    dispatchBinding = async event => {
      if (event.method !== 'Runtime.bindingCalled') return;
      const pasteBinding = event.params.name === PASTE_HOST_BINDING;
      if (!pasteBinding && event.params.name !== '__agyKitHost') return;
      const contextId = event.params.executionContextId;
      if (!contexts.has(contextId)) return;
      // The larger payload allowance belongs only to the pasted-text save operation.
      const payloadLimit = pasteBinding ? PASTE_BASE64_MAX_LENGTH + 512 : 524288;
      let request;
      try { if (event.params.payload.length > payloadLimit) return; request = JSON.parse(event.params.payload); } catch { return; }
      if (!Number.isInteger(request?.id) || pasteBinding !== (request.method === 'file.savePastedText')) return;
      let reply;
      try {
        const currentSettings = settings.get();
        const updateChannel = currentSettings?.updateChannel === 'beta' ? 'beta' : 'stable';
        if(!currentSettings.enabled&&!['i18n.pack','customCss.get','customCss.set','settings.get','settings.set','settings.reset','settings.export','settings.import','update.check','update.autoCheck','update.dismiss','update.install','update.status','update.localizeNotes'].includes(request.method))throw new Error('Agy Kit 已关闭');
        if (request.method === 'state') {
          const sshHost = await resolveHost();
          if (!sshHost && client.sshKind === 'ssh') throw new Error('正在识别 SSH 远端主机，请稍候重试');
          const pricingMode = currentSettings.pricingMode || 'standard';
          triggerFxRefresh();
          const fxRates = readFxRates();
          const fxRate = fxRates.CNY;
          if (sshHost) {
            const cid = request.conversationId;
            const key = JSON.stringify([sshHost, cid]);
            const previous = sshStateCache.get(key);
            const remoteReply = await remote.state(sshHost, {
              conversationId: cid,
              execution: request.execution,
              ...(previous ? { knownRev: previous.parsed.rev } : {})
            });
            if (remoteReply?.unchanged && (!previous || remoteReply.rev !== previous.parsed.rev)) {
              throw new Error('SSH 远端响应版本无效');
            }
            const parsed = remoteReply?.unchanged ? previous.parsed : remoteReply;
            const windowEmail = typeof request.accountKey === 'string' ? request.accountKey.trim().toLowerCase() : '';
            const now = Date.now();
            const observed = sshAccounts.observe(sshHost, {
              remoteAccount: parsed?.remoteAccount || null,
              remoteAccountTimeline: parsed?.remoteAccountTimeline || null,
              windowEmail,
              windowStartedAtMs: request.windowStartedAtMs,
              requests: parsed?.requests || null,
              now
            });
            const rates = pricing.get().rates;
            const date = new Date(now).toISOString().slice(0, 10);
            const fingerprint = JSON.stringify([parsed?.rev, currentSettings, rates, date, fxRates, observed.email]);
            let snapshot = previous;
            if (!previous || !parsed?.rev || previous.fingerprint !== fingerprint) {
              const { remoteAccountTimeline: _omitTimeline, rev: _omitRev, ...cleanParsed } = parsed || {};
              const payload = {
                ...pricedSession(cleanParsed, rates, currentSettings, date),
                fxRate,
                fxRates,
                ...(observed.email ? { remoteAccountEmail: observed.email } : {})
              };
              if (['running', 'canceling'].includes(payload.progress?.status)) {
                const progress = { ...payload.progress };
                if (Number.isFinite(progress.elapsedMs)) progress.startedAtMs = now - progress.elapsedMs;
                if (Number.isFinite(progress.phaseElapsedMs)) progress.phaseStartedAtMs = now - progress.phaseElapsedMs;
                if (Number.isFinite(progress.silentMs)) progress.silentSinceMs = now - progress.silentMs;
                payload.progress = progress;
              }
              snapshot = { parsed, fingerprint, payload, rev: ++stateRevSeq };
            }
            if (parsed?.rev) {
              sshStateCache.delete(key);
              sshStateCache.set(key, snapshot);
              if (sshStateCache.size > 16) sshStateCache.delete(sshStateCache.keys().next().value);
            }
            reply = request.knownRev === snapshot.rev
              ? { unchanged: true, conversationId: cid, stateRev: snapshot.rev }
              : { ...snapshot.payload, stateRev: snapshot.rev };
          } else {
            const cid = typeof request.conversationId === 'string' ? request.conversationId : '';
            const filesStamp = conversationStateFilesStamp(cid);
            const hasRealFiles = Boolean(filesStamp && filesStamp !== '0:0|0:0|0:0|0:0|0:0|0:0');
            const ex = request.execution && typeof request.execution === 'object' ? request.execution : null;
            const execStamp = ex ? JSON.stringify(ex) : '';
            const rates = pricing.get().rates;
            const date = new Date().toISOString().slice(0, 10);
            const fingerprint = hasRealFiles
              ? JSON.stringify([filesStamp, execStamp, pricingMode, date, fxRates])
              : '';
            const cached = hasRealFiles ? localStateCache.get(cid) : null;
            if (cid) {
              observeExternalWindowContext(target.id, {
                conversationId: cid,
                focused: typeof request.windowFocused === 'boolean' ? request.windowFocused : undefined,
                runningConversationIds: Array.isArray(request.runningConversationIds) ? request.runningConversationIds : undefined,
                subagentParents: (request.subagentParents && typeof request.subagentParents === 'object') ? request.subagentParents : undefined,
                cwd: (typeof request.cwd === 'string' && request.cwd.trim())
                  ? request.cwd.trim()
                  : (cached?.payload?.workspace?.path || '')
              });
            }
            if (cached && cached.fingerprint === fingerprint && cached.rates === rates) {
              const previousSettings = cached.payload.settings;
              // Settings are normalized scalar values. A change needs a new reply revision,
              // even when the priced session itself can be reused.
              const settingsChanged = Object.keys(previousSettings).length !== Object.keys(currentSettings).length ||
                Object.keys(currentSettings).some(key => currentSettings[key] !== previousSettings[key]);
              if (settingsChanged) {
                cached.rev = ++stateRevSeq;
                cached.payload = { ...cached.payload, settings: currentSettings };
              }
              if (request.knownRev === cached.rev) {
                reply = { unchanged: true, conversationId: cid, stateRev: cached.rev };
              } else {
                reply = { ...cached.payload, settings: currentSettings, stateRev: cached.rev, fxRate, fxRates };
              }
            } else {
              const parsed = parseSessionData(cid, { includeSessions: false, strict: true, execution: request.execution });
              if (cid && parsed?.workspace?.path) {
                observeExternalWindowContext(target.id, { conversationId: cid, cwd: parsed.workspace.path });
              }
              const payload = { ...pricedSession(parsed, rates, currentSettings, date), fxRate, fxRates };
              // Local host and renderer share the same wall clock. Anchor the phase once per snapshot.
              if (payload.progress?.status === 'running' && Number.isFinite(payload.progress.phaseElapsedMs)) {
                payload.progress = { ...payload.progress, phaseStartedAtMs: Date.now() - payload.progress.phaseElapsedMs };
              }
              const rev = ++stateRevSeq;
              if (hasRealFiles) {
                localStateCache.delete(cid);
                localStateCache.set(cid, { fingerprint, rates, rev, payload });
                if (localStateCache.size > 16) localStateCache.delete(localStateCache.keys().next().value);
              }
              reply = { ...payload, stateRev: rev };
            }
          }
        }
        else if (request.method === 'subagents.stats') {
          const ids = Array.isArray(request.conversationIds)
            ? [...new Set(request.conversationIds.filter(id => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_~-]{0,127}$/.test(id)))].slice(0, 64)
            : [];
          const rates = pricing.get().rates;
          const pricingMode = settings.get().pricingMode || 'standard';
          const items = {};
          const sshHost = await resolveHost();
          if (!sshHost && client.sshKind === 'ssh') {
            reply = { items };
          } else {
            const remoteSessions = sshHost && ids.length ? (await remote.subagents(sshHost, { conversationIds: ids }))?.sessions || {} : null;
            const appDataDir = getAppDataDir();
            const pricingStamp = remoteSessions ? '' : JSON.stringify([rates, pricingMode, new Date().toISOString().slice(0, 10)]);
            for (const id of ids) {
              try {
                let summary;
                if (remoteSessions) {
                  summary = summarizeSubagentSession(remoteSessions[id], rates, { pricingMode });
                } else {
                  const stamp = conversationStateFilesStamp(id, appDataDir);
                  const cacheKey = appDataDir + '\0' + id;
                  const cached = subagentStatsCache.get(cacheKey);
                  subagentStatsCache.delete(cacheKey);
                  if (cached?.stamp === stamp && cached.pricingStamp === pricingStamp) {
                    summary = cached.summary;
                    subagentStatsCache.set(cacheKey, cached);
                  } else {
                    const parsed = parseSessionData(id, { includeSessions: false, strict: true });
                    summary = summarizeSubagentSession(parsed, rates, { pricingMode });
                    if (summary && stamp !== '0:0|0:0|0:0|0:0|0:0|0:0') {
                      if (subagentStatsCache.size >= 128) subagentStatsCache.delete(subagentStatsCache.keys().next().value);
                      subagentStatsCache.set(cacheKey, { stamp, pricingStamp, summary });
                    }
                  }
                }
                if (summary && (summary.telemetry?.stepCount > 0 || summary.telemetry?.requestCount > 0 || summary.contextWindow?.usedTokens > 0)) {
                  items[id] = summary;
                }
              } catch { /* Skip unreadable or uninitialized subagent. */ }
            }
            reply = { items };
          }
        }
        else if (request.method === 'i18n.pack') reply = {pack:getLocalePack(request.language),custom:loadCustomI18n(dataDir,request.language)};
        else if (request.method === 'customCss.get') {
          const cur = settings.get();
          const css = loadCustomCss(dataDir);
          reply = {
            ok: true,
            css,
            path: customCssPath,
            bytes: Buffer.byteLength(css, 'utf8'),
            maxBytes: CUSTOM_CSS_MAX_BYTES,
            enabled: cur.customCssEnabled === true,
            active: customCssActive(cur),
            revision: customCssRevision
          };
        }
        else if (request.method === 'customCss.set') {
          if (typeof request.css !== 'string') throw new Error('Custom CSS must be a string');
          const saved = saveCustomCss(dataDir, request.css);
          const cur = settings.get();
          customCssStamp = customCssActive(cur) ? customCssFileStamp(customCssPath) : '';
          customCssRevision += 1;
          broadcastCustomCss(saved.css, { settingsObj: cur, revision: customCssRevision });
          reply = {
            ...saved,
            enabled: cur.customCssEnabled === true,
            active: customCssActive(cur),
            revision: customCssRevision
          };
        }
        else if (request.method === 'settings.get') reply = settings.get();
        else if (request.method === 'settings.set') {
          const prevSettings = settings.get();
          const nextPatch = request.settings && typeof request.settings === 'object' ? { ...request.settings } : request.settings;
          if (
            hasTitleSinceSetting &&
            nextPatch &&
            nextPatch.betaSidebarTitleTranslate === true &&
            !prevSettings.betaSidebarTitleTranslate &&
            !(Number(nextPatch.betaSidebarTitleTranslateSince) > 0)
          ) {
            nextPatch.betaSidebarTitleTranslateSince = Date.now();
          }
          reply = await updateComponentSettings(() => settings.set(nextPatch));
          updateChecks.setChannel(reply.updateChannel);
          if (reply.externalSubagents && !prevSettings.externalSubagents) {
            flushExternalActiveContext();
          }
          if (proxySettingsChanged(prevSettings, reply)) {
            resetProxyAutoRelaunchCircuit(dataDir);
          }
          if (!reply.betaThinkingTranslate && (prevSettings.betaThinkingTranslate || request.settings?.betaThinkingTranslate === false)) {
            abortAllBetaMap('translateAborts');
            try { thinkingTranslator.purgeCache(); } catch {}
          } else if (
            (!reply.betaActivityTranslate && (prevSettings.betaActivityTranslate || request.settings?.betaActivityTranslate === false)) ||
            (reply.betaThinkingTrigger === 'manual' && prevSettings.betaThinkingTrigger !== 'manual')
          ) {
            abortAllActivityBatches();
          }
          if (!reply.betaComposerPredict && (prevSettings.betaComposerPredict || request.settings?.betaComposerPredict === false)) {
            abortAllBetaMap('predictAborts');
            try { intentPredictor.clear?.(); } catch {}
          }
          if (!reply.enabled && prevSettings.enabled) {
            abortAllBetaMap('translateAborts');
            abortAllBetaMap('predictAborts');
          }
          syncSwarmLanguage(prevSettings);
          titleRenamer.sync();
          if (reply.currency && reply.currency !== 'USD') triggerFxRefresh({ forceCooldown: true });
        }
        else if (request.method === 'settings.reset') {
          const prevSettings = settings.get();
          reply = await updateComponentSettings(() => settings.reset());
          updateChecks.setChannel(reply.updateChannel);
          if (proxySettingsChanged(prevSettings, reply)) {
            resetProxyAutoRelaunchCircuit(dataDir);
          }
          if (prevSettings.betaThinkingTranslate) {
            abortAllBetaMap('translateAborts');
            try { thinkingTranslator.purgeCache(); } catch {}
          } else if (prevSettings.betaActivityTranslate) {
            abortAllActivityBatches();
          }
          if (prevSettings.betaComposerPredict) {
            abortAllBetaMap('predictAborts');
            try { intentPredictor.clear?.(); } catch {}
          }
          syncSwarmLanguage(prevSettings);
          titleRenamer.sync();
        }
        else if (request.method === 'settings.export') {
          reply = exportSettingsPayload(settings.get(), { pluginVersion });
        }
        else if (request.method === 'settings.import') {
          const prevSettings = settings.get();
          const sanitized = sanitizeImportedSettings(request.payload);
          const nextSettings = await updateComponentSettings(() => settings.set(sanitized.patch));
          updateChecks.setChannel(nextSettings.updateChannel);
          if (proxySettingsChanged(prevSettings, nextSettings)) {
            resetProxyAutoRelaunchCircuit(dataDir);
          }
          syncSwarmLanguage(prevSettings);
          titleRenamer.sync();
          if (nextSettings.currency && nextSettings.currency !== 'USD') triggerFxRefresh({ forceCooldown: true });
          reply = {
            settings: nextSettings,
            appliedCount: sanitized.appliedCount,
            importedKeys: sanitized.importedKeys,
            skippedKeys: sanitized.skippedKeys,
            strippedProxyAuth: sanitized.strippedProxyAuth
          };
        }
        else if (request.method === 'dashboard') {
          const sshHost = await resolveHost();
          if (!sshHost && client.sshKind === 'ssh') throw new Error('正在识别 SSH 远端主机，请稍候重试');
          const activeEmail = typeof request.accountKey === 'string' ? request.accountKey.trim().toLowerCase() : '';
          if (!sshHost && activeEmail && accounts.canRecordQuota(activeEmail, { multiAccountEnabled: settings.get().multiAccount })) {
            quota.recordAccount(activeEmail, Date.now(), { knownAccountCount: knownAccountCount() });
          }
          triggerFxRefresh();
          const force = request.force === true;
          if (!sshHost && force && settings.get().syncEnabled) {
            await usageSync.refreshPeers({ peerReadTimeoutMs: 1500 }).catch(() => {});
          }
          const data = sshHost
            ? await remote.dashboard(sshHost, { force })
            : usageSync.mergedDashboard({
                force,
                activeEmail,
                multiAccount: Boolean(settings.get().multiAccount),
                knownAccountCount: knownAccountCount()
              });
          const remoteAcctOpts = sshHost
            ? {
                remoteAccount: data?.remoteAccount || null,
                remoteAccountTimeline: Array.isArray(data?.remoteAccountTimeline) ? data.remoteAccountTimeline : null,
                now: Date.now()
              }
            : null;
          if (sshHost) {
            sshAccounts.observe(sshHost, {
              ...remoteAcctOpts,
              windowEmail: activeEmail,
              windowStartedAtMs: request.windowStartedAtMs,
              requests: data?.requests || null
            });
          }
          const prices=pricing.get();
          const currentDashSettings = settings.get();
          const pricingMode = currentDashSettings.pricingMode || 'standard';
          const goAppDataDir = env.AGY_KIT_APP_DATA_DIR || join(resolvedHome, '.gemini', 'antigravity');
          const goCyclePath = join(dataDir, 'opencode-go-cycle.json');
          const goBillingDay = currentDashSettings.openCodeGoBillingDay ?? null;
          let goCycleBaseline = null;
          if (!sshHost) {
            try {
              if (existsSync(goCyclePath)) goCycleBaseline = JSON.parse(readFileSync(goCyclePath, 'utf8'));
            } catch { goCycleBaseline = null; }
            const resolvedCycle = resolveBillingCycle(new Date(), goBillingDay);
            if (resolvedCycle.cycleKey && (!goCycleBaseline || goCycleBaseline.cycleKey !== resolvedCycle.cycleKey)) {
              if (goCycleBaseline?.cycleKey) {
                goCycleBaseline = createCycleBaselineSnapshot(goAppDataDir, resolvedCycle.cycleKey, new Date());
                try { await atomicWriteFile(goCyclePath, JSON.stringify(goCycleBaseline, null, 2)); } catch {}
              }
            }
          }
          const openCodeGoQuota = sshHost ? null : buildOpenCodeGoQuotaSnapshot({
            appDataDir: goAppDataDir,
            rates: prices.rates,
            opencodeLimits: prices.opencodeLimits || [],
            plan: currentDashSettings.openCodeGoPlan,
            pricingMode,
            checkedAt: prices.checkedAt || null,
            billingDay: goBillingDay,
            cycleBaseline: goCycleBaseline
          });
          const annotate = item => {
            if (sshHost) {
              const resolved = sshAccounts.resolveRequestEmail(sshHost, item);
              return resolved ? { ...item, accountEmail: resolved } : item;
            }
            return !item?.isRemotePeer ? { ...item, accountEmail: item.accountEmail || quota.emailAt(item.timestampMs) } : item;
          };
          const requests = data.requests.map(r => ({ ...annotate(r), costUsd: estimateCost(r, prices.rates, { pricingMode }) }));
          const resolvedActiveEmail = sshHost
            ? sshAccounts.activeEmail(sshHost)
            : activeEmail;
          const accountEmails = sshHost
            ? [...new Set([...sshAccounts.accounts(sshHost), ...requests.map(r => r.accountEmail).filter(Boolean)])]
            : [...new Set([...quota.accounts(), ...requests.map(r => r.accountEmail).filter(Boolean)])];
          const { remoteAccountTimeline: _omitRemoteTimeline, ...cleanData } = data || {};
          const dashFxRates = readFxRates();
          reply={
            ...cleanData,
            isRemoteSsh: Boolean(sshHost),
            fxRate: dashFxRates.CNY,
            fxRates: dashFxRates,
            pricing:{...prices,mode:pricingMode},
            ...(openCodeGoQuota ? { openCodeGoQuota } : {}),
            quotaSamples:(sshHost ? sshQuotaFor(sshHost) : quota).samples(resolvedActiveEmail),
            accountEmails,
            activeAccountEmail:resolvedActiveEmail,
            devices: data.devices || [],
            localDevice: data.localDevice || null,
            syncStatus: data.syncStatus || null,
            requests,
            errors:(data.errors||[]).map(annotate)
          };
        }
        else if (request.method === 'sessions.search') {
          if (!settings.get().sessionSearch) throw new Error('会话全文搜索功能已关闭');
          const sshHost = await resolveHost();
          if (!sshHost && client.sshKind === 'ssh') throw new Error('正在识别 SSH 远端主机，请稍候重试');
          const searchParams = {
            query: typeof request.query === 'string' ? request.query : '',
            scope: request.scope,
            conversationIds: Array.isArray(request.conversationIds) ? request.conversationIds : undefined,
            excludeIds: Array.isArray(request.excludeIds) ? request.excludeIds : undefined,
            maxResults: request.maxResults
          };
          reply = sshHost
            ? await remote.search(sshHost, searchParams)
            : await searchTranscriptsAsync(searchParams.query, searchParams);
        }
        else if (request.method === 'update.check') {
          const started = updateChecks.setChannel(updateChannel);
          reply = await checkForUpdates({ currentVersion: pluginVersion, language: currentSettings.language, channel: updateChannel, home: resolvedHome });
          const active = updateChecks.setChannel(settings.get().updateChannel);
          if (started === active) updateChecks.recordResult(reply, { currentVersion: pluginVersion, channel: updateChannel, clientVersion: request.clientVersion });
          else reply = updateChecks.snapshot(pluginVersion, active.channel);
        }
        else if (request.method === 'update.autoCheck') {
          reply = await updateChecks.autoCheck({
            currentVersion: pluginVersion,
            clientVersion: typeof request.clientVersion === 'string' ? request.clientVersion : '',
            force: request.force === true,
            autoEnabled: currentSettings.autoCheckUpdates !== false,
            channel: updateChannel
          });
        }
        else if (request.method === 'update.localizeNotes') {
          const lang = typeof request.language === 'string' && request.language ? request.language : settings.get().language;
          reply = await updateChecks.localizeNotes({ version: request.version, language: lang, channel: updateChannel, home: resolvedHome });
        }
        else if (request.method === 'update.dismiss') {
          reply = updateChecks.dismiss(typeof request.version === 'string' ? request.version : '', pluginVersion, updateChannel);
        }
        else if (request.method === 'update.install') {
          const started = updateChecks.setChannel(updateChannel);
          try {
            reply = await installUpdate({ currentVersion: pluginVersion, expectedVersion: request.version, channel: updateChannel, home: resolvedHome });
          } catch (err) {
            if (err?.code === 'VERSION_CHANGED' && err.latestRelease) {
              const active = updateChecks.setChannel(settings.get().updateChannel);
              const latest = started === active ? err.latestRelease : updateChecks.snapshot(pluginVersion, active.channel);
              if (started === active) updateChecks.recordResult(latest, {
                currentVersion: pluginVersion,
                clientVersion: typeof request.clientVersion === 'string' ? request.clientVersion : '',
                channel: updateChannel
              });
              reply = { ok: false, status: 'failed', code: 'VERSION_CHANGED', latest, error: err.message };
            } else {
              throw err;
            }
          }
        }
        else if (request.method === 'update.status') {
          const st = updateStatus(resolvedHome, pluginVersion);
          reply = (st?.error || st?.status === 'failed' || st?.status === 'rolled-back')
            ? { ok: false, ...st }
            : st;
        }
        else if (request.method === 'pricing.refresh') {
          reply = await pricing.refresh();
          triggerFxRefresh({ force: true });
        }
        else if (request.method === 'pricing.setOverride') {
          reply = pricing.setOverride(request.model, request.input, request.output);
        }
        else if (request.method === 'pricing.resetOverride') {
          reply = pricing.resetOverride(request.model);
        }
        else if (request.method === 'opencodeGo.resetCycle') {
          const curSettings = settings.get();
          const goAppDataDir = env.AGY_KIT_APP_DATA_DIR || join(resolvedHome, '.gemini', 'antigravity');
          const resolvedCycle = resolveBillingCycle(new Date(), curSettings.openCodeGoBillingDay ?? null);
          const snapshot = createCycleBaselineSnapshot(goAppDataDir, resolvedCycle.cycleKey || 'manual', new Date());
          await atomicWriteFile(join(dataDir, 'opencode-go-cycle.json'), JSON.stringify(snapshot, null, 2));
          reply = { ok: true, cycleKey: snapshot.cycleKey, capturedAt: snapshot.capturedAt };
        }
        else if (request.method === 'models.list') {
          const goAppDataDir = env.AGY_KIT_APP_DATA_DIR || join(resolvedHome, '.gemini', 'antigravity');
          const result = listCustomModelsWithUsage({ env, appDataDir: goAppDataDir });
          reply = { ok: true, models: result.models, ledgerPresent: result.ledgerPresent };
        }
        else if (request.method === 'models.toggle') {
          const goAppDataDir = env.AGY_KIT_APP_DATA_DIR || join(resolvedHome, '.gemini', 'antigravity');
          const targetId = typeof request.id === 'string' ? request.id.trim() : '';
          const enabled = typeof request.enabled === 'boolean' ? request.enabled : undefined;
          const model = toggleCustomModel(targetId, enabled, { env });
          const result = listCustomModelsWithUsage({ env, appDataDir: goAppDataDir });
          reply = { ok: true, model, models: result.models, ledgerPresent: result.ledgerPresent };
        }
        else if (request.method === 'models.test') {
          const input = request.model && typeof request.model === 'object' && !Array.isArray(request.model)
            ? request.model
            : {
                id: typeof request.id === 'string' ? request.id.trim() : '',
                apiFormat: request.apiFormat,
                apiUrl: request.apiUrl,
                modelId: request.modelId,
                apiKey: request.apiKey,
              };
          reply = await testCustomModel(input, { env });
        }
        else if (request.method === 'models.save') {
          const goAppDataDir = env.AGY_KIT_APP_DATA_DIR || join(resolvedHome, '.gemini', 'antigravity');
          const input = request.model && typeof request.model === 'object' && !Array.isArray(request.model)
            ? request.model
            : request;
          const model = upsertCustomModel(input, { env });
          const result = listCustomModelsWithUsage({ env, appDataDir: goAppDataDir });
          reply = { ok: true, model, models: result.models, ledgerPresent: result.ledgerPresent };
        }
        else if (request.method === 'models.delete') {
          const goAppDataDir = env.AGY_KIT_APP_DATA_DIR || join(resolvedHome, '.gemini', 'antigravity');
          const targetId = typeof request.id === 'string' ? request.id.trim() : '';
          const removed = deleteCustomModel(targetId, { env });
          const result = listCustomModelsWithUsage({ env, appDataDir: goAppDataDir });
          reply = { ...removed, models: result.models, ledgerPresent: result.ledgerPresent };
        }
        else if (request.method === 'quota.observe') {
          const currentSettings = settings.get();
          const multiAccountEnabled = Boolean(currentSettings.multiAccount);
          const accountKey = typeof request.accountKey === 'string' ? request.accountKey.trim().toLowerCase() : '';
          const sshHost = await resolveHost();
          if (sshHost || client.sshKind === 'ssh') {
            const canRecord = Boolean(sshHost && sshHostAccounts.canRecordQuota(sshHost, accountKey, { multiAccountEnabled }));
            if (!sshHost || (multiAccountEnabled && !canRecord)) {
              reply = { estimates: [], skipped: true };
            } else {
              const remoteDash = await remote.dashboard(sshHost, { force: request.force === true });
              const remoteRequests = Array.isArray(remoteDash?.requests) ? remoteDash.requests : [];
              const now = Date.now();
              const remoteAccountContext = {
                remoteAccount: remoteDash?.remoteAccount,
                remoteAccountTimeline: remoteDash?.remoteAccountTimeline,
                now
              };
              const observation = sshAccounts.observe(sshHost, { ...remoteAccountContext, windowEmail: accountKey, windowStartedAtMs: request.windowStartedAtMs, requests: remoteRequests });
              const quotaEmail = observation.email;
              if (accountKey && accountKey !== quotaEmail) {
                reply = { estimates: [], skipped: true };
              } else {
                reply = sshQuotaFor(sshHost).observe(
                  request.groups,
                  remoteRequests,
                  pricing.get().rates,
                  now,
                  quotaEmail,
                  {
                    resolveAccountEmail: item => sshAccounts.resolveRequestEmail(sshHost, item),
                    pricingMode: currentSettings.pricingMode || 'standard',
                    sharedQuotaPool: Boolean(currentSettings.syncSharedQuotaPool)
                  }
                );
              }
            }
          } else {
            const canRecord = accounts.canRecordQuota(accountKey, { multiAccountEnabled });
            if (multiAccountEnabled && !canRecord) {
              reply = { estimates: [], skipped: true };
            } else {
              reply = quota.observe(
                request.groups,
                usageSync.mergedDashboard({
                  maxAgeMs: request.force === true ? 0 : 5000,
                  activeEmail: accountKey,
                  multiAccount: multiAccountEnabled,
                  knownAccountCount: knownAccountCount()
                }).requests,
                pricing.get().rates,
                Date.now(),
                canRecord ? accountKey : '',
                {
                  knownAccountCount: knownAccountCount(),
                  pricingMode: currentSettings.pricingMode || 'standard',
                  sharedQuotaPool: Boolean(currentSettings.syncSharedQuotaPool)
                }
              );
            }
          }
        }
        else if (typeof request.method === 'string' && request.method.startsWith('accounts.')) {
          if (!settings.get().multiAccount) throw new Error('多账号切换未启用');
          let sshHost = '';
          let routingError = '正在识别 SSH 远端主机，请稍候重试';
          try {
            sshHost = await resolveHost();
          } catch (error) {
            if (!client.sshHost && client.sshKind !== 'ssh') throw error;
            routingError = error.message;
          }
          if (sshHost) {
            if (request.method === 'accounts.list') reply = await sshHostAccounts.list(sshHost);
            else if (request.method === 'accounts.syncActive') reply = await sshHostAccounts.syncActive(sshHost, request.snapshot, { windowStartedAtMs: request.windowStartedAtMs });
            else if (request.method === 'accounts.prepareAdd') reply = await sshHostAccounts.prepareAdd(sshHost, { pendingAlias: request.pendingAlias });
            else if (request.method === 'accounts.completeAdd') {
              reply = await sshHostAccounts.completeAdd(sshHost, {
                email: request.email,
                prevEmail: request.prevEmail,
                prevCredHash: request.prevCredHash,
                prevRefreshHash: request.prevRefreshHash,
                triggerRelaunch: request.relaunch !== false
              });
            }
            else if (request.method === 'accounts.switch') {
              reply = await sshHostAccounts.switchAccount(sshHost, request.accountId, {
                auto: request.auto === true,
                triggerRelaunch: request.relaunch !== false,
                canAutoSwitch: scopes => canAutoSwitchSsh(sshHost, scopes)
              });
            }
            else if (request.method === 'accounts.rename') reply = await sshHostAccounts.renameAccount(sshHost, request.accountId, request.alias);
            else if (request.method === 'accounts.setDisabled') reply = await sshHostAccounts.setDisabled(sshHost, request.accountId, request.disabled);
            else if (request.method === 'accounts.reorder') reply = await sshHostAccounts.reorderAccounts(sshHost, request.orderedIds);
            else if (request.method === 'accounts.refreshCredentials') reply = await sshHostAccounts.refreshCredentials(sshHost, { accountId: request.accountId || '' });
            else if (request.method === 'accounts.refreshLocalQuotas') reply = await sshHostAccounts.refreshLocalQuotas(sshHost, { accountId: request.accountId || '' });
            else if (request.method === 'accounts.remove') reply = await sshHostAccounts.removeAccount(sshHost, request.accountId);
            else if (request.method === 'accounts.autoSwitchCandidate') reply = await sshHostAccounts.pickAutoSwitch(sshHost, request.depletedGroupKey, {
              activeModel: typeof request.activeModel === 'string' ? request.activeModel : '',
              autoSwitchQuotaGroup: AUTO_SWITCH_QUOTA_GROUPS.includes(request.autoSwitchQuotaGroup) ? request.autoSwitchQuotaGroup : (settings.get().autoSwitchQuotaGroup || 'any'),
              canAutoSwitch: scopes => canAutoSwitchSsh(sshHost, scopes)
            });
            else throw new Error('不支持的操作');
          } else if (client.sshHost || client.sshKind === 'ssh') {
            if (request.method === 'accounts.list' || request.method === 'accounts.syncActive') {
              reply = { isRemoteSsh: true, sshHost: client.sshHost || '', sshManaged: false, activeId: '', accounts: [], vaultSupported: false, vaultReason: routingError };
            } else if (request.method === 'accounts.autoSwitchCandidate') {
              reply = { candidate: null, candidates: [], cooldownRemainingMs: 0, isRemoteSsh: true, sshHost: '', sshManaged: false };
            } else {
              throw new Error(routingError);
            }
          }
          else if (request.method === 'accounts.list') reply = await (accounts.listAsync?.() ?? accounts.list());
          else if (request.method === 'accounts.syncActive') {
            reply = await runSwitchExclusive(async () => {
              const synced = await (accounts.syncActiveAsync?.(request.snapshot) ?? accounts.syncActive(request.snapshot));
              if (synced?.canRecordQuota && synced.confirmedQuotaEmail) {
                quota.recordAccount(synced.confirmedQuotaEmail, Date.now(), { knownAccountCount: synced.accounts?.length || knownAccountCount() });
              }
              return synced;
            });
          }
          else if (request.method === 'accounts.prepareAdd') reply = await runSwitchExclusive(() => accounts.prepareAdd({ pendingAlias: request.pendingAlias }), { waitForRelaunch: true });
          else if (request.method === 'accounts.completeAdd') {
            reply = await runSwitchExclusive(() => accounts.completeAdd({
              email: request.email,
              prevEmail: request.prevEmail,
              prevCredHash: request.prevCredHash,
              prevRefreshHash: request.prevRefreshHash,
              triggerRelaunch: request.relaunch !== false
            }), { switchRequest: true });
          }
          else if (request.method === 'accounts.switch') {
            reply = await runSwitchExclusive(() => accounts.switchAccount(request.accountId, { auto: request.auto === true, triggerRelaunch: request.relaunch !== false }), { switchRequest: true });
          }
          else if (request.method === 'accounts.rename') reply = await runSwitchExclusive(() => accounts.renameAccount(request.accountId, request.alias));
          else if (request.method === 'accounts.setDisabled') reply = await runSwitchExclusive(() => accounts.setDisabled(request.accountId, request.disabled));
          else if (request.method === 'accounts.reorder') reply = await runSwitchExclusive(() => accounts.reorderAccounts(request.orderedIds));
          else if (request.method === 'accounts.refreshCredentials') reply = await runSwitchExclusive(() => {
            const opts = { accountId: request.accountId || '' };
            return accounts.refreshCredentialsAsync?.(opts) ?? accounts.refreshCredentials(opts);
          });
          else if (request.method === 'accounts.refreshLocalQuotas') reply = await runSwitchExclusive(() => accounts.refreshLocalQuotas({ accountId: request.accountId || '' }));
          else if (request.method === 'accounts.remove') reply = await runSwitchExclusive(() => accounts.removeAccount(request.accountId));
          else if (request.method === 'accounts.autoSwitchCandidate') reply = accounts.pickAutoSwitch(request.depletedGroupKey, {
            activeModel: typeof request.activeModel === 'string' ? request.activeModel : '',
            autoSwitchQuotaGroup: AUTO_SWITCH_QUOTA_GROUPS.includes(request.autoSwitchQuotaGroup) ? request.autoSwitchQuotaGroup : (settings.get().autoSwitchQuotaGroup || 'any')
          });
          else throw new Error('不支持的操作');
        }
        else if (request.method === 'proxy.status') {
          const remoteSsh = isRemoteSshEnvironment() || isSshWindow();
          reply = {
            ...inspectProxyRuntime(settings.get(), process.env),
            isRemoteSsh: remoteSsh,
            canRelaunch: !remoteSsh,
            relaunching: Date.now() < relaunchPendingUntil,
            autoRelaunchState: inspectProxyAutoRelaunchState(dataDir)
          };
        }
        else if (request.method === 'proxy.detect') {
          if (isRemoteSshEnvironment() || isSshWindow()) {
            reply = { ok: false, code: 'SSH_UNSUPPORTED' };
          } else {
            reply = await runDetectLocalProxies();
          }
        }
        else if (request.method === 'proxy.test') {
          const targetUrl = typeof request.proxyUrl === 'string' ? request.proxyUrl : settings.get().proxyUrl;
          const probed = await probeProxyConnectivity(targetUrl);
          reply = { ok: probed.ok, reachable: probed.reachable, tunnelOk: probed.tunnelOk, latencyMs: probed.latencyMs, statusCode: probed.statusCode, url: probed.url, message: probed.error || '' };
        }
        else if (request.method === 'proxy.relaunch') {
          if (isRemoteSshEnvironment()) throw new Error('SSH 远端模式不支持重启本地客户端');
          const current = settings.get();
          if (current.proxyEnabled && current.proxyUrl && request.force !== true) {
            const portCheck = await checkProxyPortOpen(current.proxyUrl, 900);
            if (!portCheck.ok) {
              reply = { ok: false, portUnreachable: true, message: portCheck.error, host: portCheck.host, port: portCheck.port };
            } else {
              resetProxyAutoRelaunchCircuit(dataDir);
              const res = await triggerRelaunch();
              reply = {
                ok: Boolean(res.scheduled),
                relaunching: Boolean(res.scheduled),
                manualRestartRequired: Boolean(res.manualRestartRequired),
                reason: res.reason || '',
                manualCommand: res.manualCommand || '',
                proxyActive: Boolean(res.proxyActive)
              };
            }
          } else {
            resetProxyAutoRelaunchCircuit(dataDir);
            const res = await triggerRelaunch();
            reply = {
              ok: Boolean(res.scheduled),
              relaunching: Boolean(res.scheduled),
              manualRestartRequired: Boolean(res.manualRestartRequired),
              reason: res.reason || '',
              manualCommand: res.manualCommand || '',
              proxyActive: Boolean(res.proxyActive)
            };
          }
        }
        else if (request.method === 'launcher.macStatus') {
          reply = macInspect({ home: resolvedHome, dataDir, pluginDir, platform });
        }
        else if (request.method === 'launcher.macCreate') {
          reply = macCreate({ home: resolvedHome, dataDir, pluginDir, nodePath: process.execPath, platform });
        }
        else if (request.method === 'launcher.macRemove') {
          reply = macRemove({ home: resolvedHome, dataDir, platform });
        }
        else if (request.method === 'launcher.macReveal') {
          reply = macReveal({ home: resolvedHome, platform });
        }
        else if (request.method === 'launcher.windowsDirectStatus') {
          reply = winInspect({ platform, home: resolvedHome, env, dataDir, pluginDir });
        }
        else if (request.method === 'launcher.windowsDirectCreate') {
          reply = winCreate({ platform, home: resolvedHome, env, dataDir, pluginDir });
        }
        else if (request.method === 'launcher.windowsDirectRemove') {
          reply = winRemove({ platform, home: resolvedHome, env, dataDir });
        }
        else if (request.method === 'launcher.windowsDirectReveal') {
          reply = winReveal({ platform, home: resolvedHome, env, dataDir });
        }
        else if (typeof request.method === 'string' && request.method.startsWith('file.')) {
          if (pasteBinding) {
            if (currentSettings.pasteCollapse !== true) throw new Error('长文本粘贴已关闭');
          } else if (!currentSettings.fileContextMenu) throw new Error('文件右键菜单已关闭');
          if (!client.probeResolved) {
            await probeHost(contextId).catch(() => undefined);
            if (!client.probeResolved || !contexts.has(contextId)) throw new Error('正在识别文件所在的窗口，请稍候重试');
          }
          const remoteFiles = isSshWindow() || isRemoteSshEnvironment({ platform, env, wsl });
          switch (request.method) {
            case 'file.savePastedText': {
              if (remoteFiles) throw new Error('SSH 窗口不支持保存本地粘贴文本');
              const { base64 } = request;
              // The final sextet must have zero padding bits when '=' is present.
              if (typeof base64 !== 'string' || !base64.length || base64.length > PASTE_BASE64_MAX_LENGTH ||
                  base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64) ||
                  (base64.endsWith('=') && !/(?:[AQgw]==|[AEIMQUYcgkosw048]=)$/.test(base64))) {
                throw new Error('粘贴文本内容无效或超过 32 MiB');
              }
              const bytes = Buffer.from(base64, 'base64');
              if (!bytes.length || bytes.length > PASTE_FILE_MAX_BYTES) {
                throw new Error('粘贴文本内容无效或超过 32 MiB');
              }
              const dir = join(dataDir, 'pasted-text');
              const name = `pasted-${randomUUID()}.txt`;
              const path = resolve(dir, name);
              // Serialize writes and pruning so overlapping requests see the same directory budget.
              const save = pasteSaveTail.then(async () => {
                await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
                if (!(await fsp.lstat(dir)).isDirectory()) throw new Error('粘贴文本目录无效');
                await fsp.writeFile(path, bytes, { flag: 'wx', mode: 0o600 });
                await prunePastedTextFiles(dir, name, bytes.length);
              });
              pasteSaveTail = save.catch(() => {});
              await save;
              reply = { mode: 'mention', kind: 'file', uri: pathToFileURL(path).href, path, name };
              break;
            }
            case 'file.openWithList':
              reply = remoteFiles ? { ok: true, sshUnsupported: true, apps: [] } : { ok: true, apps: listOpenWithApps() };
              break;
            case 'file.path':
              reply = { ok: true, path: remoteFiles ? resolveRemotePosixPath(request.uri) : await resolveVerifiedLocalFilePath(request.uri) };
              break;
            case 'file.attach': {
              if (!remoteFiles) {
                reply = await readLocalFileForAttach(request.uri);
                break;
              }
              const remotePath = resolveRemotePosixPath(request.uri);
              const name = remotePath.split('/').filter(Boolean).pop() || remotePath;
              const isDirectory = Boolean(request.isDirectory);
              reply = { ok: true, mode: 'mention', kind: isDirectory ? 'directory' : 'file', uri: String(request.uri || '').trim(), path: remotePath, name, isDirectory };
              break;
            }
            default:
              if (remoteFiles) throw new Error('SSH 远端文件暂不支持在本地直接打开，请使用“复制路径”');
              if (request.method === 'file.open') reply = await openLocalFile(request.uri, { action: 'open' });
              else if (request.method === 'file.reveal') reply = await openLocalFile(request.uri, { action: 'reveal' });
              else if (request.method === 'file.copy') reply = await copyLocalFile(request.uri);
              else if (request.method === 'file.openWith') {
                reply = await openFileWithApp(request.uri, request.appId, {
                  line: request.line ?? null,
                  column: request.column ?? null
                });
              } else throw new Error('不支持的操作');
          }
        }
        else if (request.method === 'sync.status') {
          if (isSshWindow()) throw new Error('Multi-device sync configuration is not supported in remote SSH windows');
          reply = await usageSync.status({ peerReadTimeoutMs: 3000 });
        }
        else if (request.method === 'sync.run') {
          if (isSshWindow()) throw new Error('Multi-device sync configuration is not supported in remote SSH windows');
          const syncSettings = settings.get();
          reply = await usageSync.syncNow({
            activeEmail: typeof request.accountKey === 'string' ? request.accountKey.trim().toLowerCase() : '',
            forceSsh: request.forceSsh !== false,
            forceDashboard: true,
            multiAccount: Boolean(syncSettings.multiAccount),
            knownAccountCount: knownAccountCount()
          });
        }
        else if (request.method === 'beta.ensureLoaded') {
          const betaPath = join(dirname(scriptPath), 'native-beta-ai.js');
          const betaCode = readFileSync(betaPath, 'utf8');
          const betaStamp = createHash('sha256').update(betaCode).digest('hex').slice(0, 12);
          const evalRes = await client.send('Runtime.evaluate', {
            expression: `if(globalThis.__agyBetaAi&&globalThis.__agyBetaAi.__stamp!==${JSON.stringify(betaStamp)})delete globalThis.__agyBetaAi;\nif(!globalThis.__agyBetaAi){\n${betaCode}\nif(globalThis.__agyBetaAi)globalThis.__agyBetaAi.__stamp=${JSON.stringify(betaStamp)};\n}true;`,
            contextId: event.params.executionContextId,
            returnByValue: true
          });
          if (evalRes?.exceptionDetails) {
            throw new Error(evalRes.exceptionDetails.exception?.description || evalRes.exceptionDetails.text || '加载 Beta 模块失败');
          }
          reply = { ok: true };
        }
        else if (request.method === 'beta.providersList') {
          reply = { ok: true, providers: aiProviders.list() };
        }
        else if (request.method === 'beta.providerSave') {
          const input = request.provider && typeof request.provider === 'object' && !Array.isArray(request.provider)
            ? request.provider
            : { ...request, id: typeof request.providerId === 'string' ? request.providerId : '' };
          const saved = aiProviders.upsert(input);
          if (saved.ok) titleRenamer.sync();
          reply = saved.ok
            ? { ok: true, provider: saved.provider, providers: saved.providers }
            : { ok: false, code: saved.code, error: saved.error };
        }
        else if (request.method === 'beta.providerDelete') {
          const targetId = typeof request.providerId === 'string'
            ? request.providerId.trim()
            : (typeof request.id === 'string' ? request.id.trim() : '');
          const removedRes = aiProviders.remove(targetId);
          let currentSettings = settings.get();
          if (removedRes.removed && targetId) {
            const prefix = `${targetId}::`;
            const patch = {};
            for (const key of ['betaAiModel', 'betaAiTranslateModel', 'betaAiPredictModel', 'externalWorkerTarget']) {
              if (typeof currentSettings[key] === 'string' && currentSettings[key].startsWith(prefix)) {
                patch[key] = '';
              }
            }
            if (Object.keys(patch).length > 0) {
              currentSettings = settings.set(patch);
            }
          }
          titleRenamer.sync();
          reply = {
            ok: true,
            removed: Boolean(removedRes.removed),
            providers: removedRes.providers,
            settings: currentSettings
          };
        }
        else if (request.method === 'external.workers.list') {
          const conversationId = typeof request.conversationId === 'string' ? request.conversationId.trim() : '';
          reply = await externalAgent.listWorkers({
            forceCodexCatalog: Boolean(request.forceCodexCatalog),
            ...(conversationId ? { conversationId } : {}),
            ...(request.includeUnscoped === true ? { includeUnscoped: true } : {})
          });
        }
        else if (request.method === 'codexQuota.read') {
          const allowed = () => !isSshWindow() && !isRemoteSshEnvironment({ platform, env, wsl }) && codexQuotaEnabled();
          const codexQuota = allowed() ? await readCodexQuota({ force: request.force === true }) : null;
          reply = { codexQuota: allowed() ? codexQuota : null };
        }
        else if (request.method === 'external.workers.status') {
          const sessionId = typeof request.sessionId === 'string' ? request.sessionId.trim() : '';
          const conversationId = typeof request.conversationId === 'string' ? request.conversationId.trim() : '';
          if (conversationId && !isSshWindow()) {
            observeExternalWindowContext(target.id, { conversationId });
          }
          const statusOpts = {};
          if (sessionId) statusOpts.sessionId = sessionId;
          if (conversationId) statusOpts.conversationId = conversationId;
          if (request.includeUnscoped === true) statusOpts.includeUnscoped = true;
          reply = externalAgent.getWorkerStatus(statusOpts);
          if (!isSshWindow() && codexQuotaEnabled() && !isRemoteSshEnvironment({ platform, env, wsl })) {
            observeCodexWorkerCompletion(reply?.recent);
          }
        }
        else if (request.method === 'external.workers.detail') {
          const sessionId = typeof request.sessionId === 'string' ? request.sessionId.trim() : '';
          reply = externalAgent.getSessionDetail({ sessionId });
        }
        else if (request.method === 'external.workers.send') {
          const sessionId = typeof request.sessionId === 'string' ? request.sessionId.trim() : '';
          const prompt = typeof request.prompt === 'string' ? request.prompt.trim() : '';
          if (!sessionId) {
            reply = { ok: false, code: 'invalid-session', error: 'sessionId is required' };
          } else if (!prompt) {
            reply = { ok: false, code: 'invalid-prompt', error: 'prompt is required' };
          } else {
            try {
              let settled = false;
              let timer = null;
              const runPromise = Promise.resolve(externalAgent.continueWorker({ sessionId, prompt }));
              const handledRun = runPromise.then(
                res => ({ kind: 'resolved', res }),
                err => ({ kind: 'rejected', err })
              );
              // Keep background failures observed so unhandledRejection never fires.
              void handledRun.then(outcome => {
                if (!settled) return;
                if (outcome.kind === 'rejected') {
                  try { externalAgent.markSessionError?.({ sessionId, error: outcome.err?.message || 'Subagent execution failed' }); } catch {}
                }
              });
              const raceOutcome = await Promise.race([
                handledRun,
                new Promise(resolve => {
                  timer = setTimeout(() => resolve({ kind: 'running' }), 20);
                  timer.unref?.();
                })
              ]);
              if (timer) { clearTimeout(timer); timer = null; }
              settled = true;
              if (raceOutcome.kind === 'running') {
                reply = { ok: true, started: true, sessionId };
              } else if (raceOutcome.kind === 'rejected') {
                const err = raceOutcome.err;
                reply = { ok: false, code: err?.code || 'worker-send-failed', error: err?.message || 'Failed to send message to subagent' };
              } else if (raceOutcome.res && raceOutcome.res.ok === false) {
                reply = raceOutcome.res;
              } else {
                reply = { ...(raceOutcome.res && typeof raceOutcome.res === 'object' ? raceOutcome.res : {}), ok: true, started: true, sessionId };
              }
            } catch (err) {
              reply = { ok: false, code: err?.code || 'worker-send-failed', error: err?.message || 'Failed to send message to subagent' };
            }
          }
        }
        else if (request.method === 'external.workers.abort') {
          const sessionId = typeof request.sessionId === 'string' ? request.sessionId.trim() : '';
          reply = externalAgent.abortWorker({ sessionId });
        }
        else if (request.method === 'external.workers.clear') {
          const conversationId = typeof request.conversationId === 'string' ? request.conversationId.trim() : '';
          reply = typeof externalAgent.clearRecentWorkers === 'function'
            ? (conversationId ? externalAgent.clearRecentWorkers({ conversationId }) : externalAgent.clearRecentWorkers())
            : { ok: true, cleared: 0 };
        }
        else if (request.method === 'external.workers.delete') {
          const sessionId = typeof request.sessionId === 'string' ? request.sessionId.trim() : '';
          reply = typeof externalAgent.deleteSession === 'function'
            ? externalAgent.deleteSession({ sessionId })
            : { ok: false, code: 'unsupported', error: 'deleteSession is unavailable' };
        }
        else if (request.method === 'beta.aiListModels') {
          const resolved = resolveProviderEndpoint(request);
          if (!resolved.ok) {
            reply = { ok: false, models: [], code: resolved.code, error: resolved.error };
          } else {
            const listed = await aiProvider.listModels({
              protocol: resolved.protocol,
              provider: resolved.protocol,
              baseUrl: resolved.baseUrl,
              apiKey: resolved.apiKey,
              home: resolvedHome,
              env
            });
            reply = {
              ok: Boolean(listed?.ok),
              models: Array.isArray(listed?.models) ? listed.models : [],
              ...(listed?.ok ? {} : { code: listed?.code, error: redactSecret(listed?.error || '获取模型列表失败', resolved.apiKey) })
            };
          }
        }
        else if (request.method === 'beta.aiTest') {
          const rawModel = typeof request.model === 'string' ? request.model.trim() : '';
          const useModelRef = !request.providerId && !request.protocol && !request.provider && rawModel.includes('::');
          const resolved = useModelRef ? resolveModelConfig(rawModel) : resolveProviderEndpoint(request);
          if (!resolved.ok) {
            reply = { ok: false, latencyMs: 0, model: '', code: resolved.code, error: resolved.error };
          } else {
            const targetModel = useModelRef ? resolved.model : rawModel;
            const tested = await aiProvider.testConnection({
              protocol: resolved.protocol,
              provider: resolved.protocol,
              baseUrl: resolved.baseUrl,
              model: targetModel,
              apiKey: resolved.apiKey,
              home: resolvedHome,
              env
            });
            reply = {
              ok: Boolean(tested?.ok),
              latencyMs: Number(tested?.latencyMs) || 0,
              model: typeof tested?.model === 'string' ? tested.model : targetModel,
              ...(tested?.ok ? {} : { code: tested?.code, error: redactSecret(tested?.error || '连通性测试失败', resolved.apiKey) })
            };
          }
        }
        else if (request.method === 'beta.translateThinking') {
          const cur = settings.get();
          if (cur.betaThinkingTranslate !== true) {
            reply = { ok: false, text: '', cached: false, engineUsed: '', code: 'disabled', error: '思维过程翻译未启用' };
          } else {
            const reqId = typeof request.reqId === 'string' && request.reqId.trim() ? request.reqId.trim() : `tr-${request.id}`;
            const text = typeof request.text === 'string' ? request.text : '';
            const targetLang = typeof request.targetLang === 'string' && request.targetLang.trim()
              ? request.targetLang.trim()
              : (cur.language || DEFAULT_SETTINGS.language);
            const contextPrev = typeof request.contextPrev === 'string' ? request.contextPrev : '';
            const engine = cur.betaThinkingEngine === 'ai' ? 'ai' : 'free';
            let aiConfig = null;
            let configError = null;
            if (engine === 'ai') {
              const aiModelRef = (cur.betaAiTranslateModel || cur.betaAiModel || '').trim();
              const resolved = resolveModelConfig(aiModelRef);
              if (!resolved.ok) {
                configError = { code: resolved.code, error: resolved.error };
              } else {
                aiConfig = {
                  provider: resolved.protocol,
                  baseUrl: resolved.baseUrl,
                  model: resolved.model,
                  apiKey: resolved.apiKey
                };
              }
            }
            if (configError) {
              reply = { ok: false, text: '', cached: false, engineUsed: engine, code: configError.code, error: configError.error };
            } else {
              const prevCtrl = client.translateAborts.get(reqId);
              if (prevCtrl) { try { prevCtrl.abort(); } catch {} client.translateAborts.delete(reqId); }
              const ctrl = new AbortController();
              client.translateAborts.set(reqId, ctrl);
              let pendingAcc = '';
              let deltaTimer = null;
              let lastPushAt = 0;
              const pushDelta = acc => {
                if (ctrl.signal.aborted || stopped) return;
                lastPushAt = Date.now();
                void client.send('Runtime.evaluate', {
                  expression: `globalThis.__agyBetaTranslateDelta?.(${JSON.stringify(reqId)},${JSON.stringify(acc)})`,
                  contextId: event.params.executionContextId
                }).catch(() => {});
              };
              const onDelta = (_chunk, acc) => {
                if (ctrl.signal.aborted || stopped || typeof acc !== 'string') return;
                pendingAcc = acc;
                const elapsed = Date.now() - lastPushAt;
                if (elapsed >= 32) {
                  if (deltaTimer) { clearTimeout(deltaTimer); deltaTimer = null; }
                  pushDelta(pendingAcc);
                } else if (!deltaTimer) {
                  deltaTimer = setTimeout(() => {
                    deltaTimer = null;
                    pushDelta(pendingAcc);
                  }, 32 - elapsed);
                }
              };
              const useStream = request.stream !== false;
              try {
                const res = await thinkingTranslator.translate({
                  text,
                  targetLang,
                  engine,
                  aiConfig,
                  contextPrev,
                  signal: ctrl.signal,
                  onDelta: useStream ? onDelta : undefined
                });
                reply = {
                  ok: Boolean(res?.ok !== false),
                  text: typeof res?.text === 'string' ? res.text : '',
                  cached: Boolean(res?.cached),
                  engineUsed: typeof res?.engine === 'string' && res.engine ? res.engine : engine,
                  ...(res?.skipped ? { skipped: true } : {}),
                  ...(res?.transport ? { transport: res.transport } : {})
                };
              } catch (err) {
                if (err?.name === 'AbortError' || err?.code === 'ABORT_ERR' || ctrl.signal.aborted) {
                  reply = { ok: false, aborted: true, text: '', cached: false, engineUsed: engine, error: 'Request aborted' };
                } else {
                  reply = {
                    ok: false,
                    text: '',
                    cached: false,
                    engineUsed: engine,
                    code: err?.code || 'translate-failed',
                    error: redactSecret(err?.message || '翻译失败', aiConfig?.apiKey || '')
                  };
                }
              } finally {
                if (deltaTimer) { clearTimeout(deltaTimer); deltaTimer = null; }
                if (client.translateAborts.get(reqId) === ctrl) client.translateAborts.delete(reqId);
              }
            }
          }
        }
        else if (request.method === 'beta.translateBatch') {
          const cur = settings.get();
          if (
            cur.enabled !== true ||
            cur.betaThinkingTranslate !== true ||
            cur.betaActivityTranslate !== true ||
            cur.betaThinkingTrigger === 'manual'
          ) {
            reply = {
              ok: false,
              items: [],
              results: [],
              engineUsed: '',
              code: 'disabled',
              error: 'Activity translation is disabled'
            };
          } else {
            const reqId = typeof request.reqId === 'string' && request.reqId.trim() ? request.reqId.trim() : `act-${request.id}`;
            const rawItems = Array.isArray(request.items)
              ? request.items
              : (Array.isArray(request.texts) ? request.texts : []);
            const items = rawItems.slice(0, 16).map(item => String(item ?? '').slice(0, 1000));
            const targetLang = typeof request.targetLang === 'string' && request.targetLang.trim()
              ? request.targetLang.trim()
              : (cur.language || DEFAULT_SETTINGS.language);
            const engine = cur.betaThinkingEngine === 'ai' ? 'ai' : 'free';
            let aiConfig = null;
            let configError = null;
            if (engine === 'ai') {
              const aiModelRef = (cur.betaAiTranslateModel || cur.betaAiModel || '').trim();
              const resolved = resolveModelConfig(aiModelRef);
              if (!resolved.ok) {
                configError = { code: resolved.code, error: resolved.error };
              } else {
                aiConfig = {
                  provider: resolved.protocol,
                  baseUrl: resolved.baseUrl,
                  model: resolved.model,
                  apiKey: resolved.apiKey
                };
              }
            }
            if (configError) {
              reply = { ok: false, items: [], results: [], engineUsed: engine, code: configError.code, error: configError.error };
            } else {
              const prevCtrl = client.translateAborts.get(reqId);
              if (prevCtrl) { try { prevCtrl.abort(); } catch {} client.translateAborts.delete(reqId); }
              const ctrl = new AbortController();
              client.translateAborts.set(reqId, ctrl);
              client.activityBatchReqIds.add(reqId);
              try {
                if (typeof thinkingTranslator.translateBatch === 'function') {
                  const res = await thinkingTranslator.translateBatch({
                    texts: items,
                    items,
                    targetLang,
                    engine,
                    aiConfig,
                    maxConcurrency: engine === 'ai' ? 2 : 4,
                    signal: ctrl.signal
                  });
                  const outList = Array.isArray(res?.results)
                    ? res.results
                    : (Array.isArray(res?.items) ? res.items : []);
                  reply = {
                    ok: Boolean(res?.ok !== false),
                    items: outList,
                    results: outList,
                    engineUsed: typeof res?.engine === 'string' && res.engine ? res.engine : engine,
                    ...(res?.transport ? { transport: res.transport } : {})
                  };
                } else {
                  const outList = [];
                  for (const item of items) {
                    const res = await thinkingTranslator.translate({ text: item, targetLang, engine, aiConfig, signal: ctrl.signal });
                    outList.push({ text: typeof res?.text === 'string' ? res.text : item, cached: Boolean(res?.cached), skipped: Boolean(res?.skipped) });
                  }
                  reply = { ok: true, items: outList, results: outList, engineUsed: engine };
                }
              } catch (err) {
                if (err?.name === 'AbortError' || err?.code === 'ABORT_ERR' || ctrl.signal.aborted) {
                  reply = { ok: false, aborted: true, items: [], results: [], engineUsed: engine, error: 'Request aborted' };
                } else {
                  reply = {
                    ok: false,
                    items: [],
                    results: [],
                    engineUsed: engine,
                    code: err?.code || 'translate-failed',
                    error: redactSecret(err?.message || '翻译失败', aiConfig?.apiKey || '')
                  };
                }
              } finally {
                if (client.translateAborts.get(reqId) === ctrl) {
                  client.translateAborts.delete(reqId);
                  client.activityBatchReqIds.delete(reqId);
                }
              }
            }
          }
        }
        else if (request.method === 'beta.abortTranslate') {
          const reqId = typeof request.reqId === 'string' ? request.reqId.trim() : '';
          let aborted = false;
          if (reqId && client.translateAborts.has(reqId)) {
            const ctrl = client.translateAborts.get(reqId);
            client.translateAborts.delete(reqId);
            client.activityBatchReqIds.delete(reqId);
            try { ctrl.abort(); } catch {}
            aborted = true;
          }
          reply = { ok: true, aborted };
        }
        else if (request.method === 'beta.clearTranslateCache') {
          thinkingTranslator.purgeCache();
          reply = { ok: true };
        }
        else if (request.method === 'beta.predictIntent') {
          const cur = settings.get();
          if (cur.betaComposerPredict !== true) {
            reply = { ok: false, suggestion: '', skipped: true, code: 'disabled', error: '输入框意图预测未启用' };
          } else {
            const reqId = typeof request.reqId === 'string' && request.reqId.trim() ? request.reqId.trim() : `pr-${request.id}`;
            const aiModelRef = (cur.betaAiPredictModel || cur.betaAiModel || '').trim();
            const resolved = resolveModelConfig(aiModelRef);
            if (!resolved.ok) {
              reply = { ok: false, suggestion: '', skipped: true, code: resolved.code, error: resolved.error };
            } else {
              const prevCtrl = client.predictAborts.get(reqId);
              if (prevCtrl) { try { prevCtrl.abort(); } catch {} client.predictAborts.delete(reqId); }
              const ctrl = new AbortController();
              client.predictAborts.set(reqId, ctrl);
              try {
                const res = await intentPredictor.predict({
                  conversationId: typeof request.conversationId === 'string' ? request.conversationId : '',
                  turnId: typeof request.turnId === 'string' ? request.turnId : '',
                  turns: Array.isArray(request.turns) ? request.turns : [],
                  language: typeof request.language === 'string' ? request.language : '',
                  aiConfig: {
                    provider: resolved.protocol,
                    baseUrl: resolved.baseUrl,
                    model: resolved.model,
                    apiKey: resolved.apiKey
                  },
                  home: resolvedHome,
                  env,
                  signal: ctrl.signal
                });
                reply = {
                  ok: Boolean(res?.ok),
                  suggestion: typeof res?.suggestion === 'string' ? res.suggestion : '',
                  skipped: Boolean(res?.skipped),
                  ...(res?.cached ? { cached: true } : {}),
                  ...(res?.aborted ? { aborted: true } : {}),
                  ...(!res?.ok && res?.error ? { code: res.code, error: redactSecret(res.error, resolved.apiKey) } : {})
                };
              } finally {
                if (client.predictAborts.get(reqId) === ctrl) client.predictAborts.delete(reqId);
              }
            }
          }
        }
        else if (request.method === 'beta.abortPredict') {
          const reqId = typeof request.reqId === 'string' ? request.reqId.trim() : '';
          let aborted = false;
          if (reqId && client.predictAborts.has(reqId)) {
            const ctrl = client.predictAborts.get(reqId);
            client.predictAborts.delete(reqId);
            try { ctrl.abort(); } catch {}
            aborted = true;
          }
          reply = { ok: true, aborted };
        }
        else if (request.method === 'autoAllow.log') {
          const saved = appendAutoAllowLog(dataDir, request.entry);
          reply = { ok: Boolean(saved), entry: saved };
        }
        else if (request.method === 'autoAllow.history') {
          const limit = Number.isInteger(request.limit) && request.limit > 0 ? Math.min(request.limit, AUTO_ALLOW_LOG_MAX_ENTRIES) : 50;
          reply = { ok: true, items: readAutoAllowLog(dataDir, { limit }) };
        }
        else if (request.method === 'rehydrate.snapshot') {
          const cid = typeof request.conversationId === 'string' ? request.conversationId.trim() : '';
          const refresh = request.refresh === true;
          const cachedMd = !refresh && cid ? rehydrateGuard.readSnapshot(cid) : null;
          if (cachedMd) {
            reply = { ok: true, conversationId: cid, markdown: cachedMd, bytes: Buffer.byteLength(cachedMd, 'utf8'), cached: true };
          } else {
            const appDir = getAppDataDir();
            const transcriptPath = cid ? join(appDir, 'brain', cid, '.system_generated', 'logs', 'transcript.jsonl') : '';
            const maxBytes = (currentSettings.postCompactRehydrateMaxKb || 45) * 1024;
            const extracted = extractRehydrateContext({
              transcriptPath,
              workspaceDir: typeof request.workspaceDir === 'string' ? request.workspaceDir.trim() : '',
              conversationId: cid,
              maxBytes
            });
            if (cid && extracted.ok && extracted.markdown) {
              rehydrateGuard.recordSnapshot(cid, `manual:${nowFn()}`, extracted.markdown);
            }
            reply = { ...extracted, cached: false };
          }
        }
        else if (request.method === 'watchdog.status') {
          const cid = typeof request.conversationId === 'string' ? request.conversationId.trim() : '';
          if (cid && request.observation && typeof request.observation === 'object') {
            watchdog.observeConversation(cid, request.observation, nowFn());
          }
          const evalResult = currentSettings.lsWatchdog === false
            ? { state: 'healthy', reason: 'disabled', conversationId: cid, stalledForMs: 0, consoleMatch: null, activeToolName: '' }
            : watchdog.evaluate(cid, nowFn(), { stallMsOverride: currentSettings.lsWatchdogStallMs });
          reply = { ok: true, ...evalResult, lastWakeRecoveryAt: wakeDetector.getLastWakeAtMs() };
        }
        else throw new Error('不支持的操作');
      } catch (error) { reply = { error: error.message, ...(error?.code ? { errorCode: String(error.code) } : {}) }; }
      try {
        await client.send('Runtime.evaluate', {
          expression: `globalThis.__agyKitReceive?.(${JSON.stringify(request.id)},${JSON.stringify(reply)})`,
          contextId: event.params.executionContextId
        });
      } catch { /* Navigation invalidates the old context. */ }
    };
    await client.send('Runtime.addBinding', { name: '__agyKitHost' });
    await client.send('Runtime.addBinding', { name: PASTE_HOST_BINDING });
    const version = String(probe.ua || '').match(/Antigravity\/([0-9.]+)/)?.[1] || 'unknown';
    const fallbackFetch = async (_origin, reqHeaders = {}) => {
      const fetchInit = reqHeaders && Object.keys(reqHeaders).length ? `,${JSON.stringify({ headers: reqHeaders })}` : '';
      const fetched = await client.send('Runtime.evaluate', {
        expression: `fetch('/main.js'${fetchInit}).then(async r=>({status:r.status,source:r.ok?await r.text():'',headers:{etag:r.headers.get('etag')||undefined,'last-modified':r.headers.get('last-modified')||undefined}}))`,
        awaitPromise: true, returnByValue: true
      });
      if (fetched.exceptionDetails || !fetched.result?.value) throw new Error('页面上下文读取原生界面组件失败');
      return fetched.result.value;
    };
    const isRemoteTarget = Boolean(client.sshHost || client.sshKind === 'ssh');
    client.declaredNames = await discover(origin, {
      version,
      fallbackFetch,
      ...(isRemoteTarget ? { cacheScope: 'ssh', preferFallback: true } : usingWslBridge ? { preferFallback: true } : {})
    });
    const curAttach = settings.get();
    const attachFxRates = readFxRates();
    const source = nativeSource(origin,client.declaredNames,{dataDir,settingsObj:curAttach,fxRate:attachFxRates.CNY,fxRates:attachFxRates,customCss:customCssActive(curAttach)?loadCustomCss(dataDir):'',customCssRevision,bundle:bootBundle});
    client.origin = origin;
    client.endpoint=target.webSocketDebuggerUrl;
    await client.send('Page.enable');
    const installed = await client.send('Page.addScriptToEvaluateOnNewDocument', { source });
    client.scriptId = installed.identifier;
    if (forceReload) {
      await client.send('Runtime.evaluate', { expression: 'try { globalThis.__agyKit?.dispose(); } catch {}' }).catch(() => {});
    }
    await hydrateClosureScope(client);
    const result = await client.send('Runtime.evaluate', { expression: source });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    status('已接入原生输入框');
  };
  const poll = async () => {
    if (stopped || polling) return;
    polling = true;
    try {
      const wake = wakeDetector.tick();
      if (wake.woke) {
        for (const [, staleClient] of clients) {
          abortClientBetaRequests(staleClient);
          try { staleClient.socket.close(); } catch {}
        }
        clients.clear();
        for (const [, staleSwarm] of swarmClients) {
          try { staleSwarm.socket.close(); } catch {}
        }
        swarmClients.clear();
        if (wslBridge) {
          try { wslBridge.close?.(); } catch {}
          wslBridge = null;
          usingWslBridge = false;
        }
        status('已从休眠恢复调试连接');
      }
      pollCodexWorkerCompletion();
      const port = Number(readFileSync(activePortFile, 'utf8').split('\n')[0]);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('调试端口不可用');
      let targets;
      let directErr = null;
      if (!usingWslBridge) {
        try {
          const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(wsl ? 1500 : 5000) });
          if (res.ok === false) throw new Error(`调试接口返回异常 (${res.status})`);
          targets = await res.json();
        } catch (err) {
          directErr = err;
          if (!wsl) throw err;
        }
      }
      if (!targets && wsl) {
        try {
          if (!wslBridge) wslBridge = createCdpBridge();
          const ep = await wslBridge.endpointFor(port);
          const res = await fetch(`http://${ep.host}:${ep.port}/json/list`, { signal: AbortSignal.timeout(5000) });
          if (res.ok === false) throw new Error(`调试接口返回异常 (${res.status})`);
          const rawTargets = await res.json();
          if (!Array.isArray(rawTargets)) throw new Error('调试接口返回格式异常');
          targets = wslBridge.rewriteTargets(rawTargets, port);
          usingWslBridge = true;
        } catch (bridgeErr) {
          usingWslBridge = false;
          throw directErr || bridgeErr;
        }
      }
      if (!Array.isArray(targets)) throw new Error('调试接口返回格式异常');
      debugPortReached = true;
      try { onDebugPortReady?.(); } catch {}
      const hubs = targets.filter(t => isHubTarget(t) || (isLoopbackPage(t) && clients.get(t.id)?.origin === new URL(t.url).origin));
      lastPageTargets = targets.filter(isLoopbackPage).map(t => ({ title: String(t.title || ''), matched: hubs.includes(t) }));
      for (const target of hubs) {
        let client = clients.get(target.id);
        try {
          if(client&&(client.origin!==new URL(target.url).origin||client.endpoint!==target.webSocketDebuggerUrl)){
            abortClientBetaRequests(client);
            client.socket.close();clients.delete(target.id);client=null;
          }
          if (!client) await attach(target);
          else {
            // A live CDP connection does not guarantee that its renderer survived.
            const result = await client.send('Runtime.evaluate', {
              expression: `location.origin===${JSON.stringify(client.origin)} ? ({restore:(!globalThis.__agyKit||globalThis.__agyKit.version!==${JSON.stringify(pluginVersion)}||globalThis.__agyKit.bundleHash!==${JSON.stringify(expectedBundleHash)}||globalThis.__agyKit.status?.healthy===false) && !globalThis.__agyNativeBootPending && !globalThis.__agyKitPending && document.readyState!=='loading',cssReady:typeof globalThis.__agyApplyCustomCss==='function',cssRev:globalThis.__agyCustomCssAppliedRev,cssActive:globalThis.__agyCustomCssAppliedActive}) : null`,
              returnByValue: true
            });
            const v = result.result?.value;
            const cur = settings.get();
            const active = customCssActive(cur);
            if (v?.restore) {
              await hydrateClosureScope(client);
              const restoreFxRates = readFxRates();
              const restored = await client.send('Runtime.evaluate', { expression: nativeSource(client.origin,client.declaredNames,{dataDir,settingsObj:cur,fxRate:restoreFxRates.CNY,fxRates:restoreFxRates,customCss:active?loadCustomCss(dataDir):'',customCssRevision,bundle:bootBundle}) });
              if (restored.exceptionDetails) throw new Error(restored.exceptionDetails.text);
              status('已恢复原生输入框控件');
            } else if (v?.cssReady && (v.cssRev !== customCssRevision || v.cssActive !== active)) {
              await client.send('Runtime.evaluate', { expression: customCssExpression(active ? loadCustomCss(dataDir) : '', active, customCssRevision) });
            }
          }
        } catch (error) { abortClientBetaRequests(clients.get(target.id)); clients.get(target.id)?.socket.close(); clients.delete(target.id); status(error.message); }
      }
      const ids = new Set(hubs.map(t => t.id));
      for (const [id, client] of clients) if (!ids.has(id)) { abortClientBetaRequests(client); client.socket.close(); clients.delete(id); }
      const swarms = targets.filter(isSwarmTarget);
      for (const target of swarms) {
        let swarmClient = swarmClients.get(target.id);
        try {
          if (swarmClient && (swarmClient.url !== target.url || swarmClient.endpoint !== target.webSocketDebuggerUrl)) {
            swarmClient.socket.close(); swarmClients.delete(target.id); swarmClient = null;
          }
          if (!swarmClient) await attachSwarm(target);
          else {
            const cur = settings.get();
            const wantLang = cur.enabled ? cur.language : 'en';
            const check = await swarmClient.send('Runtime.evaluate', {
              expression: `(() => {const style=document.getElementById('agy-kit-custom-css');const active=globalThis.__agyCustomCssAppliedActive;return {ready:Boolean(globalThis.__agyLocalization),lang:globalThis.__agyLocalization?.language||'',cssRev:globalThis.__agyCustomCssAppliedRev,cssActive:active,cssStyleOk:active&&globalThis.__agyCustomCss?Boolean(style&&style.parentNode===document.head&&!style.nextSibling):!style};})()`,
              returnByValue: true
            });
            const v = check?.result?.value;
            const active = customCssActive(cur);
            if (!v?.ready) {
              await swarmClient.send('Runtime.evaluate', { expression: swarmI18nSource(cur, { dataDir, customCss: active ? loadCustomCss(dataDir) : '', customCssRevision }) });
            } else {
              let expression = v.lang !== wantLang ? `globalThis.__agyLocalePack=${JSON.stringify(getLocalePack(wantLang))};globalThis.__agyCustomI18n=${JSON.stringify(loadCustomI18n(dataDir,wantLang))};globalThis.__agyLocalization?.apply(${JSON.stringify(wantLang)},false);` : '';
              if (v.cssRev !== customCssRevision || v.cssActive !== active || !v.cssStyleOk) {
                expression += customCssExpression(active ? loadCustomCss(dataDir) : '', active, customCssRevision);
              }
              if (expression) await swarmClient.send('Runtime.evaluate', { expression });
            }
          }
        } catch { swarmClients.get(target.id)?.socket.close(); swarmClients.delete(target.id); }
      }
      const swarmIds = new Set(swarms.map(t => t.id));
      for (const [id, swarmClient] of swarmClients) if (!swarmIds.has(id)) { swarmClient.socket.close(); swarmClients.delete(id); }
      const nextCustomStamp = statStamp(customI18nPath);
      if (nextCustomStamp !== customI18nStamp) {
        customI18nStamp = nextCustomStamp;
        const curSettings = settings.get();
        const freshCustom = loadCustomI18n(dataDir, curSettings.language);
        const swarmLang = curSettings.enabled ? curSettings.language : 'en';
        const freshSwarmCustom = swarmLang === curSettings.language ? freshCustom : loadCustomI18n(dataDir, swarmLang);
        const hubExpr = `globalThis.__agyCustomI18n=${JSON.stringify(freshCustom)};globalThis.__agyLocalization?.rescan?.();`;
        const swarmExpr = `globalThis.__agyCustomI18n=${JSON.stringify(freshSwarmCustom)};globalThis.__agyLocalization?.rescan?.();`;
        for (const c of clients.values()) {
          void c.send('Runtime.evaluate', { expression: hubExpr }).catch(() => {});
        }
        for (const sc of swarmClients.values()) {
          void sc.send('Runtime.evaluate', { expression: swarmExpr }).catch(() => {});
        }
      }
      const curCssSettings = settings.get();
      if (customCssActive(curCssSettings)) {
        const nextCssStamp = customCssFileStamp(customCssPath);
        if (nextCssStamp !== customCssStamp) {
          customCssStamp = nextCssStamp;
          customCssRevision += 1;
          broadcastCustomCss(loadCustomCss(dataDir), { settingsObj: curCssSettings, revision: customCssRevision });
        }
      }
      if (!hubs.length) status('等待 Antigravity 窗口');
    } catch (error) {
      status('等待 Antigravity 本地调试接口');
      if (!debugPortReached && !clients.size && !isTransientTimeoutError(error)) {
        try { onMissingDebugPort?.(); } catch {}
      }
    }
    finally { polling = false; }
  };
  // An older update worker can still deploy a full bundle with a legacy receipt.
  // Retry after it releases the maintenance lock, without holding up sidecar startup.
  const pollAndMigrateComponents = () => {
    if (!optionalComponentsMigrated) {
      void updateComponentSettings(() => settings.get(), { legacyOnly: true })
        .then(() => { optionalComponentsMigrated = true; }, () => {});
    }
    return poll();
  };
  const timer = setInterval(pollAndMigrateComponents, 4000);
  const initialPoll=pollAndMigrateComponents();
  const stop = async ({purge=false}={}) => {
    stopped = true; clearInterval(timer);
    titleRenamer.stop();
    for (const client of clients.values()) {
      abortClientBetaRequests(client);
      try {
        await client.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: client.scriptId });
        if(purge)await client.send('Runtime.evaluate',{expression:`(async()=>{if(location.pathname==='/powertools')await globalThis.__agyNativeAdapter?.router()?.navigate({to:'/customizations'});localStorage.removeItem('agy-kit-language');})()`,awaitPromise:true});
        await client.send('Runtime.evaluate', { expression: 'globalThis.__agyKit?.dispose()' });
      } catch {}
      client.socket.close();
    }
    clients.clear();
    for (const swarmClient of swarmClients.values()) {
      try {
        if (swarmClient.scriptId) await swarmClient.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: swarmClient.scriptId });
        await swarmClient.send('Runtime.evaluate', { expression: "globalThis.__agyApplyCustomCss?.('',false);globalThis.__agyLocalization?.dispose()" });
      } catch {}
      swarmClient.socket.close();
    }
    swarmClients.clear();
    await wslBridge?.close?.();
    wslBridge = null;
    await remote?.close?.();
  };
  stop.fork = async (conversationId, stepIndex = -1) => {
    for (const client of clients.values()) {
      const result = await client.send('Runtime.evaluate', {
        expression: `globalThis.__agyNativeAdapter.fork(${JSON.stringify(conversationId)},${JSON.stringify(stepIndex)})`,
        awaitPromise: true, returnByValue: true
      });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    }
    throw new Error('请先打开 Antigravity 会话窗口');
  };
  stop.purgeTranslateCache = () => { try { thinkingTranslator.purgeCache(); } catch {} };
  stop.syncTitleRenamer = () => { titleRenamer.sync(); };
  stop.pollTitleRenamer = () => titleRenamer.pollOnce();
  stop.ready=initialPoll;
  stop.check=poll;
  stop.health=async()=>{
    await initialPoll;
    let compatibilityError='',clientVersion='',anyHealthy=false;
    const windows=[];
    for(const client of clients.values()){
      try{
        const result=await client.send('Runtime.evaluate',{
          expression:`({version:globalThis.__agyKit?.version,bundleHash:globalThis.__agyKit?.bundleHash||'',healthy:globalThis.__agyKit?.status?.healthy,mounted:globalThis.__agyKit?.status?.mounted,conversationId:globalThis.__agyKit?.status?.conversationId||'',compatibilityError:globalThis.__agyCompatibilityError||'',clientVersion:navigator.userAgent.match(/Antigravity\\/([0-9.]+)/)?.[1]||''})`,
          returnByValue:true
        });
        const v=result.result?.value;
        if(v?.clientVersion&&!clientVersion)clientVersion=String(v.clientVersion);
        const winHealthy=Boolean(v?.version===pluginVersion&&v?.bundleHash===expectedBundleHash&&v?.healthy);
        if(winHealthy)anyHealthy=true;
        else if(v?.compatibilityError&&!compatibilityError)compatibilityError=String(v.compatibilityError);
        windows.push({
          sshHost:client.sshHost||null,
          healthy:winHealthy,
          bundleHash:String(v?.bundleHash||''),
          mounted:Number(v?.mounted)||0,
          conversationId:String(v?.conversationId||'')
        });
      }catch{}
    }
    return{healthy:anyHealthy,bundleHash:expectedBundleHash,compatibilityError:anyHealthy?'':compatibilityError,clientVersion,connected:clients.size>0,windows,pageTargets:lastPageTargets};
  };
  return stop;
}
