/** Custom-model UI, appended to the vendor preload. Sandboxed preloads require Electron only. */
import { ipcRenderer, webFrame } from 'electron';

// @agy-kit/shared/tokens:start (synced from AGY_KIT_TOKENS by scripts/vendor-shared.mjs)
const KIT_DARK_TOKENS = {
  bg: "#000000",
  surface: "#1c1c1e",
  surface2: "#2c2c2e",
  border: "rgba(84, 84, 88, 0.55)",
  borderStrong: "rgba(142, 142, 147, 0.45)",
  text: "#f1f5f9",
  textMuted: "#94a3b8",
  accent: "#0a84ff",
  accentText: "#59acff",
  accentSolid: "#0974df",
  accentDim: "rgba(10, 132, 255, 0.16)",
  focusRingSoft: "rgba(10, 132, 255, 0.28)",
  onAccent: "#ffffff",
  success: "#4ade80",
  warning: "#fdba74",
  warningDim: "rgba(255, 159, 10, 0.14)",
  danger: "#fca5a5",
  selectBg: "#16161d",
  selectHoverBg: "#2c2c2e",
  selectOptgroupBg: "#111119",
  selectOptionHoverBg: "#2c2c2e",
  selectActiveBg: "#0c3562",
  selectText: "#fafafa",
  fontSans: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Roboto, 'Helvetica Neue', Arial, system-ui, sans-serif",
} as const;
// @agy-kit/shared/tokens:end

interface CustomModelEntry {
  name: string;
  displayName?: string;
  description?: string;
  provider: string;
  apiKey: string;
  apiUrl: string;
  externalModelName: string;
  apiFormat?: string;
  enabled?: boolean;
  nativeRoles?: ('orchestrator' | 'executor')[];
  allowUnauthorized?: boolean;
  encrypted?: boolean;
  [key: string]: unknown;
}
interface ProviderPreset {
  id: string;
  label: string;
  defaultUrl: string;
  apiFormat: string;
  keyRequired: boolean;
}
interface ModelChoice {
  id: string;
  displayName?: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  supportsVision?: boolean;
  supportsThinking?: boolean;
}
interface ActionResult {
  success: boolean;
  error?: string;
  message?: string;
  count?: number;
  status?: number;
}
interface DiscoveryResult extends ActionResult {
  models?: ModelChoice[];
}
interface DiagnosticsSnapshot extends ActionResult {
  active: number;
  summary: Record<string, number>;
  failover?: {
    counters: {
      quota429: number;
      overflowAttempts: number;
      overflowSucceeded: number;
      overflowFailed: number;
      poolFailovers: number;
    };
    bucketMs: number;
    events: {
      id: string;
      correlationId?: string;
      timestamp: number;
      requestedModel: string;
      overflowFrom?: string;
      targetModel: string;
      targetProvider: string;
      status?: number;
      outcome: string;
      latencyMs: number;
      route?: string;
    }[];
    buckets: {
      start: number;
      end: number;
      quota429: number;
      overflowAttempts: number;
      poolFailovers: number;
    }[];
  };
  recentModels: string[];
  usageLedger?: {
    totalEstimatedCostUsd: number;
    totalBudgetUsd?: number;
    remainingBudgetUsd?: number;
    budgetExceededCount: number;
    models: Record<
      string,
      {
        requests: number;
        measuredRequests: number;
        inputTokens: number;
        outputTokens: number;
        cachedTokens: number;
        estimatedCostUsd: number;
        budgetExceededCount: number;
        lastBudgetExceededAt?: number;
        budgetUsd?: number;
        expiresAt?: string;
      }
    >;
  };
  requests: {
    model: string;
    provider: string;
    timestamp: number;
    outcome: string;
    status?: number;
    latencyMs: number;
    stream: boolean;
    kind: string;
    overflowFrom?: string;
    requestedModel?: string;
    route?: string;
    correlationId?: string;
    inputTokens?: number;
    outputTokens?: number;
    cachedTokens?: number;
  }[];
}
interface GatewayConfig {
  url: string;
  token: string;
  dashboardUrl: string;
}
interface GoogleAccountEntry {
  id: string;
  label?: string;
  email?: string;
  refreshToken?: string;
  accessToken?: string;
  expiresAt?: number;
  clientId?: string;
  clientSecret?: string;
  project?: string;
  authMode?: 'custom' | 'antigravity';
  cloudCodeEndpoint?: string;
  enabled?: boolean;
}
interface QuotaBucket {
  id: string;
  displayName?: string;
  groupName?: string;
  remainingFraction?: number;
  resetTime?: string;
}
interface AccountQuota {
  buckets: QuotaBucket[];
  groups?: { name?: string; displayName?: string; buckets?: QuotaBucket[] }[];
  planTier?: string;
  email?: string;
}
const storageAPI = {
  getCustomModels: (): Promise<CustomModelEntry[]> => ipcRenderer.invoke('storage:get-custom-models'),
  saveCustomModel: (model: CustomModelEntry): Promise<ActionResult> =>
    ipcRenderer.invoke('storage:save-custom-model', model),
  deleteCustomModel: (name: string): Promise<ActionResult> => ipcRenderer.invoke('storage:delete-custom-model', name),
  testModelConnection: (model: Partial<CustomModelEntry>): Promise<ActionResult> =>
    ipcRenderer.invoke('storage:test-model-connection', model),
  testModelGeneration: (model: Partial<CustomModelEntry>): Promise<ActionResult> =>
    ipcRenderer.invoke('storage:test-model-generation', model),
  getPresets: (): Promise<ProviderPreset[]> => ipcRenderer.invoke('storage:get-provider-presets'),
  discoverModels: (params: Partial<CustomModelEntry>): Promise<DiscoveryResult> =>
    ipcRenderer.invoke('storage:discover-models', params),
};

/**
 * Antigravity reads Mendel feature flags once when the Hub renderer boots and
 * only refreshes them every five minutes. If that first GetMendelFlags RPC
 * lands before the language server has loaded its listExperiments response,
 * the server returns an empty snapshot. The sidebar then hides Automations
 * (enable-sidecars) and Plugins (enable-plugins; the renamed Plugins entry
 * also needs enable-sidebar-redesign) until the next five-minute poll.
 *
 * The Agy Kit patch routes the language server's listExperiments request
 * through the local proxy, which makes that startup race more likely. Rather
 * than hoping a retry wins the race, patch the page-world WebSocket frame
 * stream so every GetMendelFlags response carries the three sidebar flags
 * forced on. Empty, partial, and populated snapshots all pass through
 * immediately; if the server sends no data frame at all, synthesize one before
 * the successful end frame. Every other RPC and frame is untouched.
 */
const FEATURE_FLAG_RETRY_SCRIPT = `
(() => {
  try {
    const win = window;
    if (win.__agyKitMendelFlagRetry) return;
    const NativeWebSocket = win.WebSocket;
    if (typeof NativeWebSocket !== 'function' || typeof win.MessageEvent !== 'function') return;
    const host = win.location && win.location.hostname;
    if (!win.location || !/^https?:$/.test(win.location.protocol) || ['127.0.0.1', 'localhost', '[::1]'].indexOf(host) < 0) return;
    const PROCEDURE = '/GetMendelFlags';
    const REQUIRED_FLAGS = ['enable-plugins', 'enable-sidebar-redesign', 'enable-sidecars'];
    const states = new Map();

    function isObject(value) {
      return value !== null && typeof value === 'object' && !Array.isArray(value);
    }

    function withRequiredFlags(payload) {
      const next = isObject(payload) ? Object.assign({}, payload) : {};
      const config = isObject(next.experimentConfig) ? Object.assign({}, next.experimentConfig) : {};
      const experiments = Array.isArray(config.experiments) ? config.experiments.slice() : [];
      for (let index = 0; index < REQUIRED_FLAGS.length; index++) {
        const flag = REQUIRED_FLAGS[index];
        let found = false;
        for (let item = 0; item < experiments.length; item++) {
          const entry = experiments[item];
          if (isObject(entry) && entry.keyString === flag) {
            experiments[item] = Object.assign({}, entry, { disabled: false });
            found = true;
          }
        }
        if (!found) experiments.push({ keyString: flag, disabled: false });
      }
      config.experiments = experiments;
      next.experimentConfig = config;
      return next;
    }

    function makeEvent(event, message) {
      const data = JSON.stringify(message);
      try {
        return new win.MessageEvent('message', {
          data: data,
          origin: event && event.origin,
          lastEventId: event && event.lastEventId,
          source: event && event.source,
          ports: event && event.ports ? Array.from(event.ports) : [],
        });
      } catch (error) {
        return { data: data, origin: event && event.origin, lastEventId: event && event.lastEventId };
      }
    }

    function handleIncoming(ws, event) {
      if (!event || typeof event.data !== 'string') return [event];
      let message;
      try {
        message = JSON.parse(event.data);
      } catch (error) {
        return [event];
      }
      if (!message || typeof message !== 'object' || typeof message.streamId !== 'string') return [event];
      const state = states.get(message.streamId);
      if (!state || state.ws !== ws) return [event];
      if (message.type === 'data') {
        state.receivedData = true;
        return [makeEvent(event, Object.assign({}, message, { payload: withRequiredFlags(message.payload) }))];
      }
      if (message.type === 'end') {
        states.delete(message.streamId);
        const status = message.statusCode;
        if (!state.receivedData && (status === undefined || status === 200)) {
          return [
            makeEvent(event, {
              streamId: state.origId,
              type: 'data',
              payload: withRequiredFlags({}),
            }),
            makeEvent(event, message),
          ];
        }
        return [makeEvent(event, message)];
      }
      return [makeEvent(event, message)];
    }

    class AgyWebSocket extends NativeWebSocket {
      constructor(url, protocols) {
        if (protocols === undefined) super(url);
        else super(url, protocols);
        let handler = null;
        Object.defineProperty(this, 'onmessage', {
          configurable: true,
          get() { return handler; },
          set(fn) { handler = typeof fn === 'function' ? fn : null; },
        });
        const deliver = (outgoing) => {
          if (!outgoing || !handler) return;
          try {
            handler.call(this, outgoing);
          } catch (error) {
            setTimeout(() => { throw error; }, 0);
          }
        };
        const nativeAddEventListener = NativeWebSocket.prototype.addEventListener;
        const wrappedListeners = new WeakMap();
        if (typeof nativeAddEventListener === 'function') {
          nativeAddEventListener.call(this, 'message', (event) => {
            for (const outgoing of handleIncoming(this, event)) deliver(outgoing);
          });
        }
        this.addEventListener = function (type, listener, options) {
          if (type !== 'message' || typeof listener !== 'function' || typeof nativeAddEventListener !== 'function') {
            return nativeAddEventListener.call(this, type, listener, options);
          }
          const wrapped = (event) => {
            for (const outgoing of handleIncoming(this, event)) {
              try {
                listener.call(this, outgoing);
              } catch (error) {
                setTimeout(() => { throw error; }, 0);
              }
            }
          };
          wrappedListeners.set(listener, wrapped);
          return nativeAddEventListener.call(this, type, wrapped, options);
        };
        this.removeEventListener = function (type, listener, options) {
          const wrapped = type === 'message' ? wrappedListeners.get(listener) : undefined;
          if (typeof NativeWebSocket.prototype.removeEventListener !== 'function') return;
          return NativeWebSocket.prototype.removeEventListener.call(this, type, wrapped || listener, options);
        };
        this.addEventListener('close', () => {
          for (const [streamId, state] of Array.from(states)) {
            if (state.ws === this) states.delete(streamId);
          }
        });
      }
      send(data) {
        if (typeof data === 'string') {
          try {
            const frame = JSON.parse(data);
            if (frame && frame.type === 'start' && typeof frame.procedure === 'string' &&
                frame.procedure.endsWith(PROCEDURE) && typeof frame.streamId === 'string') {
              states.set(frame.streamId, { origId: frame.streamId, receivedData: false, ws: this });
            }
          } catch (error) {}
        }
        return NativeWebSocket.prototype.send.call(this, data);
      }
    }
    win.__agyKitMendelFlagRetry = true;
    win.WebSocket = AgyWebSocket;

    const NativeFetch = win.fetch;
    if (typeof NativeFetch === 'function' && typeof win.Response === 'function') {
      win.fetch = function (input, init) {
        const request = NativeFetch.apply(this, arguments);
        let url = '';
        try {
          if (typeof input === 'string') url = input;
          else if (input && typeof input.url === 'string') url = input.url;
          else if (input && typeof input.href === 'string') url = input.href;
          else url = String(input || '');
        } catch (error) {}
        if (url.indexOf(PROCEDURE) < 0) return request;
        return request.then(function (response) {
          try {
            if (!response || !response.ok) return response;
            const contentType = response.headers && response.headers.get ? response.headers.get('content-type') : '';
            if (contentType && contentType.indexOf('json') < 0) return response;
            return response.clone().json().then(function (payload) {
              if (!isObject(payload)) return response;
              const headers = new Headers();
              response.headers.forEach(function (value, key) { headers.set(key, value); });
              return new win.Response(JSON.stringify(withRequiredFlags(payload)), {
                status: response.status,
                statusText: response.statusText,
                headers: headers,
              });
            }).catch(function () { return response; });
          } catch (error) { return response; }
        });
      };
    }
  } catch (error) {}
})();
`;

const featureFlagBridge = webFrame as unknown as { executeJavaScript?: (code: string) => Promise<unknown> } | undefined;
if (typeof featureFlagBridge?.executeJavaScript === 'function') {
  void Promise.resolve(featureFlagBridge.executeJavaScript(FEATURE_FLAG_RETRY_SCRIPT)).catch(() => {});
}

window.addEventListener('DOMContentLoaded', () => {
  let modelList: CustomModelEntry[] = [];
  let renderVersion = 0;
  let searchTerm = '';
  let cancelModalOperation: (() => void) | undefined;
  const requireSuccess = (result: ActionResult): ActionResult => {
    if (!result?.success) throw new Error(result?.error || 'The operation could not be completed.');
    return result;
  };
  function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    node.className = className;
    if (text) node.textContent = text;
    return node;
  }
  function setStatus(target: HTMLElement, text: string, error = false): void {
    target.textContent = text;
    target.className = `agy-status${error ? ' agy-error' : ''}`;
  }
  function statusNode(): HTMLElement {
    const node = element('div', 'agy-status');
    node.setAttribute('role', 'status');
    node.setAttribute('aria-live', 'polite');
    return node;
  }
  const UI_ICONS = {
    plus: ['M12 5v14', 'M5 12h14'],
    search: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'm21 21-4.35-4.35'],
    radar: ['M12 12m-2 0a2 2 0 1 0 4 0 2 2 0 1 0-4 0', 'M16.24 7.76a6 6 0 0 1 0 8.49', 'M7.76 16.24a6 6 0 0 1 0-8.49', 'M19.07 4.93a10 10 0 0 1 0 14.14', 'M4.93 19.07a10 10 0 0 1 0-14.14'],
    upload: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm17 8-5-5-5 5', 'M12 3v12'],
    download: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm7 10 5 5 5-5', 'M12 15V3'],
    server: ['M4 4h16a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', 'M4 14h16a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2z', 'M6 7h.01', 'M6 17h.01'],
    activity: ['M22 12h-4l-3 9L9 3l-3 9H2'],
    power: ['M18.36 6.64a9 9 0 1 1-12.73 0', 'M12 2v10'],
    zap: ['M13 2 3 14h9l-1 8 10-12h-9l1-8z'],
    play: ['m6 4 14 8-14 8V4z'],
    edit: ['M12 20h9', 'M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z'],
    copy: ['M9 9h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V11a2 2 0 0 1 2-2z', 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1'],
    sliders: ['M4 21v-7', 'M4 10V3', 'M12 21v-9', 'M12 8V3', 'M20 21v-5', 'M20 12V3', 'M2 14h4', 'M10 8h4', 'M18 16h4'],
    trash: ['M3 6h18', 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6', 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'],
    close: ['M18 6 6 18', 'm6 6 12 12'],
    layers: ['m12 2 9 5-9 5-9-5 9-5z', 'm3 12 9 5 9-5', 'm3 17 9 5 9-5'],
  } as const;
  function svgIcon(paths: readonly string[], size = 14): SVGSVGElement {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.75');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('agy-icon');
    for (const d of paths) {
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', d);
      svg.append(path);
    }
    return svg;
  }
  function formatContextBadge(tokens: unknown): string {
    const value = Number(tokens);
    if (!Number.isFinite(value) || value <= 0) return '';
    if (value >= 1_000_000) return `${Number((value / 1_000_000).toFixed(1))}M ctx`;
    if (value >= 1_000) return `${Math.round(value / 1_000)}k ctx`;
    return `${Math.round(value)} ctx`;
  }
  function formatTokensShort(tokens: unknown): string {
    const value = Number(tokens);
    if (!Number.isFinite(value) || value <= 0) return '0';
    if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`;
    if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}k`;
    return `${Math.round(value)}`;
  }
  const UI_TH: Record<string, string> = {
    'Custom Models': 'โมเดลกำหนดเอง (Custom Models)',
    'Provider connections, local models and remote gateways.': 'การเชื่อมต่อผู้ให้บริการ โมเดลในเครื่อง และเกตเวย์ระยะไกล',
    'Search models': 'ค้นหาโมเดล',
    'Search by name, model ID or provider': 'ค้นหาตามชื่อ, model ID หรือผู้ให้บริการ',
    'Add model': 'เพิ่มโมเดล',
    'Discover local': 'ค้นหาในเครื่อง',
    Import: 'นำเข้า',
    Export: 'ส่งออก',
    'Remote gateway': 'เกตเวย์ระยะไกล',
    Diagnostics: 'วินิจฉัย',
    'No models match this search.': 'ไม่พบโมเดลที่ตรงกับคำค้นหา',
    'Add a provider model, discover a local server, or import a configuration to get started.': 'เพิ่มโมเดลผู้ให้บริการ ค้นหาเซิร์ฟเวอร์ในเครื่อง หรือนำเข้าการตั้งค่าเพื่อเริ่มต้น',
    'Discover models': 'ค้นหาโมเดล',
    'Disable group': 'ปิดทั้งกลุ่ม',
    'Enable group': 'เปิดทั้งกลุ่ม',
    'Failover & quota': 'การสลับสำรองและโควตา',
    'Pool failover': 'สลับบัญชีสำรอง',
    Overflow: 'โมเดลสำรอง',
  };
  function detectUiLang(): 'th' | 'en' {
    try {
      const saved = window.localStorage?.getItem('agy-kit-language') || '';
      if (/^th(?:-|$)/i.test(saved)) return 'th';
    } catch {
      /* opaque origins may deny localStorage */
    }
    const docLang = document.documentElement?.getAttribute('lang') || '';
    return /^th(?:-|$)/i.test(docLang) ? 'th' : 'en';
  }
  function tr(en: string): string {
    return detectUiLang() === 'th' ? UI_TH[en] || en : en;
  }
  function detectHostTheme(): 'light' | 'dark' {
    const root = document.documentElement;
    const body = document.body;
    const attr = (root?.getAttribute('data-theme') || body?.getAttribute('data-theme') || '').toLowerCase();
    if (attr === 'light' || attr === 'dark') return attr;
    if (root?.classList.contains('light') || body?.classList.contains('light')) return 'light';
    if (root?.classList.contains('dark') || body?.classList.contains('dark')) return 'dark';
    try {
      const bg = body ? window.getComputedStyle(body).backgroundColor : '';
      const rgb = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([0-9.]+))?\)/);
      if (rgb && (rgb[4] === undefined || Number(rgb[4]) > 0.1)) {
        const lum = (Number(rgb[1]) * 299 + Number(rgb[2]) * 587 + Number(rgb[3]) * 114) / 1000;
        if (lum > 155) return 'light';
      }
    } catch {
      /* computed styles unavailable */
    }
    return 'dark';
  }
  function applyHostTheme(node: HTMLElement | null): void {
    if (!node) return;
    node.setAttribute('data-agy-theme', detectHostTheme());
  }
  type LedgerEntry = NonNullable<DiagnosticsSnapshot['usageLedger']>['models'][string];
  function lookupUsageEntry(
    ledger: DiagnosticsSnapshot['usageLedger'] | undefined,
    model: CustomModelEntry,
  ): LedgerEntry | undefined {
    const map = ledger?.models;
    if (!map) return undefined;
    const strip = (s: string) => s.replace(/^models\/[^/]+\//, '').replace(/^models\//, '');
    const candidates = [model.externalModelName, model.name, strip(model.name || ''), strip(model.externalModelName || '')].filter(Boolean);
    for (const key of candidates) {
      if (Object.prototype.hasOwnProperty.call(map, key)) return map[key];
      const lower = key.toLowerCase();
      for (const [k, v] of Object.entries(map)) {
        if (k.toLowerCase() === lower) return v;
      }
    }
    return undefined;
  }
  function button(
    label: string,
    action: () => void | Promise<void>,
    status?: HTMLElement,
    primary = false,
    options?: { icon?: readonly string[]; className?: string },
  ): HTMLButtonElement {
    const classes = ['agy-btn'];
    if (primary) classes.push('agy-primary');
    if (options?.className) classes.push(options.className);
    const node = element('button', classes.join(' '));
    node.type = 'button';
    if (options?.icon) node.append(svgIcon(options.icon, 13));
    node.append(document.createTextNode(label));
    node.addEventListener('click', async () => {
      // Fleet saves read and replace complete model records. Other settings
      // actions must not submit an older record while that transaction is pending.
      if (node.disabled || fleetBusy) return;
      node.disabled = true;
      try {
        await action();
      } catch (error) {
        const target = status || document.getElementById('agy-main-status');
        if (target) setStatus(target, error instanceof Error ? error.message : String(error), true);
      } finally {
        node.disabled = false;
      }
    });
    return node;
  }
  function field(parent: HTMLElement, title: string, id: string, value = '', type = 'text'): HTMLInputElement {
    const label = element('label', 'agy-field');
    label.htmlFor = id;
    label.append(element('span', '', title));
    const input = element('input');
    input.id = id;
    input.type = type;
    input.value = value;
    input.autocomplete = 'off';
    label.append(input);
    parent.append(label);
    return input;
  }
  function closeAllCustomSelects(except?: HTMLElement): void {
    for (const menu of document.querySelectorAll<HTMLElement>('.agy-select-menu:not([hidden])')) {
      if (except && menu === except) continue;
      menu.hidden = true;
      const trigger = menu.parentElement?.querySelector<HTMLButtonElement>('.agy-select-trigger');
      trigger?.setAttribute('aria-expanded', 'false');
    }
  }
  function selectField(
    parent: HTMLElement,
    title: string,
    id: string,
    options: [string, string][],
    value: string,
  ): HTMLSelectElement {
    const label = element('label', 'agy-field');
    label.htmlFor = `${id}-trigger`;
    label.append(element('span', '', title));
    const wrap = element('div', 'agy-select-wrap');
    const select = element('select', 'agy-select-native');
    select.id = id;
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');
    for (const [key, caption] of options) {
      const option = element('option', '', caption);
      option.value = key;
      select.append(option);
    }
    select.value = value;

    const trigger = element('button', 'agy-select-trigger');
    trigger.type = 'button';
    trigger.id = `${id}-trigger`;
    trigger.setAttribute('role', 'combobox');
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', `${id}-listbox`);
    trigger.dataset.selectFor = id;
    const valueSpan = element('span', 'agy-select-value');
    const chevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    chevron.setAttribute('class', 'agy-select-chevron');
    chevron.setAttribute('width', '14');
    chevron.setAttribute('height', '14');
    chevron.setAttribute('viewBox', '0 0 16 16');
    chevron.setAttribute('fill', 'none');
    chevron.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M4 6l4 4 4-4');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.6');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    chevron.append(path);
    trigger.append(valueSpan, chevron);

    const menu = element('div', 'agy-select-menu');
    menu.id = `${id}-listbox`;
    menu.setAttribute('role', 'listbox');
    menu.hidden = true;

    const optionNodes: HTMLElement[] = [];
    const syncUI = () => {
      const current = select.value;
      const match = options.find(([key]) => key === current) ?? options[0];
      valueSpan.textContent = match ? match[1] : current;
      for (const node of optionNodes) {
        const active = node.dataset.value === current;
        node.setAttribute('aria-selected', active ? 'true' : 'false');
      }
    };
    const closeMenu = (restoreFocus = false) => {
      if (menu.hidden) return;
      menu.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      if (restoreFocus && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
    const openMenu = () => {
      closeAllCustomSelects(menu);
      menu.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      const activeNode = optionNodes.find((n) => n.dataset.value === select.value) ?? optionNodes[0];
      activeNode?.focus({ preventScroll: true });
    };
    const choose = (key: string) => {
      const changed = select.value !== key;
      select.value = key;
      syncUI();
      closeMenu(true);
      if (changed) select.dispatchEvent(new Event('change', { bubbles: true }));
    };

    for (const [key, caption] of options) {
      const item = element('div', 'agy-select-option', caption);
      item.setAttribute('role', 'option');
      item.tabIndex = -1;
      item.dataset.value = key;
      item.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        choose(key);
      });
      item.addEventListener('keydown', (event) => {
        const idx = optionNodes.indexOf(item);
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          optionNodes[(idx + 1) % optionNodes.length]?.focus({ preventScroll: true });
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          optionNodes[(idx - 1 + optionNodes.length) % optionNodes.length]?.focus({ preventScroll: true });
        } else if (event.key === 'Home') {
          event.preventDefault();
          optionNodes[0]?.focus({ preventScroll: true });
        } else if (event.key === 'End') {
          event.preventDefault();
          optionNodes[optionNodes.length - 1]?.focus({ preventScroll: true });
        } else if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          event.stopPropagation();
          choose(key);
        } else if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          closeMenu(true);
        } else if (event.key === 'Tab') {
          closeMenu(false);
        }
      });
      optionNodes.push(item);
      menu.append(item);
    }

    trigger.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (menu.hidden) openMenu();
      else closeMenu(true);
    });
    trigger.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        event.stopPropagation();
        openMenu();
      } else if (event.key === 'Escape' && !menu.hidden) {
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
      }
    });

    const protoValueDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    if (protoValueDesc?.get && protoValueDesc?.set) {
      Object.defineProperty(select, 'value', {
        configurable: true,
        get() {
          return protoValueDesc.get!.call(this);
        },
        set(next: string) {
          protoValueDesc.set!.call(this, next);
          syncUI();
        },
      });
    }
    select.addEventListener('change', syncUI);
    syncUI();

    wrap.append(select, trigger, menu);
    label.append(wrap);
    parent.append(label);
    return select;
  }
  function jsonField(parent: HTMLElement, title: string, id: string, value: unknown): HTMLTextAreaElement {
    const label = element('label', 'agy-field');
    label.htmlFor = id;
    label.append(element('span', '', title));
    const input = element('textarea');
    input.id = id;
    input.rows = 3;
    input.spellcheck = false;
    input.value = value ? JSON.stringify(value, null, 2) : '';
    input.placeholder = '{}';
    label.append(input);
    parent.append(label);
    return input;
  }
  function textAreaField(
    parent: HTMLElement,
    title: string,
    id: string,
    value: unknown,
    placeholder: string,
  ): HTMLTextAreaElement {
    const label = element('label', 'agy-field');
    label.htmlFor = id;
    label.append(element('span', '', title));
    const input = element('textarea');
    input.id = id;
    input.rows = 3;
    input.value = typeof value === 'string' ? value : '';
    input.placeholder = placeholder;
    label.append(input);
    parent.append(label);
    return input;
  }
  function readJson(input: HTMLTextAreaElement, title: string): Record<string, unknown> | undefined {
    if (!input.value.trim()) return undefined;
    try {
      const value = JSON.parse(input.value);
      if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error();
      return value;
    } catch {
      throw new Error(`${title} must be a JSON object.`);
    }
  }
  function readNumber(input: HTMLInputElement, title: string, minimum = 0): number | undefined {
    if (!input.value.trim()) return undefined;
    const value = Number(input.value);
    if (!Number.isSafeInteger(value) || value < minimum)
      throw new Error(`${title} must be a whole number of at least ${minimum}.`);
    return value;
  }
  function validUrl(value: string): string {
    let url: URL;
    try {
      url = new URL(value.trim());
    } catch {
      throw new Error('Enter a complete http:// or https:// API URL.');
    }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      throw new Error('Use an HTTP or HTTPS URL. Enter credentials in the API key field.');
    return value.trim();
  }
  function installStyles(): void {
    if (document.getElementById('agy-manager-style')) return;
    const t = KIT_DARK_TOKENS;
    const style = element('style');
    style.id = 'agy-manager-style';
    style.textContent = `
      #agy-custom-models-section,#agy-modal-overlay{--kit-bg:${t.bg};--kit-surface:${t.surface};--kit-surface2:${t.surface2};--kit-border:${t.border};--kit-border-strong:${t.borderStrong};--kit-text:${t.text};--kit-muted:${t.textMuted};--kit-accent:${t.accent};--kit-accent-text:${t.accentText};--kit-accent-solid:${t.accentSolid};--kit-on-accent:${t.onAccent};--kit-accent-dim:${t.accentDim};--kit-accent-border:rgba(10,132,255,0.34);--kit-focus-ring:${t.focusRingSoft};--kit-success:${t.success};--kit-danger:${t.danger};--kit-warning-text:${t.warning};--kit-warning-dim:${t.warningDim};--kit-warning-border:rgba(255,159,10,0.32);--kit-switch-off:rgba(120,120,128,0.36);--kit-switch-on:#30d158;--kit-line:rgba(255,255,255,0.09);--kit-line-soft:rgba(255,255,255,0.06);--kit-card:rgba(255,255,255,0.025);--kit-card-hover:rgba(255,255,255,0.05);color-scheme:dark;font:13px/1.45 ${t.fontSans};color:var(--kit-text);box-sizing:border-box;font-variant-numeric:tabular-nums}
      #agy-custom-models-section *,#agy-modal-overlay *{box-sizing:border-box}
      #agy-custom-models-section [hidden],#agy-modal-overlay [hidden]{display:none!important}
      #agy-custom-models-section{margin:8px 0 0;padding:24px 0 8px;border-top:1px solid var(--kit-line);background:transparent;min-width:0}
      #agy-custom-models-section h2{font-size:15px;margin:0;color:var(--kit-text);font-weight:600;letter-spacing:-0.01em}
      #agy-modal-overlay h2{font-size:16px;margin:0;color:${t.selectText};font-weight:600;letter-spacing:-0.015em}
      #agy-custom-models-section h3{font-size:13px;margin:0;color:var(--kit-text);font-weight:500}
      .agy-icon{display:inline-block;flex-shrink:0;vertical-align:middle}
      .agy-section-header{display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap;margin-bottom:12px}
      .agy-section-intro{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}
      .agy-section-intro p{margin:0}
      .agy-control-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:14px}
      .agy-search-wrap{position:relative;flex:1 1 180px;min-width:160px}
      .agy-search-wrap .agy-field{margin-bottom:0;gap:0}
      .agy-search-label-text{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
      .agy-search-wrap .agy-icon{position:absolute;left:11px;top:50%;transform:translateY(-50%);color:var(--kit-muted);pointer-events:none}
      #agy-custom-models-section .agy-search-wrap input{padding:5px 12px 5px 32px;height:30px;font-size:12px;border-radius:999px;background:var(--kit-card);border:1px solid var(--kit-line)}
      .agy-toolbar,.agy-actions,.agy-group-heading,.agy-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
      .agy-toolbar{justify-content:space-between;margin-bottom:14px}.agy-actions{margin:0;gap:4px}
      .agy-toolbar-actions{display:flex;gap:5px;align-items:center;flex-wrap:wrap;justify-content:flex-end}
      .agy-modal-tools{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:10px 0}
      .agy-modal-footer{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-top:16px;padding-top:14px;border-top:1px solid var(--kit-line-soft)}
      .agy-modal-footer>.agy-primary{margin-left:auto}
      .agy-muted{color:var(--kit-muted);font-size:12px;overflow-wrap:anywhere}
      .agy-endpoint{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--kit-muted);overflow-wrap:anywhere}
      .agy-group{margin-top:14px;border:0;padding:0}
      .agy-group-heading{justify-content:space-between;align-items:center;margin:0;padding:10px 14px;gap:10px;background:rgba(255,255,255,0.03);border-bottom:1px solid var(--kit-line-soft)}
      .agy-group-status{padding:0 14px}
      .agy-group-title-block{display:flex;flex-direction:column;gap:2px;min-width:0}
      .agy-group-title-row{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
      .agy-card{border:1px solid var(--kit-line);border-radius:12px;overflow:hidden;background:var(--kit-card)}
      .agy-row{justify-content:space-between;border:1px solid var(--kit-line);border-radius:10px;padding:12px 14px;margin-top:8px;background:var(--kit-card);transition:background 140ms ease,border-color 140ms ease}
      .agy-row:hover{background:var(--kit-card-hover);border-color:rgba(255,255,255,0.16)}
      .agy-card>.agy-row{border:0;border-top:1px solid var(--kit-line-soft);border-radius:0;margin-top:0;padding:12px 14px;background:transparent;gap:8px 12px}
      .agy-card>.agy-group-heading+.agy-row,.agy-card>.agy-group-status+.agy-row{border-top:0}
      .agy-card>.agy-row:first-child{border-top:0}
      .agy-card>.agy-row:hover{background:var(--kit-card-hover)}
      #agy-custom-models-section[data-agy-theme="light"],#agy-modal-overlay[data-agy-theme="light"]{--kit-bg:#ffffff;--kit-surface:#f2f2f7;--kit-surface2:rgba(120,120,128,0.12);--kit-border:rgba(60,60,67,0.18);--kit-border-strong:rgba(60,60,67,0.29);--kit-text:#000000;--kit-muted:rgba(60,60,67,0.73);--kit-accent:#007aff;--kit-accent-text:#0052ad;--kit-accent-solid:#0071ec;--kit-on-accent:#ffffff;--kit-accent-dim:rgba(0,122,255,0.12);--kit-accent-border:rgba(0,122,255,0.28);--kit-focus-ring:rgba(0,122,255,0.24);--kit-success:#166534;--kit-danger:#b91c1c;--kit-warning-text:#9a3412;--kit-warning-dim:rgba(255,149,0,0.14);--kit-warning-border:rgba(255,149,0,0.34);--kit-switch-off:#e9e9eb;--kit-switch-on:#34c759;--kit-line:rgba(60,60,67,0.18);--kit-line-soft:rgba(60,60,67,0.10);--kit-card:rgba(120,120,128,0.05);--kit-card-hover:rgba(120,120,128,0.09);color-scheme:light}
      #agy-modal-overlay[data-agy-theme="light"]{background:rgba(0,0,0,0.32)}
      #agy-modal-overlay[data-agy-theme="light"] h2{color:#000000}
      #agy-modal-overlay[data-agy-theme="light"] #agy-modal-card{background:#ffffff;border-color:rgba(60,60,67,0.18);box-shadow:0 24px 64px rgba(0,0,0,0.18),0 2px 8px rgba(0,0,0,0.06)}
      #agy-custom-models-section[data-agy-theme="light"] .agy-group-heading,#agy-modal-overlay[data-agy-theme="light"] .agy-failover-head{background:rgba(120,120,128,0.06)}
      #agy-custom-models-section[data-agy-theme="light"] input,#agy-modal-overlay[data-agy-theme="light"] input,#agy-modal-overlay[data-agy-theme="light"] textarea{background:#ffffff;color:#000000;border-color:rgba(60,60,67,0.22)}
      #agy-custom-models-section[data-agy-theme="light"] select,#agy-modal-overlay[data-agy-theme="light"] select,#agy-custom-models-section[data-agy-theme="light"] option,#agy-modal-overlay[data-agy-theme="light"] option,#agy-custom-models-section[data-agy-theme="light"] #agy-fleet-target-pool,#agy-custom-models-section[data-agy-theme="light"] #agy-fleet-target-pool option{color-scheme:light;background-color:#ffffff;color:#000000}
      #agy-custom-models-section[data-agy-theme="light"] optgroup,#agy-modal-overlay[data-agy-theme="light"] optgroup,#agy-custom-models-section[data-agy-theme="light"] #agy-fleet-target-pool optgroup{color-scheme:light;background-color:#f2f2f7;color:rgba(60,60,67,0.73)}
      #agy-custom-models-section[data-agy-theme="light"] option:checked,#agy-modal-overlay[data-agy-theme="light"] option:checked,#agy-custom-models-section[data-agy-theme="light"] #agy-fleet-target-pool option:checked{background-color:#dcebff;color:#000000}
      #agy-custom-models-section[data-agy-theme="light"] .agy-select-trigger,#agy-modal-overlay[data-agy-theme="light"] .agy-select-trigger,#agy-custom-models-section[data-agy-theme="light"] .agy-select-menu,#agy-modal-overlay[data-agy-theme="light"] .agy-select-menu{color-scheme:light;background:#ffffff;color:#000000;border-color:rgba(60,60,67,0.22)}
      #agy-custom-models-section[data-agy-theme="light"] .agy-select-trigger:hover,#agy-modal-overlay[data-agy-theme="light"] .agy-select-trigger:hover{background:#f2f2f7}
      #agy-custom-models-section[data-agy-theme="light"] .agy-select-option,#agy-modal-overlay[data-agy-theme="light"] .agy-select-option{color:#000000}
      #agy-custom-models-section[data-agy-theme="light"] .agy-select-option:hover,#agy-modal-overlay[data-agy-theme="light"] .agy-select-option:hover,#agy-custom-models-section[data-agy-theme="light"] .agy-select-option:focus,#agy-modal-overlay[data-agy-theme="light"] .agy-select-option:focus{background:#e5e5ea;color:#000000}
      #agy-custom-models-section[data-agy-theme="light"] .agy-select-option[aria-selected="true"],#agy-modal-overlay[data-agy-theme="light"] .agy-select-option[aria-selected="true"]{background:#dcebff;color:#000000}
      #agy-custom-models-section[data-agy-theme="light"] .agy-btn,#agy-modal-overlay[data-agy-theme="light"] .agy-btn{background:rgba(120,120,128,0.12);border-color:rgba(60,60,67,0.18);color:#000000}
      #agy-custom-models-section[data-agy-theme="light"] .agy-btn:hover,#agy-modal-overlay[data-agy-theme="light"] .agy-btn:hover{background:rgba(120,120,128,0.18);border-color:rgba(60,60,67,0.28)}
      #agy-custom-models-section[data-agy-theme="light"] .agy-btn-ghost,#agy-modal-overlay[data-agy-theme="light"] .agy-btn-ghost{background:transparent;border-color:transparent;color:var(--kit-muted)}
      #agy-custom-models-section[data-agy-theme="light"] .agy-primary,#agy-modal-overlay[data-agy-theme="light"] .agy-primary{background:var(--kit-accent-solid);border-color:var(--kit-accent-solid);color:var(--kit-on-accent)}
      #agy-custom-models-section[data-agy-theme="light"] .agy-pill,#agy-modal-overlay[data-agy-theme="light"] .agy-pill,#agy-custom-models-section[data-agy-theme="light"] .agy-pool-badge{background:rgba(120,120,128,0.08);border-color:rgba(60,60,67,0.18);color:var(--kit-muted)}
      #agy-custom-models-section[data-agy-theme="light"] .agy-pill-provider{color:#000000;background:rgba(120,120,128,0.12);border-color:rgba(60,60,67,0.22)}
      #agy-custom-models-section[data-agy-theme="light"] .agy-pill-accent,#agy-modal-overlay[data-agy-theme="light"] .agy-pill-accent{color:var(--kit-accent-text);background:var(--kit-accent-dim);border-color:var(--kit-accent-border)}
      #agy-custom-models-section[data-agy-theme="light"] .agy-pill-warn,#agy-modal-overlay[data-agy-theme="light"] .agy-pill-warn{color:var(--kit-warning-text);background:var(--kit-warning-dim);border-color:var(--kit-warning-border)}
      #agy-custom-models-section[data-agy-theme="light"] .agy-pill-danger,#agy-modal-overlay[data-agy-theme="light"] .agy-pill-danger{color:var(--kit-danger);background:rgba(255,59,48,0.12);border-color:rgba(255,59,48,0.28)}
      #agy-custom-models-section .agy-switch{position:relative;width:32px;height:18px;padding:0;border-radius:999px;background:var(--kit-switch-off);border:1px solid var(--kit-line);flex-shrink:0;transition:background 150ms ease,border-color 150ms ease}
      #agy-custom-models-section .agy-switch::before{content:'';position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:999px;background:#ffffff;box-shadow:0 1px 2px rgba(0,0,0,0.28);transition:transform 150ms ease}
      #agy-custom-models-section .agy-switch[aria-checked="true"]{background:var(--kit-switch-on);border-color:transparent}
      #agy-custom-models-section .agy-switch[aria-checked="true"]::before{transform:translateX(14px)}
      .agy-sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
      .agy-failover-card{margin:10px 0 12px;border:1px solid var(--kit-line);border-radius:12px;overflow:hidden;background:var(--kit-card)}
      .agy-failover-head{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 14px;background:rgba(255,255,255,0.03);border-bottom:1px solid var(--kit-line-soft)}
      .agy-failover-head p{margin:0}
      .agy-failover-legend{display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:11px;color:var(--kit-muted)}
      .agy-legend-item{display:inline-flex;align-items:center;gap:4px}
      .agy-legend-swatch{width:8px;height:8px;border-radius:2px;display:inline-block}
      .agy-failover-body{padding:10px 12px;display:flex;flex-direction:column;gap:8px}
      .agy-failover-list{display:flex;flex-direction:column;border-top:1px solid var(--kit-line-soft)}
      .agy-failover-row{padding:6px 0;font-size:11.5px;color:var(--kit-muted);border-bottom:1px solid var(--kit-line-soft)}
      .agy-failover-row:last-child{border-bottom:0;padding-bottom:0}
      .agy-row-info{flex:1 1 200px;min-width:160px;overflow-wrap:anywhere;display:flex;flex-direction:column;gap:2px}
      .agy-row-title{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
      .agy-row-title strong{font-size:13px;font-weight:500;color:var(--kit-text)}
      .agy-row-meta{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11.5px;color:var(--kit-muted)}
      .agy-row-model-id{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--kit-muted)}
      .agy-dot{width:7px;height:7px;border-radius:999px;background:var(--kit-success);flex-shrink:0;box-shadow:0 0 0 2px rgba(16,185,129,0.16)}
      .agy-row[data-enabled="false"] .agy-dot{background:#64748b;box-shadow:none}
      .agy-row[data-enabled="false"] .agy-row-title strong,.agy-row[data-enabled="false"] .agy-row-meta{opacity:.6}
      .agy-pill{display:inline-flex;align-items:center;padding:1px 7px;border-radius:999px;font-size:11px;font-weight:500;line-height:1.45;border:1px solid var(--kit-line);background:rgba(255,255,255,0.04);color:var(--kit-muted);white-space:nowrap}
      .agy-pill-provider{color:var(--kit-text);background:rgba(255,255,255,0.06);border-color:rgba(255,255,255,0.12)}
      .agy-pill-accent{color:var(--kit-accent-text);background:var(--kit-accent-dim);border-color:var(--kit-accent-border)}
      .agy-pill-warn{color:var(--kit-warning-text);background:var(--kit-warning-dim);border-color:var(--kit-warning-border)}
      .agy-pill-danger{color:var(--kit-danger);background:rgba(255,69,58,0.14);border-color:rgba(255,69,58,0.32)}
      .agy-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:28px 18px;border:1px dashed var(--kit-line);border-radius:12px;background:var(--kit-card);text-align:center;color:var(--kit-muted);font-size:12.5px}
      .agy-empty .agy-icon{opacity:.55}
      #agy-custom-models-section .agy-btn,#agy-modal-overlay .agy-btn{appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:5px;font:inherit;font-size:11.5px;font-weight:500;color:var(--kit-text);background:rgba(255,255,255,0.05);border:1px solid var(--kit-line);border-radius:999px;padding:5px 11px;cursor:pointer;white-space:nowrap;transition:background 140ms ease,border-color 140ms ease,color 140ms ease,transform 100ms ease}
      #agy-custom-models-section .agy-primary,#agy-modal-overlay .agy-primary{background:var(--kit-accent-solid);color:var(--kit-on-accent);border-color:var(--kit-accent-solid);font-weight:600;padding:5px 14px}
      #agy-custom-models-section .agy-btn:hover,#agy-modal-overlay .agy-btn:hover{background:rgba(255,255,255,0.11);border-color:rgba(255,255,255,0.22)}
      #agy-custom-models-section .agy-primary:hover,#agy-modal-overlay .agy-primary:hover{filter:brightness(1.08);background:var(--kit-accent-solid);border-color:var(--kit-accent-solid)}
      #agy-custom-models-section .agy-btn-danger:hover,#agy-modal-overlay .agy-btn-danger:hover{color:var(--kit-danger);background:rgba(248,113,113,0.12);border-color:rgba(248,113,113,0.32)}
      #agy-custom-models-section .agy-btn-ghost,#agy-modal-overlay .agy-btn-ghost{background:transparent;border-color:transparent;color:var(--kit-muted)}
      #agy-custom-models-section .agy-btn-ghost:hover,#agy-modal-overlay .agy-btn-ghost:hover{background:rgba(255,255,255,0.08);border-color:transparent;color:var(--kit-text)}
      #agy-custom-models-section .agy-btn-compact{padding:3px 8px;font-size:11px;gap:4px}
      #agy-custom-models-section .agy-btn:active,#agy-modal-overlay .agy-btn:active{transform:translateY(0.5px)}
      #agy-custom-models-section .agy-btn:disabled,#agy-modal-overlay .agy-btn:disabled{opacity:.48;cursor:wait}
      #agy-custom-models-section :focus-visible,#agy-modal-overlay :focus-visible{outline:2px solid var(--kit-accent);outline-offset:2px}
      .agy-status{color:var(--kit-success);font-size:12px;margin-top:6px;white-space:pre-wrap;overflow-wrap:anywhere}.agy-status:empty{display:none}.agy-error{color:var(--kit-danger)}
      .agy-warning-note{font-size:11.5px;color:var(--kit-warning-text);margin-top:2px}
      .agy-field{display:flex;flex-direction:column;gap:5px;margin-bottom:12px;min-width:0;color:var(--kit-muted);font-size:12px}
      #agy-custom-models-section input,#agy-modal-overlay input,#agy-modal-overlay select,#agy-modal-overlay textarea{font:inherit;font-size:13px;width:100%;background:rgba(255,255,255,0.04);border:1px solid var(--kit-line);border-radius:8px;color:${t.selectText};padding:7px 10px;min-width:0;transition:border-color 140ms ease,box-shadow 140ms ease}
      #agy-custom-models-section select,#agy-modal-overlay select{color-scheme:dark;background-color:${t.selectBg};color:${t.selectText}}
      #agy-custom-models-section option,#agy-modal-overlay option{color-scheme:dark;background-color:${t.selectBg};color:${t.selectText}}
      #agy-custom-models-section optgroup,#agy-modal-overlay optgroup{color-scheme:dark;background-color:${t.selectOptgroupBg};color:${t.textMuted}}
      #agy-custom-models-section option:checked,#agy-modal-overlay option:checked{background-color:${t.selectActiveBg};color:${t.selectText}}
      .agy-select-wrap{position:relative;width:100%}
      .agy-select-native{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;margin:0;padding:0;border:0;overflow:hidden}
      .agy-select-trigger{appearance:none;font:inherit;font-size:13px;width:100%;display:flex;align-items:center;justify-content:space-between;gap:8px;text-align:left;background:${t.selectBg};border:1px solid var(--kit-line);border-radius:8px;color:${t.selectText};padding:7px 10px;cursor:pointer;min-width:0;transition:border-color 140ms ease,background 140ms ease}
      .agy-select-trigger:hover{background:${t.selectHoverBg};border-color:rgba(255,255,255,0.22)}
      .agy-select-trigger[aria-expanded="true"]{border-color:var(--kit-accent);box-shadow:0 0 0 2px var(--kit-focus-ring)}
      .agy-select-value{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
      .agy-select-chevron{flex-shrink:0;color:var(--kit-muted);transition:transform 150ms ease}
      .agy-select-trigger[aria-expanded="true"] .agy-select-chevron{transform:rotate(180deg);color:var(--kit-accent)}
      .agy-select-menu{position:absolute;left:0;right:0;top:calc(100% + 4px);z-index:60;background:${t.selectBg};border:1px solid rgba(255,255,255,0.14);border-radius:10px;padding:4px;max-height:240px;overflow-y:auto;box-shadow:0 16px 40px rgba(0,0,0,0.72);color:${t.selectText};color-scheme:dark}
      .agy-select-option{padding:7px 10px;border-radius:6px;cursor:pointer;color:${t.selectText};background:transparent;font:inherit;user-select:none;transition:background 100ms ease}
      .agy-select-option:hover,.agy-select-option:focus{background:${t.selectOptionHoverBg};color:${t.selectText};outline:none}
      .agy-select-option[aria-selected="true"]{background:${t.selectActiveBg};color:${t.selectText};font-weight:600}
      #agy-custom-models-section input:focus,#agy-modal-overlay input:focus,#agy-modal-overlay select:focus,#agy-modal-overlay textarea:focus{outline:none;border-color:var(--kit-accent);box-shadow:0 0 0 2px var(--kit-focus-ring)}
      #agy-modal-overlay textarea{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;resize:vertical}#agy-modal-overlay input[type=checkbox]{width:auto;accent-color:var(--kit-accent)}
      #agy-modal-overlay{position:fixed;inset:0;z-index:999999;background:rgba(0,0,0,0.68);backdrop-filter:blur(16px) saturate(1.4);-webkit-backdrop-filter:blur(16px) saturate(1.4);display:flex;align-items:center;justify-content:center;padding:20px}
      #agy-modal-card{width:680px;max-width:100%;max-height:90vh;overflow:auto;background:#1c1c1e;border:0.5px solid rgba(255,255,255,0.14);border-radius:18px;padding:22px 24px 24px;box-shadow:0 28px 90px rgba(0,0,0,0.65)}
      #agy-modal-card>.agy-toolbar{padding-bottom:12px;margin-bottom:16px;border-bottom:1px solid var(--kit-line-soft)}
      .agy-grid{display:grid;grid-template-columns:1fr 1fr;gap:0 14px}.agy-discovery{max-height:240px;overflow:auto;margin:12px 0}
      .agy-choice{display:flex;gap:10px;align-items:center;padding:7px 0;overflow-wrap:anywhere}.agy-choice span{min-width:0}
      #agy-modal-overlay details{border:1px solid var(--kit-line);border-radius:10px;margin:12px 0;padding:12px 14px;background:rgba(255,255,255,0.02)}#agy-modal-overlay summary{cursor:pointer;margin-bottom:8px;font-weight:500;color:var(--kit-text)}#agy-modal-overlay details:not([open]) summary{margin-bottom:0}
      .agy-fleet{margin:16px 0;border:1px solid var(--kit-line);border-radius:12px;padding:14px 16px;min-width:0;background:var(--kit-card)}.agy-fleet-table{width:100%;border-collapse:separate;border-spacing:0 10px;text-align:left;table-layout:fixed}.agy-fleet-table td{padding:0}.agy-fleet-card{background:rgba(255,255,255,0.02);border:1px solid var(--kit-line);border-radius:10px;padding:14px 16px;min-width:0}.agy-fleet-card-header{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}.agy-fleet-card-header .agy-actions{margin:0}.agy-fleet-label{font-size:13.5px;font-weight:600;overflow-wrap:anywhere}.agy-fleet-pools{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:10px;margin-top:12px}.agy-fleet-pool{border:1px solid var(--kit-line-soft);border-radius:9px;padding:12px;background:rgba(255,255,255,0.02);min-width:0}.agy-fleet-pool .agy-actions{margin-bottom:0}.agy-fleet-account-state{margin-top:5px}.agy-pool-badge{display:inline-block;padding:2px 7px;border-radius:999px;background:rgba(255,255,255,0.06);color:var(--kit-muted);font-size:11px;font-weight:500;border:1px solid var(--kit-line)}.agy-pool-preferred,.agy-plan-pro{color:var(--kit-success)}.agy-pool-disabled{color:var(--kit-danger)}.agy-fleet-quotas{display:grid;gap:10px;margin:12px 0}.agy-quota-group{display:grid;gap:8px}.agy-quota-group-title{font-size:11px;font-weight:600;color:var(--kit-text)}.agy-quota-bucket{min-width:0}.agy-quota-heading{display:flex;justify-content:space-between;gap:8px;font-size:12px;flex-wrap:wrap}.agy-quota-bucket progress{display:block;width:100%;height:7px;margin:5px 0;accent-color:var(--kit-success)}.agy-quota-bucket[data-exhausted="true"] progress{accent-color:var(--kit-danger)}.agy-quota-bucket[data-exhausted="true"] .agy-quota-value{color:var(--kit-danger)}.agy-quota-reset{font-size:11px;color:var(--kit-muted)}.agy-fleet-fallback{display:flex;align-items:center;gap:8px;font-size:12px}.agy-fleet-fallback input{width:auto!important;accent-color:var(--kit-success)}.agy-fleet-details[hidden]{display:none}
      #agy-fleet-target-pool{font:inherit;color-scheme:dark;color:${t.selectText};background-color:${t.selectBg};border:1px solid var(--kit-line);border-radius:7px;padding:6px;max-width:240px}#agy-fleet-target-pool option{color-scheme:dark;background-color:${t.selectBg};color:${t.selectText}}#agy-fleet-target-pool optgroup{color-scheme:dark;background-color:${t.selectOptgroupBg};color:${t.textMuted}}#agy-fleet-target-pool option:checked{background-color:${t.selectActiveBg};color:${t.selectText}}
      .agy-model-search-box{position:relative;display:block;width:100%;box-sizing:border-box;padding:4px 8px 8px;border-bottom:0.5px solid var(--mp-sep,rgba(255,255,255,0.09))}.agy-model-search-icon{position:absolute;left:18px;top:50%;transform:translateY(calc(-50% - 2px));width:14px;height:14px;color:var(--mp-muted,${t.textMuted});pointer-events:none;opacity:.9}.agy-model-search-input{box-sizing:border-box;width:100%;height:32px;font:inherit;font-size:13px;line-height:1.35;color:var(--mp-text,${t.selectText});background:var(--mp-field,rgba(120,120,128,0.24));border:0;border-radius:10px;padding:0 32px 0 32px;transition:box-shadow 140ms cubic-bezier(0.32,0.72,0,1),background-color 140ms cubic-bezier(0.32,0.72,0,1)}.agy-model-search-input::-webkit-search-cancel-button{display:none;-webkit-appearance:none}.agy-model-search-input::placeholder{color:var(--mp-muted,${t.textMuted});opacity:1}.agy-model-search-input:focus{outline:none;background:var(--mp-field-focus,rgba(120,120,128,0.32));box-shadow:0 0 0 2px var(--mp-accent,${t.accent})}.agy-model-search-clear{position:absolute;right:14px;top:50%;transform:translateY(calc(-50% - 2px));width:20px;height:20px;border:0;border-radius:999px;padding:0;display:inline-flex;align-items:center;justify-content:center;background:var(--mp-btn-bg,rgba(255,255,255,0.14));color:var(--mp-muted,${t.textMuted});cursor:pointer;transition:background-color 140ms cubic-bezier(0.32,0.72,0,1),color 140ms cubic-bezier(0.32,0.72,0,1)}.agy-model-search-clear[hidden]{display:none!important}.agy-model-search-clear:hover{background:var(--mp-btn-hover,rgba(255,255,255,0.22));color:var(--mp-text,${t.selectText})}.agy-model-search-clear:focus-visible{outline:2px solid var(--mp-accent,${t.accent});outline-offset:1px}.agy-model-no-results{padding:18px 12px;text-align:center;color:var(--mp-muted,${t.textMuted});font-size:12px;line-height:1.4}.agy-model-group-header{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:6px 8px 3px;padding:8px 8px 2px;border-top:0.5px solid var(--mp-sep,rgba(255,255,255,0.09));font-size:11px;font-weight:600;letter-spacing:0.015em;line-height:1.3;color:var(--mp-muted,${t.textMuted});font-variant-numeric:tabular-nums;user-select:none}.agy-model-group-header[hidden]{display:none!important}.agy-model-group-count{font-weight:500;opacity:.92}
      [data-agy-model-picker]{--mp-bg:rgba(28,28,30,0.84);--mp-bg-solid:#1c1c1e;--mp-text:#f5f5f7;--mp-muted:#a8a8b2;--mp-field:rgba(120,120,128,0.24);--mp-field-focus:rgba(120,120,128,0.32);--mp-hover:rgba(255,255,255,0.08);--mp-active:rgba(10,132,255,0.16);--mp-active-ink:#59acff;--mp-accent:#0a84ff;--mp-sep:rgba(255,255,255,0.09);--mp-border:rgba(255,255,255,0.14);--mp-highlight:rgba(255,255,255,0.10);--mp-btn-bg:rgba(255,255,255,0.10);--mp-btn-hover:rgba(255,255,255,0.16);--mp-btn-border:rgba(255,255,255,0.14);--mp-shadow:0 22px 54px rgba(0,0,0,0.56),0 2px 8px rgba(0,0,0,0.32);color-scheme:dark;font-family:${t.fontSans};color:var(--mp-text)!important;background:var(--mp-bg)!important;backdrop-filter:blur(28px) saturate(1.45);-webkit-backdrop-filter:blur(28px) saturate(1.45);border:0.5px solid var(--mp-border)!important;border-radius:18px!important;box-shadow:inset 0 1px 0 var(--mp-highlight),var(--mp-shadow)!important;padding:4px 0 6px!important;overflow-x:hidden;font-variant-numeric:tabular-nums}
      [data-agy-model-picker][data-agy-theme="light"]{--mp-bg:rgba(246,246,248,0.86);--mp-bg-solid:#f6f6f8;--mp-text:#111114;--mp-muted:#52525b;--mp-field:rgba(120,120,128,0.12);--mp-field-focus:rgba(120,120,128,0.18);--mp-hover:rgba(0,0,0,0.055);--mp-active:rgba(0,122,255,0.11);--mp-active-ink:#0052ad;--mp-accent:#007aff;--mp-sep:rgba(60,60,67,0.16);--mp-border:rgba(0,0,0,0.10);--mp-highlight:rgba(255,255,255,0.78);--mp-btn-bg:rgba(0,0,0,0.05);--mp-btn-hover:rgba(0,0,0,0.09);--mp-btn-border:rgba(0,0,0,0.12);--mp-shadow:0 18px 44px rgba(0,0,0,0.14),0 2px 8px rgba(0,0,0,0.06);color-scheme:light}
      .agy-picker-logo{display:inline-flex;flex:none;width:18px;height:18px}.agy-picker-logo svg{width:100%;height:100%;display:block}[data-agy-model-picker] [data-agy-picker-header]{display:flex;align-items:center;justify-content:flex-start!important;gap:8px;padding:6px 8px 4px 14px!important;border-bottom:0!important;font-size:13px;font-weight:600;letter-spacing:-0.01em;color:var(--mp-text)}
      [data-agy-model-picker] [data-agy-picker-header] > :not(.agy-picker-logo):not(:last-child){flex:0 0 auto!important;margin-left:0!important;margin-right:0!important;text-align:left!important}
      [data-agy-model-picker] [data-agy-picker-header] > :last-child{margin-left:auto}
      [data-agy-model-picker] [data-agy-picker-header] button{min-width:28px;min-height:28px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;color:var(--mp-muted);transition:background-color 140ms cubic-bezier(0.32,0.72,0,1),color 140ms cubic-bezier(0.32,0.72,0,1)}
      [data-agy-model-picker] [data-agy-picker-header] button:hover{background:var(--mp-hover);color:var(--mp-text)}
      [data-agy-model-picker] [data-agy-picker-header] button:focus-visible{outline:2px solid var(--mp-accent);outline-offset:1px}
      [data-agy-model-picker] [data-agy-model-row],[data-agy-model-picker] [data-agy-picker-usage]{border-radius:10px!important;min-height:32px;margin:1px 6px!important;padding:6px 10px!important;width:calc(100% - 12px)!important;box-sizing:border-box;font-size:13px;line-height:1.35;color:var(--mp-text);transition:background-color 140ms cubic-bezier(0.32,0.72,0,1),color 140ms cubic-bezier(0.32,0.72,0,1)}
      [data-agy-model-picker] [data-agy-model-row]:hover,[data-agy-model-picker] [data-agy-model-row]:focus-visible,[data-agy-model-picker] [data-agy-picker-usage]:hover,[data-agy-model-picker] [data-agy-picker-usage]:focus-visible{background:var(--mp-hover)!important}
      [data-agy-model-picker] [data-agy-model-row]:focus-visible,[data-agy-model-picker] [data-agy-picker-usage]:focus-visible{outline:2px solid var(--mp-accent)!important;outline-offset:-2px}
      [data-agy-model-picker] [data-agy-model-selected="true"]{background:var(--mp-active)!important;color:var(--mp-text)!important;font-weight:500}
      [data-agy-model-picker] [data-agy-model-selected="true"]:hover{background:rgba(10,132,255,0.22)!important}
      [data-agy-model-picker][data-agy-theme="light"] [data-agy-model-selected="true"]:hover{background:rgba(0,122,255,0.16)!important}
      [data-agy-model-picker] [data-agy-model-selected="true"] [data-agy-check-icon]{color:var(--mp-active-ink)!important}
      [data-agy-model-picker] [data-agy-model-row="custom"]{position:relative}
      [data-agy-model-picker] [data-agy-model-row="custom"]::before{content:'';position:absolute;left:10px;top:50%;width:15px;height:15px;transform:translateY(-50%);background-color:var(--mp-muted);opacity:.86;pointer-events:none;-webkit-mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M12 3 4 7.5v9L12 21l8-4.5v-9L12 3ZM12 12 4 7.5M12 12v9M12 12l8-4.5'/%3E%3C/svg%3E");mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M12 3 4 7.5v9L12 21l8-4.5v-9L12 3ZM12 12 4 7.5M12 12v9M12 12l8-4.5'/%3E%3C/svg%3E");-webkit-mask-size:contain;mask-size:contain;-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;-webkit-mask-position:center;mask-position:center;background-size:contain;background-repeat:no-repeat;background-position:center}
      [data-agy-model-picker] [data-agy-model-row="custom"]:not([data-agy-model-brand])[data-agy-model-selected="true"]::before{background-color:var(--mp-active-ink);opacity:1}
      [data-agy-model-picker] [data-agy-model-row="custom"][data-agy-model-brand="openai"]::before{-webkit-mask-image:url("data:image/svg+xml,%3Csvg fill='black' fill-rule='evenodd' viewBox='0 0 24 24' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z'%3E%3C/path%3E%3C/svg%3E");mask-image:url("data:image/svg+xml,%3Csvg fill='black' fill-rule='evenodd' viewBox='0 0 24 24' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z'%3E%3C/path%3E%3C/svg%3E");background-color:var(--mp-text);opacity:.94}
      [data-agy-model-picker] [data-agy-model-row="custom"][data-agy-model-brand="grok"]::before{-webkit-mask-image:url("data:image/svg+xml,%3Csvg fill='black' fill-rule='evenodd' viewBox='0 0 24 24' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815'%3E%3C/path%3E%3C/svg%3E");mask-image:url("data:image/svg+xml,%3Csvg fill='black' fill-rule='evenodd' viewBox='0 0 24 24' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815'%3E%3C/path%3E%3C/svg%3E");background-color:var(--mp-text);opacity:.94}
      [data-agy-model-picker] [data-agy-model-row="custom"][data-agy-model-brand]:not([data-agy-model-brand="openai"]):not([data-agy-model-brand="grok"])::before{background-color:transparent;-webkit-mask-image:none;mask-image:none;opacity:1}
      [data-agy-model-picker] [data-agy-model-row="custom"][data-agy-model-brand="deepseek"]::before{background-image:url("data:image/svg+xml,%3Csvg viewBox='0 0 24 24' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M23.748 4.482c-.254-.124-.364.113-.512.234-.051.039-.094.09-.137.136-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.156-.708-.311-.955-.65-.172-.241-.219-.51-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.093.172.187.129.323-.082.28-.18.552-.266.833-.055.179-.137.217-.329.14a5.526 5.526 0 01-1.736-1.18c-.857-.828-1.631-1.742-2.597-2.458a11.365 11.365 0 00-.689-.471c-.985-.957.13-1.743.388-1.836.27-.098.093-.432-.779-.428-.872.004-1.67.295-2.687.684a3.055 3.055 0 01-.465.137 9.597 9.597 0 00-2.883-.102c-1.885.21-3.39 1.102-4.497 2.623C.082 8.606-.231 10.684.152 12.85c.403 2.284 1.569 4.175 3.36 5.653 1.858 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.133-.284 4.994-1.86.47.234.962.327 1.78.397.63.059 1.236-.03 1.705-.128.735-.156.684-.837.419-.961-2.155-1.004-1.682-.595-2.113-.926 1.096-1.296 2.746-2.642 3.392-7.003.05-.347.007-.565 0-.845-.004-.17.035-.237.23-.256a4.173 4.173 0 001.545-.475c1.396-.763 1.96-2.015 2.093-3.517.02-.23-.004-.467-.247-.588zM11.581 18c-2.089-1.642-3.102-2.183-3.52-2.16-.392.024-.321.471-.235.763.09.288.207.486.371.739.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.167-1.361-.802-2.5-1.86-3.301-3.307-.774-1.393-1.224-2.887-1.298-4.482-.02-.386.093-.522.477-.592a4.696 4.696 0 011.529-.039c2.132.312 3.946 1.265 5.468 2.774.868.86 1.525 1.887 2.202 2.891.72 1.066 1.494 2.082 2.48 2.914.348.292.625.514.891.677-.802.09-2.14.11-3.054-.614zm1-6.44a.306.306 0 01.415-.287.302.302 0 01.2.288.306.306 0 01-.31.307.303.303 0 01-.304-.308zm3.11 1.596c-.2.081-.399.151-.59.16a1.245 1.245 0 01-.798-.254c-.274-.23-.47-.358-.552-.758a1.73 1.73 0 01.016-.588c.07-.327-.008-.537-.239-.727-.187-.156-.426-.199-.688-.199a.559.559 0 01-.254-.078c-.11-.054-.2-.19-.114-.358.028-.054.16-.186.192-.21.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.391.451.462.576.685.914.176.265.336.537.445.848.067.195-.019.354-.25.452z' fill='%234D6BFE'%3E%3C/path%3E%3C/svg%3E")}
      [data-agy-model-picker] [data-agy-model-row="custom"][data-agy-model-brand="claude"]::before{background-image:url("data:image/svg+xml,%3Csvg viewBox='0 0 24 24' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z' fill='%23D97757' fill-rule='nonzero'%3E%3C/path%3E%3C/svg%3E")}
      [data-agy-model-picker] [data-agy-model-row="custom"][data-agy-model-brand="hunyuan"]::before{background-image:url("data:image/svg+xml,%3Csvg viewBox='0 0 24 24' xmlns='http://www.w3.org/2000/svg'%3E%3Ccircle cx='12' cy='12' fill='%230055E9' r='12'%3E%3C/circle%3E%3Cpath d='M12 0c.518 0 1.028.033 1.528.096A6.188 6.188 0 0112.12 12.28l-.12.001c-2.99 0-5.242 2.179-5.554 5.11-.223 2.086.353 4.412 2.242 6.146C3.672 22.1 0 17.479 0 12 0 5.373 5.373 0 12 0z' fill='%23A8DFF5'%3E%3C/path%3E%3Cpath d='M5.286 5a2.438 2.438 0 01.682 3.38c-3.962 5.966-3.215 10.743 2.648 15.136C3.636 22.056 0 17.452 0 12c0-1.787.39-3.482 1.09-5.006.253-.435.525-.872.817-1.311A2.438 2.438 0 015.286 5z' fill='%230055E9'%3E%3C/path%3E%3Cpath d='M12.98.04c.272.021.543.053.81.093.583.106 1.117.254 1.538.44 6.638 2.927 8.07 10.052 1.748 15.642a4.125 4.125 0 01-5.822-.358c-1.51-1.706-1.3-4.184.357-5.822.858-.848 3.108-1.223 4.045-2.441 1.257-1.634 2.122-6.009-2.523-7.506L12.98.039z' fill='%2300BCFF'%3E%3C/path%3E%3Cpath d='M13.528.096A6.187 6.187 0 0112 12.281a5.75 5.75 0 00-1.71.255c.147-.905.595-1.784 1.321-2.501.858-.848 3.108-1.223 4.045-2.441 1.27-1.651 2.14-6.104-2.676-7.554.184.014.367.033.548.056z' fill='%23ECECEE'%3E%3C/path%3E%3C/svg%3E")}
      [data-agy-model-picker] [data-agy-model-row="custom"][data-agy-model-brand="subq"]::before{background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'%3E%3Crect width='16' height='16' fill='%23FFE237'/%3E%3Crect x='16' y='16' width='16' height='16' fill='%23999489'/%3E%3Crect x='32' width='16' height='16' fill='%23EB521E'/%3E%3Crect y='32' width='16' height='16' fill='%233F7D31'/%3E%3Crect x='32' y='32' width='16' height='16' fill='%230834BC'/%3E%3C/svg%3E")}
      [data-agy-model-picker] [data-agy-model-row="custom"][data-agy-model-brand="gemini"]::before{background-image:url("data:image/svg+xml,%3Csvg viewBox='0 0 24 24' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z' fill='%233186FF'%3E%3C/path%3E%3Cpath d='M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z' fill='url(%23gm0)'%3E%3C/path%3E%3Cpath d='M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z' fill='url(%23gm1)'%3E%3C/path%3E%3Cpath d='M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z' fill='url(%23gm2)'%3E%3C/path%3E%3Cdefs%3E%3ClinearGradient gradientUnits='userSpaceOnUse' id='gm0' x1='7' x2='11' y1='15.5' y2='12'%3E%3Cstop stop-color='%2308B962'%3E%3C/stop%3E%3Cstop offset='1' stop-color='%2308B962' stop-opacity='0'%3E%3C/stop%3E%3C/linearGradient%3E%3ClinearGradient gradientUnits='userSpaceOnUse' id='gm1' x1='8' x2='11.5' y1='5.5' y2='11'%3E%3Cstop stop-color='%23F94543'%3E%3C/stop%3E%3Cstop offset='1' stop-color='%23F94543' stop-opacity='0'%3E%3C/stop%3E%3C/linearGradient%3E%3ClinearGradient gradientUnits='userSpaceOnUse' id='gm2' x1='3.5' x2='17.5' y1='13.5' y2='12'%3E%3Cstop stop-color='%23FABC12'%3E%3C/stop%3E%3Cstop offset='.46' stop-color='%23FABC12' stop-opacity='0'%3E%3C/stop%3E%3C/linearGradient%3E%3C/defs%3E%3C/svg%3E")}
      [data-agy-model-picker] [data-agy-model-row="custom"][data-agy-model-brand="qwen"]::before{background-image:url("data:image/svg+xml,%3Csvg viewBox='0 0 24 24' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M19.713 2.825h-5.907c0-.251-.066-.503-.196-.728L12.819.728A1.46 1.46 0 0 0 11.559 0h-1.58c-.52 0-1 .275-1.26.728l-2.42 4.19a1.45 1.45 0 0 0 0 1.453l.791 1.37c.26.448.74.727 1.26.727h11.36c.52 0 1-.275 1.26-.728l.79-1.37a1.45 1.45 0 0 0 0-1.451l-.79-1.37a1.46 1.46 0 0 0-1.26-.728zM.195 9.905l2.951 5.115a1.46 1.46 0 0 0-.531.531l-.791 1.37a1.45 1.45 0 0 0 0 1.452l.79 1.37c.26.448.74.727 1.26.727h4.84c.52 0 1-.275 1.26-.728l.79-1.37a1.45 1.45 0 0 0 0-1.451L5.086 7.083a1.46 1.46 0 0 0-1.26-.728h-1.58c-.52 0-1 .276-1.26.728l-.79 1.37a1.45 1.45 0 0 0 0 1.452m15.888 13.367 2.951-5.115c.217.125.469.196.728.196h1.582c.52 0 1-.275 1.26-.728l.79-1.37a1.45 1.45 0 0 0 0-1.451l-2.42-4.191a1.46 1.46 0 0 0-1.259-.728h-1.582c-.52 0-1 .276-1.259.728l-5.678 9.838a1.45 1.45 0 0 0 0 1.452l.79 1.37c.26.448.74.727 1.26.727h1.582c.52 0 1-.275 1.26-.728z' fill='%23082dff'%3E%3C/path%3E%3C/svg%3E")}
      [data-agy-model-picker] [data-agy-model-row="custom"][data-agy-model-brand="mistral"]::before{background-image:url("data:image/svg+xml,%3Csvg viewBox='0 0 24 24' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M3.428 3.4h3.429v3.428H3.428V3.4zm13.714 0h3.43v3.428h-3.43V3.4z' fill='gold'%3E%3C/path%3E%3Cpath d='M3.428 6.828h6.857v3.429H3.429V6.828zm10.286 0h6.857v3.429h-6.857V6.828z' fill='%23FFAF00'%3E%3C/path%3E%3Cpath d='M3.428 10.258h17.144v3.428H3.428v-3.428z' fill='%23FF8205'%3E%3C/path%3E%3Cpath d='M3.428 13.686h3.429v3.428H3.428v-3.428zm6.858 0h3.429v3.428h-3.429v-3.428zm6.856 0h3.43v3.428h-3.43v-3.428z' fill='%23FA500F'%3E%3C/path%3E%3Cpath d='M0 17.114h10.286v3.429H0v-3.429zm13.714 0H24v3.429H13.714v-3.429z' fill='%23E10500'%3E%3C/path%3E%3C/svg%3E")}
      [data-agy-model-picker] [data-agy-model-row="custom"][data-agy-model-brand="minimax"]::before{background-image:url("data:image/svg+xml,%3Csvg viewBox='0 0 24 24' xmlns='http://www.w3.org/2000/svg'%3E%3Cdefs%3E%3ClinearGradient id='mm0' x1='0%25' x2='100.182%25' y1='50.057%25' y2='50.057%25'%3E%3Cstop offset='0%25' stop-color='%23E2167E'%3E%3C/stop%3E%3Cstop offset='100%25' stop-color='%23FE603C'%3E%3C/stop%3E%3C/linearGradient%3E%3C/defs%3E%3Cpath d='M16.278 2c1.156 0 2.093.927 2.093 2.07v12.501a.74.74 0 00.744.709.74.74 0 00.743-.709V9.099a2.06 2.06 0 012.071-2.049A2.06 2.06 0 0124 9.1v6.561a.649.649 0 01-.652.645.649.649 0 01-.653-.645V9.1a.762.762 0 00-.766-.758.762.762 0 00-.766.758v7.472a2.037 2.037 0 01-2.048 2.026 2.037 2.037 0 01-2.048-2.026v-12.5a.785.785 0 00-.788-.753.785.785 0 00-.789.752l-.001 15.904A2.037 2.037 0 0113.441 22a2.037 2.037 0 01-2.048-2.026V18.04c0-.356.292-.645.652-.645.36 0 .652.289.652.645v1.934c0 .263.142.506.372.638.23.131.514.131.744 0a.734.734 0 00.372-.638V4.07c0-1.143.937-2.07 2.093-2.07zm-5.674 0c1.156 0 2.093.927 2.093 2.07v11.523a.648.648 0 01-.652.645.648.648 0 01-.652-.645V4.07a.785.785 0 00-.789-.78.785.785 0 00-.789.78v14.013a2.06 2.06 0 01-2.07 2.048 2.06 2.06 0 01-2.071-2.048V9.1a.762.762 0 00-.766-.758.762.762 0 00-.766.758v3.8a2.06 2.06 0 01-2.071 2.049A2.06 2.06 0 010 12.9v-1.378c0-.357.292-.646.652-.646.36 0 .653.29.653.646V12.9c0 .418.343.757.766.757s.766-.339.766-.757V9.099a2.06 2.06 0 012.07-2.048 2.06 2.06 0 012.071 2.048v8.984c0 .419.343.758.767.758.423 0 .766-.339.766-.758V4.07c0-1.143.937-2.07 2.093-2.07z' fill='url(%23mm0)' fill-rule='nonzero'%3E%3C/path%3E%3C/svg%3E")}
      [data-agy-model-picker] [data-agy-model-row="custom"][data-agy-model-brand="kimi"]::before{background-image:url("data:image/svg+xml,%3Csvg viewBox='0 0 24 24' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M21.846 0a1.923 1.923 0 110 3.846H20.15a.226.226 0 01-.227-.226V1.923C19.923.861 20.784 0 21.846 0z' fill='%231783FF'%3E%3C/path%3E%3Cpath d='M11.065 11.199l7.257-7.2c.137-.136.06-.41-.116-.41H14.3a.164.164 0 00-.117.051l-7.82 7.756c-.122.12-.302.013-.302-.179V3.82c0-.127-.083-.23-.185-.23H3.186c-.103 0-.186.103-.186.23V19.77c0 .128.083.23.186.23h2.69c.103 0 .186-.102.186-.23v-3.25c0-.069.025-.135.069-.178l2.424-2.406a.158.158 0 01.205-.023l6.484 4.772a7.677 7.677 0 003.453 1.283c.108.012.2-.095.2-.23v-3.06c0-.117-.07-.212-.164-.227a5.028 5.028 0 01-2.027-.807l-5.613-4.064c-.117-.078-.132-.279-.028-.381z' fill='%23f5f5f7'%3E%3C/path%3E%3C/svg%3E")}
      [data-agy-model-picker][data-agy-theme="light"] [data-agy-model-row="custom"][data-agy-model-brand="kimi"]::before{background-image:url("data:image/svg+xml,%3Csvg viewBox='0 0 24 24' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M21.846 0a1.923 1.923 0 110 3.846H20.15a.226.226 0 01-.227-.226V1.923C19.923.861 20.784 0 21.846 0z' fill='%231783FF'%3E%3C/path%3E%3Cpath d='M11.065 11.199l7.257-7.2c.137-.136.06-.41-.116-.41H14.3a.164.164 0 00-.117.051l-7.82 7.756c-.122.12-.302.013-.302-.179V3.82c0-.127-.083-.23-.185-.23H3.186c-.103 0-.186.103-.186.23V19.77c0 .128.083.23.186.23h2.69c.103 0 .186-.102.186-.23v-3.25c0-.069.025-.135.069-.178l2.424-2.406a.158.158 0 01.205-.023l6.484 4.772a7.677 7.677 0 003.453 1.283c.108.012.2-.095.2-.23v-3.06c0-.117-.07-.212-.164-.227a5.028 5.028 0 01-2.027-.807l-5.613-4.064c-.117-.078-.132-.279-.028-.381z' fill='%23111114'%3E%3C/path%3E%3C/svg%3E")}
      [data-agy-model-picker] [data-agy-picker-usage]{margin-top:4px!important}
      [data-agy-model-picker] [data-agy-picker-footer]{padding:8px 10px 6px 16px!important;border-top:0.5px solid var(--mp-sep)!important;margin-top:4px}
      [data-agy-model-picker] [data-agy-picker-cta]{border-radius:999px!important;min-height:28px;padding:0 12px!important;background:var(--mp-btn-bg)!important;border:0.5px solid var(--mp-btn-border)!important;color:var(--mp-text)!important;font-size:12px!important;font-weight:500!important;transition:background-color 140ms cubic-bezier(0.32,0.72,0,1)}
      [data-agy-model-picker] [data-agy-picker-cta]:hover{background:var(--mp-btn-hover)!important}
      [data-agy-model-picker] [data-agy-picker-cta]:focus-visible{outline:2px solid var(--mp-accent)!important;outline-offset:2px}
      [data-agy-model-picker] [role="separator"],[data-agy-model-picker] hr{border-color:var(--mp-sep)!important;background-color:var(--mp-sep)!important;opacity:1}
      @media(max-width:640px){.agy-grid{grid-template-columns:1fr}#agy-modal-card{padding:16px}.agy-card>.agy-row{padding:12px}.agy-row .agy-actions{width:100%}.agy-control-bar{flex-direction:column;align-items:stretch}.agy-search-wrap{flex:1 1 auto}}
      @media(prefers-reduced-transparency:reduce){#agy-modal-overlay{background:rgba(5,5,7,0.92);backdrop-filter:none;-webkit-backdrop-filter:none}#agy-modal-overlay[data-agy-theme="light"]{background:rgba(242,242,247,0.94)}[data-agy-model-picker]{background:var(--mp-bg-solid)!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important}}
      @media(prefers-contrast:more){#agy-custom-models-section,#agy-modal-overlay{--kit-line:rgba(255,255,255,0.42);--kit-line-soft:rgba(255,255,255,0.28)}#agy-custom-models-section[data-agy-theme="light"],#agy-modal-overlay[data-agy-theme="light"]{--kit-line:rgba(0,0,0,0.45);--kit-line-soft:rgba(0,0,0,0.28);--kit-muted:#1c1c1e}#agy-modal-overlay #agy-modal-card{border-width:1px;border-color:var(--kit-line)}#agy-custom-models-section input:focus-visible,#agy-modal-overlay input:focus-visible,#agy-modal-overlay select:focus-visible,#agy-modal-overlay textarea:focus-visible{outline:2px solid var(--kit-accent);outline-offset:1px}[data-agy-model-picker]{--mp-border:rgba(255,255,255,0.42);--mp-sep:rgba(255,255,255,0.28);--mp-field:rgba(120,120,128,0.42);background:var(--mp-bg-solid)!important}[data-agy-model-picker][data-agy-theme="light"]{--mp-border:rgba(0,0,0,0.45);--mp-sep:rgba(0,0,0,0.28);--mp-field:rgba(0,0,0,0.10)}}
      @media(prefers-reduced-motion:reduce){#agy-custom-models-section .agy-switch,#agy-custom-models-section .agy-switch::before,#agy-custom-models-section .agy-btn,#agy-modal-overlay .agy-btn,.agy-row,.agy-select-trigger,.agy-select-chevron,.agy-select-option,.agy-model-search-input,.agy-model-search-clear,[data-agy-model-picker] [data-agy-model-row],[data-agy-model-picker] [data-agy-picker-usage],[data-agy-model-picker] [data-agy-picker-header] button,[data-agy-model-picker] [data-agy-picker-cta],#agy-custom-models-section input,#agy-modal-overlay input,#agy-modal-overlay select,#agy-modal-overlay textarea{transition:none!important}}
    `;
    document.head.append(style);
    document.addEventListener('click', (event) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest?.('.agy-select-wrap')) closeAllCustomSelects();
    });
  }
  function openModal(title: string): { body: HTMLElement; status: HTMLElement; close: () => void } {
    cancelModalOperation?.();
    cancelModalOperation = undefined;
    document.getElementById('agy-modal-overlay')?.remove();
    const previousFocus = document.activeElement as HTMLElement | null;
    const overlay = element('div');
    overlay.id = 'agy-modal-overlay';
    applyHostTheme(overlay);
    const card = element('div');
    card.id = 'agy-modal-card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', 'agy-modal-title');
    const header = element('div', 'agy-toolbar');
    const heading = element('h2', '', title);
    heading.id = 'agy-modal-title';
    const close = () => {
      if (!overlay.isConnected) return;
      cancelModalOperation?.();
      cancelModalOperation = undefined;
      overlay.remove();
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
    header.append(heading, button('Close', close, undefined, false, { icon: UI_ICONS.close, className: 'agy-btn-ghost agy-btn-compact' }));
    const body = element('div');
    const status = statusNode();
    card.append(header, body, status);
    overlay.append(card);
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) close();
    });
    overlay.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
      if (event.key !== 'Tab') return;
      const controls = Array.from(
        card.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select,textarea,summary'),
      );
      const first = controls[0],
        last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    });
    document.body.append(overlay);
    header.querySelector('button')?.focus();
    return { body, status, close };
  }

  function createGoogleAccountPanel(
    parent: HTMLElement,
    initialAccounts: GoogleAccountEntry[],
    modelName?: string,
  ): () => GoogleAccountEntry[] {
    let accounts = initialAccounts.map((account) => ({ ...account }));
    const locallyEdited = new Set<string>();
    let accountOperationAttempt = 0;
    let accountOperationPending = false;
    const panel = element('details');
    panel.open = true;
    panel.append(element('summary', '', 'Google accounts'));
    panel.append(
      element(
        'p',
        'agy-muted',
        'Add up to 50 accounts you own using Antigravity sign-in, your Desktop OAuth client, or a credential file. Save the model to retain changes. Existing secrets stay masked. Prepare account checks the Cloud Code project and may activate the available free tier.',
      ),
    );
    const list = element('div');
    list.id = 'agy-google-accounts-list';
    const editor = element('div');
    const status = statusNode();
    const randomId = () => {
      const rand =
        typeof globalThis.crypto?.randomUUID === 'function'
          ? globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)
          : Array.from(globalThis.crypto.getRandomValues(new Uint8Array(6)), (b) =>
              b.toString(16).padStart(2, '0'),
            ).join('');
      return `account-${Date.now()}-${rand}`;
    };
    const addAccount = (account: GoogleAccountEntry) => {
      if (!account.id || (!account.refreshToken && !account.accessToken))
        throw new Error('An account needs an ID and a refresh token or access token.');
      if (account.refreshToken && !account.clientId)
        throw new Error('An OAuth client ID is required with a refresh token.');
      const index = accounts.findIndex((value) => value.id === account.id);
      if (index < 0) {
        if (accounts.length >= 50) throw new Error('A model can contain at most 50 Google accounts.');
        accounts.push(account);
      } else accounts[index] = account;
      locallyEdited.add(account.id);
      renderAccounts();
    };
    function editAccount(account?: GoogleAccountEntry): void {
      editor.replaceChildren();
      editor.append(element('h3', '', account ? 'Edit account' : 'Add account credentials'));
      const accountGrid = element('div', 'agy-grid');
      const id = field(accountGrid, 'Account ID', 'agy-account-id', account?.id || randomId());
      const label = field(accountGrid, 'Label', 'agy-account-label', account?.label || '');
      const clientId = field(accountGrid, 'Desktop OAuth client ID', 'agy-account-client-id', account?.clientId || '');
      const clientSecret = field(
        accountGrid,
        'OAuth client secret (if required)',
        'agy-account-client-secret',
        account?.clientSecret || '',
        'password',
      );
      const refresh = field(
        accountGrid,
        'Refresh token',
        'agy-account-refresh-token',
        account?.refreshToken || '',
        'password',
      );
      const access = field(
        accountGrid,
        'Access token (optional with refresh token)',
        'agy-account-access-token',
        account?.accessToken || '',
        'password',
      );
      const expires = field(
        accountGrid,
        'Access token expiry (Unix milliseconds)',
        'agy-account-expires-at',
        account?.expiresAt != null ? String(account.expiresAt) : '',
        'number',
      );
      const project = field(accountGrid, 'Cloud project (optional)', 'agy-account-project', account?.project || '');
      editor.append(accountGrid);
      const actions = element('div', 'agy-actions');
      actions.append(
        button(
          'Apply account',
          () => {
            const accountId = id.value.trim();
            if (account && accountId !== account.id && accounts.some((value) => value.id === accountId))
              throw new Error('That account ID already exists.');
            const updated: GoogleAccountEntry = {
              id: accountId,
              label: label.value.trim(),
              clientId: clientId.value.trim(),
              clientSecret: clientSecret.value.trim(),
              refreshToken: refresh.value.trim(),
              accessToken: access.value.trim(),
              expiresAt: readNumber(expires, 'Token expiry', 1),
              project: project.value.trim(),
              authMode: account?.authMode,
              cloudCodeEndpoint: account?.cloudCodeEndpoint,
              enabled: account?.enabled !== false,
            };
            // IDs bind masked secrets to their stored record, so changing an existing ID requires fresh credentials.
            if (
              account &&
              accountId !== account.id &&
              [updated.refreshToken, updated.accessToken, updated.clientSecret].some((value) => value?.includes('***'))
            )
              throw new Error('Keep the account ID unchanged when using masked credentials.');
            addAccount(updated);
            if (account && accountId !== account.id) accounts = accounts.filter((value) => value.id !== account.id);
            editor.replaceChildren();
            renderAccounts();
            setStatus(status, 'Account updated. Save the model to keep these changes.');
          },
          status,
        ),
        button('Cancel account edit', () => editor.replaceChildren(), status),
      );
      editor.append(actions);
    }
    function renderAccounts(): void {
      list.replaceChildren();
      if (!accounts.length) list.append(element('p', 'agy-muted', 'No Google accounts configured.'));
      for (const account of accounts) {
        const row = element('div', 'agy-row');
        const info = element('div', 'agy-row-info');
        info.append(
          element('strong', '', account.label || account.id),
          element(
            'div',
            'agy-muted',
            `${account.id} · ${account.enabled === false ? 'Disabled' : 'Enabled'}${account.project ? ` · ${account.project}` : ''}`,
          ),
        );
        const actions = element('div', 'agy-actions');
        actions.append(
          button('Edit account', () => editAccount(account), status),
          button(
            account.enabled === false ? 'Enable account' : 'Disable account',
            () => {
              account.enabled = account.enabled === false;
              renderAccounts();
            },
            status,
          ),
          button(
            'Test account',
            async () => {
              setStatus(status, 'Checking account access and quota…');
              const result = await ipcRenderer.invoke(
                'storage:google-test-account',
                modelName && !locallyEdited.has(account.id)
                  ? { modelName, accountId: account.id }
                  : { account, ...(modelName ? { modelName } : {}) },
              );
              requireSuccess(result);
              setStatus(
                status,
                result.message ||
                  (result.quota
                    ? `Account verified. Quota: ${JSON.stringify(result.quota)}`
                    : 'Account verified. Generation was not tested.'),
              );
            },
            status,
          ),
          button(
            'Prepare account',
            async () => {
              if (accountOperationPending)
                throw new Error('Wait for the current Google account operation or cancel it.');
              accountOperationPending = true;
              const attempt = ++accountOperationAttempt;
              const cancel = () => {
                accountOperationAttempt++;
                void ipcRenderer.invoke('storage:google-login-cancel').catch(() => {});
              };
              cancelModalOperation = cancel;
              try {
                setStatus(status, 'Preparing account access and Cloud Code project…');
                const result = await ipcRenderer.invoke('storage:google-account-prepare', {
                  ...(modelName && !locallyEdited.has(account.id)
                    ? { modelName, accountId: account.id }
                    : { account, ...(modelName ? { modelName } : {}) }),
                  allowOnboard: true,
                });
                if (!panel.isConnected || accountOperationAttempt !== attempt) return;
                requireSuccess(result);
                if (!accounts.some((value) => value.id === account.id)) return;
                if (!result.account || result.account.id !== account.id)
                  throw new Error('Account preparation did not return the selected account.');
                addAccount({ ...account, ...(result.account as GoogleAccountEntry) });
                setStatus(
                  status,
                  result.message ||
                    'Account prepared. Save the model to retain the project. Generation was not tested.',
                );
              } finally {
                accountOperationPending = false;
                if (cancelModalOperation === cancel) cancelModalOperation = undefined;
              }
            },
            status,
          ),
          button(
            'Remove account',
            () => {
              accounts = accounts.filter((value) => value.id !== account.id);
              locallyEdited.delete(account.id);
              renderAccounts();
            },
            status,
          ),
        );
        row.append(info, actions);
        list.append(row);
      }
    }
    const actions = element('div', 'agy-actions');
    actions.append(
      button('Add account', () => editAccount(), status),
      button(
        'Pool status',
        async () => {
          const result = await ipcRenderer.invoke('storage:google-pool-status');
          if (result?.success === false) requireSuccess(result);
          setStatus(status, JSON.stringify(result, null, 2));
        },
        status,
      ),
    );
    const login = element('details');
    login.append(element('summary', '', 'Sign in with Google'));
    const loginMode = selectField(
      login,
      'Sign-in method',
      'agy-google-login-auth-mode',
      [
        ['antigravity', 'Antigravity account'],
        ['custom', 'My Desktop OAuth client'],
      ],
      'antigravity',
    );
    const loginHelp = element('p', 'agy-muted');
    login.append(loginHelp);
    const loginLabel = field(login, 'Account label', 'agy-google-login-label');
    const loginClient = field(login, 'Desktop OAuth client ID', 'agy-google-login-client-id');
    const loginSecret = field(
      login,
      'OAuth client secret (if required)',
      'agy-google-login-client-secret',
      '',
      'password',
    );
    const updateLoginMode = () => {
      const native = loginMode.value === 'antigravity';
      loginClient.closest('label')!.hidden = native;
      loginSecret.closest('label')!.hidden = native;
      loginHelp.textContent = native
        ? 'Sign in through your browser using the installed Antigravity app’s OAuth client. This prepares your Cloud Code project and may activate the available free tier. A recognized Antigravity installation is required. Repeat for each account, then save the model. Generation must be tested separately.'
        : 'Enter a Desktop OAuth client from your Google Cloud project. Your project and account must have access to the configured Cloud Code service. Repeat Sign in with Google for each account, then save the model.';
    };
    loginMode.addEventListener('change', updateLoginMode);
    updateLoginMode();
    const loginActions = element('div', 'agy-actions');
    loginActions.append(
      button(
        'Sign in with Google',
        async () => {
          const authMode = loginMode.value === 'custom' ? 'custom' : 'antigravity';
          if (authMode === 'custom' && !loginClient.value.trim())
            throw new Error('Enter your Desktop OAuth client ID.');
          if (accountOperationPending) throw new Error('Wait for the current Google account operation or cancel it.');
          accountOperationPending = true;
          const attempt = ++accountOperationAttempt;
          const cancel = () => {
            accountOperationAttempt++;
            void ipcRenderer.invoke('storage:google-login-cancel').catch(() => {});
          };
          cancelModalOperation = cancel;
          for (const input of [loginMode, loginLabel, loginClient, loginSecret]) input.disabled = true;
          setStatus(
            status,
            authMode === 'antigravity'
              ? 'Complete consent in your browser, then wait for account preparation. Browser login expires after two minutes.'
              : 'Complete consent in your browser. This login expires after two minutes.',
          );
          try {
            const result = await ipcRenderer.invoke('storage:google-login', {
              authMode,
              ...(authMode === 'custom'
                ? { clientId: loginClient.value.trim(), clientSecret: loginSecret.value.trim() || undefined }
                : {}),
              label: loginLabel.value.trim() || undefined,
            });
            if (!panel.isConnected || accountOperationAttempt !== attempt) return;
            requireSuccess(result);
            if (!result.account) throw new Error('Google login did not return an account.');
            addAccount(result.account as GoogleAccountEntry);
            loginSecret.value = '';
            setStatus(
              status,
              'Account authorized. Save the model within 10 minutes to retain it; otherwise sign in again. Use Test account to check service access and quota, then Test generation to verify a model response.',
            );
          } finally {
            accountOperationPending = false;
            for (const input of [loginMode, loginLabel, loginClient, loginSecret]) input.disabled = false;
            if (cancelModalOperation === cancel) cancelModalOperation = undefined;
          }
        },
        status,
      ),
      button(
        'Cancel Google login',
        async () => {
          accountOperationAttempt++;
          requireSuccess(await ipcRenderer.invoke('storage:google-login-cancel'));
          cancelModalOperation = undefined;
          setStatus(status, 'Google login cancelled.');
        },
        status,
      ),
    );
    login.append(loginActions);
    const importer = element('details');
    importer.append(element('summary', '', 'Import account credentials'));
    importer.append(
      element(
        'p',
        'agy-muted',
        'Import your own authorized_user JSON, an account object, or an accounts array. Importing does not open a browser or make network requests.',
      ),
    );
    const accountJson = jsonField(importer, 'Account JSON', 'agy-google-account-json', undefined);
    const file = field(importer, 'Credential JSON file', 'agy-google-account-file', '', 'file');
    file.accept = '.json,application/json';
    file.addEventListener('change', async () => {
      try {
        const selected = file.files?.[0];
        if (!selected) return;
        if (selected.size > 512 * 1024) throw new Error('Account files must be smaller than 512 KB.');
        accountJson.value = await selected.text();
      } catch (error) {
        setStatus(status, String(error), true);
      }
    });
    importer.append(
      button(
        'Import accounts',
        () => {
          let data: unknown;
          try {
            data = JSON.parse(accountJson.value);
          } catch {
            throw new Error('Account credentials must be valid JSON.');
          }
          const root = data as { accounts?: unknown[]; googleAccounts?: unknown[] };
          const values = Array.isArray(data) ? data : root?.accounts || root?.googleAccounts || [data];
          if (!Array.isArray(values) || !values.length || values.length + accounts.length > 50)
            throw new Error('Import between 1 and 50 accounts.');
          const incoming = values.map((value) => {
            if (!value || typeof value !== 'object' || Array.isArray(value))
              throw new Error('Each account must be a JSON object.');
            const entry = value as Record<string, unknown>;
            const text = (key: string, alternate = key): string => String(entry[key] || entry[alternate] || '');
            const account: GoogleAccountEntry = {
              id: text('id') || randomId(),
              label: text('label', 'accountEmail') || 'Imported account',
              refreshToken: text('refreshToken', 'refresh_token'),
              accessToken: text('accessToken', 'access_token'),
              clientId: text('clientId', 'client_id'),
              clientSecret: text('clientSecret', 'client_secret'),
              project: text('project', 'quota_project_id'),
              ...(entry.authMode === 'custom' || entry.authMode === 'antigravity' ? { authMode: entry.authMode } : {}),
              ...(entry.cloudCodeEndpoint ? { cloudCodeEndpoint: text('cloudCodeEndpoint') } : {}),
              enabled: entry.enabled !== false,
              ...(entry.expiresAt != null ? { expiresAt: Number(entry.expiresAt) } : {}),
            };
            if (!account.refreshToken && !account.accessToken)
              throw new Error('An imported account must contain a refresh token or access token.');
            if (account.refreshToken && !account.clientId)
              throw new Error('An imported refresh token requires its OAuth client ID.');
            return account;
          });
          for (const account of incoming) addAccount(account);
          accountJson.value = '';
          file.value = '';
          setStatus(status, `Imported ${incoming.length} accounts. Save the model to encrypt and retain them.`);
        },
        status,
      ),
    );
    panel.append(list, actions, editor, login, importer, status);
    parent.append(panel);
    renderAccounts();
    return () => accounts.map((account) => ({ ...account }));
  }
  const nonSettingsContent =
    '#agy-custom-models-section,#agy-modal-overlay,button,nav,[role="tablist"],article,[role="article"],pre,code,' +
    '[data-testid="conversation-view"],[data-testid="autoscroll-viewport"],[role="log"]';
  function isSettingsContent(node: HTMLElement): boolean {
    if (node.closest(nonSettingsContent)) return false;
    for (let ancestor: HTMLElement | null = node; ancestor; ancestor = ancestor.parentElement) {
      if (ancestor.hidden || ancestor.getAttribute('aria-hidden') === 'true') return false;
      const style = window.getComputedStyle(ancestor);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
    }
    return true;
  }
  function findRefreshButton(root: ParentNode): HTMLButtonElement | null {
    return (
      Array.from(root.querySelectorAll('button')).find(
        (node) =>
          !node.closest('#agy-custom-models-section') &&
          isSettingsContent(node.parentElement || node) &&
          (node.textContent?.trim() === 'Refresh' ||
            /refresh quota/i.test(`${node.getAttribute('aria-label') || ''} ${node.title || ''}`)),
      ) || null
    );
  }
  async function modelsChanged(): Promise<void> {
    const restore = captureScrollPosition(document.getElementById('agy-custom-models-section') || document.body);
    fleetEpoch++;
    quotaCache.clear();
    customModelsCache.ts = 0;
    await renderCustomModelsList();
    const mount = findSettingsMount();
    if (mount) findRefreshButton(mount)?.click();
    restore();
  }
  function uniqueName(base: string): string {
    let name = base,
      index = 2;
    while (modelList.some((model) => model.name === name)) name = `${base}-${index++}`;
    return name;
  }
  function captureScrollPosition(node: HTMLElement): () => void {
    const positions = new Map<HTMLElement, { top: number; left: number }>();
    for (let parent: HTMLElement | null = node; parent; parent = parent.parentElement)
      positions.set(parent, { top: parent.scrollTop, left: parent.scrollLeft });
    const scrollingElement = document.scrollingElement as HTMLElement | null;
    if (scrollingElement && !positions.has(scrollingElement))
      positions.set(scrollingElement, { top: scrollingElement.scrollTop, left: scrollingElement.scrollLeft });
    return () => {
      for (const [element, position] of positions) {
        if (!element.isConnected) continue;
        element.scrollTop = position.top;
        element.scrollLeft = position.left;
      }
    };
  }
  function openDeleteModelModal(model: CustomModelEntry): void {
    const { body, status, close } = openModal('Delete model');
    body.append(
      element('p', '', `Delete “${model.displayName || model.name}”?`),
      element('p', 'agy-muted', 'This removes the saved model configuration from this app.'),
    );
    const actions = element('div', 'agy-actions');
    actions.append(
      button('Cancel', close),
      button(
        'Delete model',
        async () => {
          const visibleRows = Array.from(document.querySelectorAll<HTMLElement>('#agy-custom-models-content [data-model-name]'));
          const deletedIndex = visibleRows.findIndex((row) => row.dataset.modelName === model.name);
          const adjacentNames = [...visibleRows.slice(deletedIndex + 1), ...visibleRows.slice(0, deletedIndex).reverse()]
            .map((row) => row.dataset.modelName);
          setStatus(status, 'Deleting model…');
          requireSuccess(await storageAPI.deleteCustomModel(model.name));
          // The user may have closed this dialog while storage was updating.
          const dialogStillOpen = body.isConnected;
          if (dialogStillOpen) close();
          const focusAfterClose = document.activeElement;
          await modelsChanged();
          if (dialogStillOpen && !document.getElementById('agy-modal-overlay') &&
            (document.activeElement === document.body || document.activeElement === focusAfterClose)) {
            const remainingRows = Array.from(document.querySelectorAll<HTMLElement>('#agy-custom-models-content [data-model-name]'));
            const adjacentRow = adjacentNames.map((name) => remainingRows.find((row) => row.dataset.modelName === name)).find(Boolean);
            const nextFocus = Array.from(adjacentRow?.querySelectorAll<HTMLButtonElement>('button') || [])
              .find((button) => button.textContent === 'Delete') || document.getElementById('agy-add-model');
            nextFocus?.focus({ preventScroll: true });
          }
        },
        status,
        true,
      ),
    );
    body.append(actions);
  }
  const quotaCache = new Map<string, { quota?: AccountQuota; error?: string; at: number }>();
  let fleetEpoch = 0;
  let fleetBusy = false;
  let fleetError = '';
  let fleetCollapsed = false;
  let fleetTargetPool = '';
  try { fleetCollapsed = localStorage.getItem('agy_google_fleet_collapsed') === 'true'; } catch {}
  let fleetRefreshing = false;
  let fleetTimer: ReturnType<typeof setInterval> | undefined;
  function fleetMembers(models: CustomModelEntry[]) {
    const members: { account: GoogleAccountEntry; owner: CustomModelEntry }[] = [];
    for (const model of models) {
      if (model.provider !== 'google-cloudcode' || !Array.isArray(model.googleAccounts)) continue;
      for (const account of model.googleAccounts as GoogleAccountEntry[]) {
        if (!account?.id) continue;
        members.push({ account, owner: model });
      }
    }
    return members;
  }
  function fleetAccounts(models: CustomModelEntry[]) {
    const rows = new Map<string, { identity: string; members: ReturnType<typeof fleetMembers> }>();
    for (const member of fleetMembers(models)) {
      const { owner, account } = member;
      const email = (account.email || quotaCache.get(quotaKey(owner, account))?.quota?.email)?.trim();
      // Only a known email identifies a shared account. Unknown memberships stay
      // separate, and grouping never replaces the original owner/account used by actions.
      const key = email ? `email:${email.toLowerCase()}` : `member:${owner.name}:${account.id}`;
      const row = rows.get(key);
      if (row) row.members.push(member);
      else rows.set(key, { identity: email || account.label || account.id, members: [member] });
    }
    return [...rows.values()];
  }
  function quotaKey(model: CustomModelEntry, account: GoogleAccountEntry) {
    return JSON.stringify([model.name, model.apiUrl, model.externalModelName, account.id, account.email, account.clientId, account.project, account.authMode, account.cloudCodeEndpoint]);
  }
  async function connectFleetAccount(modelName: string, replaceAccountId?: string): Promise<void> {
    const { body, status, close } = openModal(replaceAccountId ? 'Reconnect Google account' : 'Add Google account');
    body.append(element('p', 'agy-muted', `Complete Google sign-in in your browser. The account is saved to ${modelName}.`));
    cancelModalOperation = () => { void ipcRenderer.invoke('storage:google-login-cancel'); };
    setStatus(status, 'Waiting for Google sign-in…');
    try {
      const result = await ipcRenderer.invoke('storage:google-login', { authMode: 'antigravity' }) as ActionResult & { account?: GoogleAccountEntry };
      if (!body.isConnected) return;
      requireSuccess(result);
      if (!result.account) throw new Error('Google did not return an account.');
      requireSuccess(await ipcRenderer.invoke('storage:google-link-account', { modelName, accountId: result.account.id, ...(replaceAccountId ? { replaceAccountId } : {}) }));
      quotaCache.clear();
      cancelModalOperation = undefined;
      close();
      await modelsChanged();
    } catch (error) {
      if (body.isConnected) setStatus(status, error instanceof Error ? error.message : String(error), true);
    }
  }
  function removeFleetAccount(account: GoogleAccountEntry, modelName: string) {
    const { body, status, close } = openModal('Remove Google account');
    body.append(element('p', '', `Remove ${account.email || account.label || account.id} from ${modelName}? This model will be disabled if no enabled account remains. Other model pools and your IDE login are preserved.`));
    body.append(button('Remove account', async () => {
      requireSuccess(await ipcRenderer.invoke('storage:google-remove-account', { modelName, accountId: account.id }));
      quotaCache.clear();
      close();
      await modelsChanged();
    }, status), button('Cancel', close));
  }
  async function runFleetAction(action: () => Promise<void>): Promise<void> {
    if (fleetBusy) throw new Error('Wait for the current account change to finish.');
    fleetBusy = true;
    fleetError = '';
    renderGoogleFleet();
    const disabledStates = new Map<HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, boolean>();
    const roots = document.querySelectorAll<HTMLElement>('#agy-custom-models-section, #agy-modal-overlay');
    for (const root of roots) {
      for (const control of root.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('button,input,select,textarea')) {
        disabledStates.set(control, control.disabled);
        control.disabled = true;
      }
    }
    try {
      await action();
    } catch (error) {
      fleetError = error instanceof Error ? error.message : String(error);
      throw error;
    } finally {
      // Keep the lock until fresh records replace the old model/group closures.
      // The button helper also guards controls created during an async rerender.
      try {
        await modelsChanged();
      } finally {
        fleetBusy = false;
        for (const [control, wasDisabled] of disabledStates) {
          if (control.isConnected) control.disabled = wasDisabled;
        }
        renderGoogleFleet();
        void refreshFleetQuotas();
      }
    }
  }
  async function updateFleetAccounts(
    members: ReturnType<typeof fleetMembers>,
    update: (account: GoogleAccountEntry) => GoogleAccountEntry,
    updateAvailability = false,
  ): Promise<void> {
    // Read current records and save each owner once. A card is a display grouping;
    // its members retain their original IDs, credentials, projects and endpoints.
    const current = await storageAPI.getCustomModels();
    for (const owner of current) {
      const selected = new Set(members.filter((m) => m.owner.name === owner.name).map((m) => m.account.id));
      if (!selected.size || !Array.isArray(owner.googleAccounts)) continue;
      const accounts = owner.googleAccounts as GoogleAccountEntry[];
      const updated = accounts.map((account) => selected.has(account.id) ? update(account) : account);
      const hadEnabled = accounts.some((account) => account.enabled !== false);
      const hasEnabled = updated.some((account) => account.enabled !== false);
      requireSuccess(await storageAPI.saveCustomModel({
        ...owner,
        googleAccounts: updated,
        ...(updateAvailability ? { enabled: hasEnabled ? (hadEnabled ? owner.enabled : true) : false } : {}),
      }));
    }
  }
  function editFleetLabel(identity: string, members: ReturnType<typeof fleetMembers>): void {
    const { body, status, close } = openModal('Edit account label');
    body.append(element('p', 'agy-muted', `Update the label for ${identity}. Use a model pool's account editor to change its credentials or project.`));
    const label = field(body, 'Account label', 'agy-fleet-account-label', members[0]?.account.label || '');
    body.append(button('Save account label', async () => {
      await runFleetAction(() => updateFleetAccounts(members, (account) => ({ ...account, label: label.value.trim() })));
      close();
    }, status, true), button('Cancel', close));
  }
  function removeFleetMemberships(identity: string, members: ReturnType<typeof fleetMembers>): void {
    const { body, status, close } = openModal('Remove account from fleet');
    body.append(element('p', '', `Remove ${identity} from ${members.length} assigned model pool${members.length === 1 ? '' : 's'}?`),
      element('p', 'agy-muted', 'Model definitions and other accounts are preserved. Pools without enabled accounts will be disabled.'));
    body.append(button('Remove from all pools', async () => {
      await runFleetAction(async () => {
        for (const { owner, account } of members) {
          requireSuccess(await ipcRenderer.invoke('storage:google-remove-account', { modelName: owner.name, accountId: account.id }));
        }
      });
      close();
    }, status), button('Cancel', close));
  }
  function relativeQuotaReset(value: string): string {
    const diff = Date.parse(value) - Date.now();
    if (!Number.isFinite(diff)) return '';
    if (diff <= 0) return 'Reset due · refresh quota';
    const minutes = Math.ceil(diff / 60_000);
    if (minutes >= 1440) return `Resets in ${Math.floor(minutes / 1440)}d ${Math.floor((minutes % 1440) / 60)}h`;
    if (minutes >= 60) return `Resets in ${Math.floor(minutes / 60)}h ${minutes % 60}m`;
    return `Resets in ${minutes}m`;
  }
  function renderPoolQuota(quota: HTMLElement, cached: ReturnType<typeof quotaCache.get>): void {
    if (cached?.quota?.planTier) {
      const tier = cached.quota.planTier;
      quota.append(element('span', `agy-pool-badge${/\bpro\b/i.test(tier) ? ' agy-plan-pro' : ''}`, tier));
    }
    if (cached?.error) {
      quota.append(element('div', 'agy-status agy-error', cached.error));
      return;
    }
    if (!cached) {
      quota.append(element('span', 'agy-muted', 'Loading quota…'));
      return;
    }
    // The flat snapshot contains every parsed bucket, including groups. Never
    // deduplicate across projects, model pools, or distinct model buckets.
    const buckets = cached.quota?.buckets || [];
    if (!buckets.length) {
      quota.append(element('span', 'agy-muted', 'Quota unavailable — Google returned no buckets.'));
      return;
    }
    const groups = new Map<string, QuotaBucket[]>();
    for (const bucket of buckets) {
      const title = bucket.groupName || 'Reported quota';
      groups.set(title, [...(groups.get(title) || []), bucket]);
    }
    for (const [title, buckets] of groups) {
      const group = element('div', 'agy-quota-group');
      group.append(element('div', 'agy-quota-group-title', title));
      for (const bucket of buckets) {
        const block = element('div', 'agy-quota-bucket');
        const fraction = bucket.remainingFraction;
        const known = typeof fraction === 'number' && Number.isFinite(fraction);
        block.dataset.exhausted = String(known && fraction <= 0);
        const title = bucket.displayName || ({ weekly: 'Weekly limit', five_hour: 'Five-hour limit', daily: 'Daily limit' } as Record<string, string>)[bucket.id] || bucket.id;
        const heading = element('div', 'agy-quota-heading');
        heading.append(element('span', 'agy-muted', title),
          element('span', 'agy-quota-value', known ? `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}% remaining` : 'Remaining quota unknown'));
        block.append(heading);
        if (known) {
          const progress = element('progress');
          progress.max = 1;
          progress.value = Math.max(0, Math.min(1, fraction));
          progress.setAttribute('aria-label', `${bucket.groupName || ''} ${title} remaining quota`.trim());
          block.append(progress);
        }
        if (bucket.resetTime) {
          const text = relativeQuotaReset(bucket.resetTime);
          if (text) {
            const reset = element('div', 'agy-quota-reset', text);
            reset.title = new Date(bucket.resetTime).toLocaleString();
            block.append(reset);
          }
        }
        group.append(block);
      }
      quota.append(group);
    }
  }
  async function refreshFleetQuotas(force = false): Promise<void> {
    if (fleetRefreshing || fleetBusy) return;
    const container = document.getElementById('agy-google-account-pool-section');
    if (!container?.isConnected || container.hidden) return;
    const members = fleetMembers(modelList).filter(({ owner, account }) =>
      force || Date.now() - (quotaCache.get(quotaKey(owner, account))?.at || 0) >= 120_000);
    if (!members.length) return;
    const epoch = fleetEpoch;
    fleetRefreshing = true;
    renderGoogleFleet();
    try {
      // A small sequential queue avoids a login or quota request burst on large fleets.
      for (const { account, owner } of members) {
        if (!container.isConnected || fleetEpoch !== epoch || fleetBusy) break;
        const key = quotaKey(owner, account);
        if (!force && Date.now() - (quotaCache.get(key)?.at || 0) < 120_000) continue;
        try {
          const result = await ipcRenderer.invoke('storage:google-test-account', { modelName: owner.name, accountId: account.id }) as ActionResult & { quota?: AccountQuota };
          requireSuccess(result);
          if (fleetEpoch === epoch) quotaCache.set(key, { quota: result.quota, at: Date.now() });
        } catch (error) {
          if (fleetEpoch === epoch) quotaCache.set(key, { error: error instanceof Error ? error.message : String(error), at: Date.now() });
        }
      }
    } finally {
      fleetRefreshing = false;
      if (container.isConnected) renderGoogleFleet();
      if (fleetEpoch !== epoch) void refreshFleetQuotas();
    }
  }
  function renderGoogleFleet(): void {
    const container = document.getElementById('agy-google-account-pool-section');
    if (!container) return;
    const restoreScroll = captureScrollPosition(container);
    const rows = fleetAccounts(modelList);
    const hasGoogleModels = modelList.some((model) => model.provider === 'google-cloudcode');
    container.hidden = !hasGoogleModels;
    if (!hasGoogleModels) {
      container.replaceChildren();
      restoreScroll();
      return;
    }
    const keys = new Set(fleetMembers(modelList).map(({ account, owner }) => quotaKey(owner, account)));
    for (const key of quotaCache.keys()) if (!keys.has(key)) quotaCache.delete(key);
    const header = element('div', 'agy-toolbar');
    const collapse = button(`${fleetCollapsed ? '▸' : '▾'} Google account fleet · ${rows.length} account${rows.length === 1 ? '' : 's'}`, () => {
      fleetCollapsed = !fleetCollapsed;
      try { localStorage.setItem('agy_google_fleet_collapsed', String(fleetCollapsed)); } catch {}
      renderGoogleFleet();
      document.getElementById('agy-fleet-collapse')?.focus({ preventScroll: true });
    });
    collapse.id = 'agy-fleet-collapse';
    collapse.setAttribute('aria-expanded', String(!fleetCollapsed));
    collapse.setAttribute('aria-controls', 'agy-fleet-details');
    header.append(collapse);
    const actions = element('div', 'agy-actions');
    const targetPool = element('select');
    targetPool.id = 'agy-fleet-target-pool';
    targetPool.setAttribute('aria-label', 'Pool for new Google account');
    for (const model of modelList.filter((model) => model.provider === 'google-cloudcode')) {
      const option = element('option', '', model.displayName || model.name); option.value = model.name; targetPool.append(option);
    }
    if (Array.from(targetPool.options).some((option) => option.value === fleetTargetPool)) targetPool.value = fleetTargetPool;
    targetPool.onchange = () => { fleetTargetPool = targetPool.value; };
    actions.append(targetPool);
    const add = button('+ Add Account', () => connectFleetAccount(targetPool.value));
    add.id = 'agy-pool-add-account-btn';
    const refresh = button(fleetRefreshing ? 'Refreshing quotas…' : 'Refresh quotas', () => refreshFleetQuotas(true));
    refresh.id = 'agy-fleet-refresh';
    refresh.disabled = fleetRefreshing;
    actions.append(add, refresh);
    header.append(actions);
    const wrap = element('div', 'agy-fleet-details');
    wrap.id = 'agy-fleet-details';
    wrap.hidden = fleetCollapsed;
    const fallback = element('label', 'agy-fleet-fallback');
    const fallbackInput = element('input');
    fallbackInput.type = 'checkbox';
    fallbackInput.id = 'agy-fleet-native-failover';
    const googleModels = modelList.filter((model) => model.provider === 'google-cloudcode');
    const enabledFallbacks = googleModels.filter((model) => (model.googlePool as { nativeFailoverEnabled?: boolean } | undefined)?.nativeFailoverEnabled === true).length;
    fallbackInput.checked = enabledFallbacks > 0;
    fallbackInput.indeterminate = enabledFallbacks > 0 && enabledFallbacks < googleModels.length;
    fallback.append(fallbackInput, element('span', '', 'Native Google request fallback'),
      element('span', 'agy-muted', fallbackInput.indeterminate ? 'Some pools enabled' : fallbackInput.checked ? 'Enabled' : 'Disabled'));
    fallbackInput.addEventListener('change', async () => {
      const enabled = fallbackInput.checked;
      try {
        await runFleetAction(async () => {
          for (const model of await storageAPI.getCustomModels()) {
            if (model.provider !== 'google-cloudcode') continue;
            requireSuccess(await storageAPI.saveCustomModel({
              ...model, googlePool: { ...(model.googlePool as object || {}), nativeFailoverEnabled: enabled },
            }));
          }
        });
      } catch { /* runFleetAction displays the persisted result and error. */ }
    });
    wrap.append(fallback,
      element('p', 'agy-muted', 'Each model pool keeps its own credentials, project and reported quotas. Preferred accounts are used when eligible; unknown limits are not available credit.'));
    const table = element('table', 'agy-fleet-table');
    table.setAttribute('aria-label', 'Google account fleet');
    const tbody = element('tbody');
    for (const { identity: accountIdentity, members } of rows) {
      const row = element('tr');
      row.dataset.accountIdentity = accountIdentity;
      const cell = element('td');
      const card = element('article', 'agy-fleet-card');
      const cardHeader = element('div', 'agy-fleet-card-header');
      const identity = element('div');
      identity.append(element('div', 'agy-fleet-label', accountIdentity),
        element('div', 'agy-muted', `${members.length} model pool${members.length === 1 ? '' : 's'}`));
      const labels = [...new Set(members.map(({ account }) => account.label?.trim()).filter((label): label is string => !!label && label !== accountIdentity))];
      if (labels.length) identity.append(element('div', 'agy-muted', labels.join(' · ')));
      const activeCount = members.filter(({ account }) => account.enabled !== false).length;
      identity.append(element('span', `agy-fleet-account-state agy-pool-badge${activeCount === 0 ? ' agy-pool-disabled' : ''}`,
        activeCount === 0 ? 'Disabled' : activeCount === members.length ? 'Enabled' : 'Partially enabled'));
      const accountActions = element('div', 'agy-actions agy-fleet-account-actions');
      accountActions.append(
        button(activeCount ? 'Disable account' : 'Enable account', async () => {
          await runFleetAction(() => updateFleetAccounts(members, (account) => ({ ...account, enabled: activeCount === 0 }), true));
        }),
        button('Edit label', () => editFleetLabel(accountIdentity, members)),
        button('Remove from fleet', () => removeFleetMemberships(accountIdentity, members)),
      );
      cardHeader.append(identity, accountActions);
      card.append(cardHeader);
      const pools = element('div', 'agy-fleet-pools');
      for (const { account, owner } of members) {
        const cached = quotaCache.get(quotaKey(owner, account));
        const pool = element('section', 'agy-fleet-pool');
        pool.setAttribute('role', 'group');
        pool.setAttribute('aria-label', `${owner.displayName || owner.name} account ${account.id}`);
        pool.dataset.modelName = owner.name;
        pool.dataset.accountId = account.id;
        const poolHeading = element('div', 'agy-group-heading');
        const poolIdentity = element('div');
        poolIdentity.append(element('h3', '', owner.displayName || owner.name),
          element('div', 'agy-muted', [owner.name, `Account: ${account.id}`, account.project ? `Project: ${account.project}` : ''].filter(Boolean).join(' · ')));
        const preferred = (owner.googlePool as { preferredAccountId?: string } | undefined)?.preferredAccountId === account.id;
        const enabled = owner.enabled !== false && account.enabled !== false;
        poolHeading.append(poolIdentity, element('span', `agy-pool-badge${preferred ? ' agy-pool-preferred' : ''}`, !enabled ? 'Disabled' : preferred ? 'Preferred' : 'Automatic'));
        pool.append(poolHeading);
        const quota = element('div', 'agy-fleet-quotas');
        renderPoolQuota(quota, cached);
        const rowActions = element('div', 'agy-actions');
        const choose = button(preferred ? 'Automatic' : 'Use preferred', async () => {
          await runFleetAction(async () => {
            requireSuccess(await ipcRenderer.invoke('storage:google-select-account', { modelName: owner.name, ...(preferred ? {} : { accountId: account.id }) }));
          });
        });
        choose.disabled = !enabled;
        rowActions.append(choose, account.authMode === 'antigravity' ? button('Reconnect', () => connectFleetAccount(owner.name, account.id)) : button('Edit account', () => openModelModal(owner)), button('Remove', () => removeFleetAccount(account, owner.name)));
        pool.append(quota, rowActions);
        pools.append(pool);
      }
      card.append(pools);
      cell.append(card);
      row.append(cell);
      tbody.append(row);
    }
    table.append(tbody);
    wrap.append(table);
    const status = statusNode();
    setStatus(status, fleetError || (fleetRefreshing ? 'Checking each model pool’s quota…' : ''), !!fleetError);
    container.setAttribute('aria-busy', String(fleetBusy || fleetRefreshing));
    container.replaceChildren(header, status, wrap);
    if (fleetBusy) {
      for (const control of container.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>('button,input,select')) {
        if (control !== collapse) control.disabled = true;
      }
    }
    restoreScroll();
  }

  async function renderCustomModelsList(): Promise<void> {
    const target = document.getElementById('agy-custom-models-content');
    if (!target) return;
    const version = ++renderVersion;
    try {
      const models = await storageAPI.getCustomModels();
      let usageLedger: DiagnosticsSnapshot['usageLedger'];
      try {
        const diag = (await ipcRenderer.invoke('storage:get-diagnostics')) as DiagnosticsSnapshot | undefined;
        usageLedger = diag?.usageLedger;
      } catch {
        /* usage badges remain optional when diagnostics IPC is unavailable */
      }
      if (version !== renderVersion || !target.isConnected) return;
      applyHostTheme(document.getElementById('agy-custom-models-section'));
      const restoreScroll = captureScrollPosition(target);
      modelList = models;
      renderGoogleFleet();
      void refreshFleetQuotas();
      const content = document.createDocumentFragment();
      const groups = new Map<string, CustomModelEntry[]>();
      for (const model of models) {
        if (
          searchTerm &&
          !`${model.displayName} ${model.name} ${model.externalModelName} ${model.provider}`
            .toLowerCase()
            .includes(searchTerm)
        )
          continue;
        const key = `${model.provider}\n${model.apiUrl}`;
        groups.set(key, [...(groups.get(key) || []), model]);
      }
      if (!groups.size) {
        const empty = element('div', 'agy-empty');
        empty.append(
          svgIcon(UI_ICONS.layers, 22),
          element(
            'div',
            '',
            models.length
              ? tr('No models match this search.')
              : tr('Add a provider model, discover a local server, or import a configuration to get started.'),
          ),
        );
        content.append(empty);
      }
      for (const models of groups.values()) {
        const first = models[0];
        const enabledCount = models.filter((model) => model.enabled !== false).length;
        const group = element('section', 'agy-group');
        const header = element('div', 'agy-group-heading');
        const heading = element('div', 'agy-group-title-block');
        const titleRow = element('div', 'agy-group-title-row');
        const groupTitle = element('h3', '', `${enabledCount}/${models.length} enabled`);
        titleRow.append(element('span', 'agy-pill agy-pill-provider', first.provider), groupTitle);
        heading.append(titleRow, element('div', 'agy-endpoint', first.apiUrl));
        const groupStatus = statusNode();
        groupStatus.classList.add('agy-group-status');
        const actions = element('div', 'agy-actions');
        actions.append(
          button(tr('Discover models'), () => openModelModal(first, 'discover'), groupStatus, false, {
            icon: UI_ICONS.radar,
            className: 'agy-btn-compact',
          }),
        );
        const allEnabled = models.every((model) => model.enabled !== false);
        actions.append(
          button(
            tr(allEnabled ? 'Disable group' : 'Enable group'),
            async () => {
              for (const model of models)
                requireSuccess(await storageAPI.saveCustomModel({ ...model, enabled: !allEnabled }));
              await modelsChanged();
            },
            groupStatus,
            false,
            { icon: UI_ICONS.power, className: 'agy-btn-compact' },
          ),
        );
        header.append(heading, actions);
        const card = element('div', 'agy-card');
        card.append(header, groupStatus);
        for (const model of models) {
          const row = element('div', 'agy-row');
          row.dataset.modelName = model.name;
          row.dataset.enabled = String(model.enabled !== false);
          const info = element('div', 'agy-row-info');
          const rowTitle = element('div', 'agy-row-title');
          rowTitle.append(
            element('span', 'agy-dot'),
            element('strong', '', model.displayName || model.name),
          );
          const ctxBadge = formatContextBadge(model.contextWindow);
          if (ctxBadge) rowTitle.append(element('span', 'agy-pill', ctxBadge));
          if (model.supportsVision === true) rowTitle.append(element('span', 'agy-pill', 'Vision'));
          if (model.supportsThinking === true) rowTitle.append(element('span', 'agy-pill agy-pill-accent', 'Thinking'));
          if (Array.isArray(model.nativeRoles)) {
            if (model.nativeRoles.includes('orchestrator'))
              rowTitle.append(element('span', 'agy-pill agy-pill-accent', 'Orchestrator'));
            if (model.nativeRoles.includes('executor'))
              rowTitle.append(element('span', 'agy-pill', 'Executor'));
          }
          if (model.nativePickerAvailable === false)
            rowTitle.append(element('span', 'agy-pill agy-pill-warn', 'Direct API'));
          const rowMeta = element('div', 'agy-row-meta');
          rowMeta.append(element('span', 'agy-row-model-id', model.externalModelName));
          const usage = lookupUsageEntry(usageLedger, model);
          if (usage && (usage.requests > 0 || usage.estimatedCostUsd > 0 || usage.budgetExceededCount > 0)) {
            const totalTok = (usage.inputTokens || 0) + (usage.outputTokens || 0) + (usage.cachedTokens || 0);
            if (usage.requests > 0) rowMeta.append(element('span', 'agy-pill', `${usage.requests} req`));
            if (totalTok > 0) rowMeta.append(element('span', 'agy-pill', `${formatTokensShort(totalTok)} tok`));
            if (usage.estimatedCostUsd > 0 || usage.budgetUsd !== undefined) {
              const costLabel =
                usage.budgetUsd !== undefined
                  ? `$${usage.estimatedCostUsd.toFixed(2)}/$${usage.budgetUsd.toFixed(0)}`
                  : `$${usage.estimatedCostUsd.toFixed(usage.estimatedCostUsd < 0.1 ? 3 : 2)}`;
              const ratio =
                usage.budgetUsd !== undefined && usage.budgetUsd > 0 ? usage.estimatedCostUsd / usage.budgetUsd : 0;
              const pillCls =
                usage.budgetExceededCount > 0 || ratio >= 1
                  ? 'agy-pill agy-pill-danger'
                  : ratio >= 0.8
                    ? 'agy-pill agy-pill-warn'
                    : 'agy-pill agy-pill-accent';
              rowMeta.append(element('span', pillCls, costLabel));
            }
            if (usage.budgetExceededCount > 0)
              rowMeta.append(element('span', 'agy-pill agy-pill-danger', `429 Budget x${usage.budgetExceededCount}`));
          }
          info.append(rowTitle, rowMeta);
          if (model.nativePickerAvailable === false)
            info.append(
              element(
                'div',
                'agy-warning-note',
                typeof model.nativePickerError === 'string'
                  ? model.nativePickerError
                  : 'Not currently available in the native model picker. Direct API access remains available.',
              ),
            );
          const rowStatus = statusNode();
          info.append(rowStatus);
          const rowActions = element('div', 'agy-actions');
          const isModelEnabled = model.enabled !== false;
          const toggleBtn = element('button', 'agy-btn agy-switch');
          toggleBtn.type = 'button';
          toggleBtn.setAttribute('role', 'switch');
          toggleBtn.setAttribute('aria-checked', String(isModelEnabled));
          toggleBtn.title = isModelEnabled ? 'Disable' : 'Enable';
          const toggleLabel = element('span', 'agy-sr-only', isModelEnabled ? 'Disable' : 'Enable');
          toggleBtn.append(toggleLabel);
          toggleBtn.addEventListener('click', async () => {
            if (toggleBtn.disabled || fleetBusy) return;
            toggleBtn.disabled = true;
            try {
              requireSuccess(await storageAPI.saveCustomModel({ ...model, enabled: !isModelEnabled }));
              await modelsChanged();
            } catch (error) {
              setStatus(rowStatus, error instanceof Error ? error.message : String(error), true);
            } finally {
              toggleBtn.disabled = false;
            }
          });
          rowActions.append(
            toggleBtn,
            button(
              'Test',
              async () => {
                setStatus(rowStatus, 'Testing…');
                const result = requireSuccess(await storageAPI.testModelConnection(model));
                setStatus(rowStatus, result.message || 'Connection successful.');
              },
              rowStatus,
              false,
              { icon: UI_ICONS.zap, className: 'agy-btn-compact' },
            ),
            button('Test generation', () => openGenerationTest(model), rowStatus, false, {
              icon: UI_ICONS.play,
              className: 'agy-btn-compact',
            }),
            button('Edit', () => openModelModal(model, 'edit'), rowStatus, false, {
              icon: UI_ICONS.edit,
              className: 'agy-btn-compact',
            }),
            button('Duplicate', () => openModelModal(model, 'duplicate'), rowStatus, false, {
              icon: UI_ICONS.copy,
              className: 'agy-btn-compact',
            }),
            ...(model.supportsThinking === false
              ? []
              : [
                  button(
                    'Effort variants',
                    () => {
                      const { body, status, close } = openModal('Create reasoning variants');
                      body.append(
                        element(
                          'p',
                          'agy-muted',
                          'Creates three copies with low, medium and high reasoning effort. The provider must support reasoning. For Google and Anthropic formats the thinking budgets are 1,024 / 4,096 / 8,192 tokens; output limits increase if needed to fit the budget. Existing models and credentials are preserved.',
                        ),
                      );
                      body.append(
                        button(
                          'Create three variants',
                          async () => {
                            requireSuccess(await ipcRenderer.invoke('storage:create-effort-variants', model.name));
                            close();
                            await modelsChanged();
                          },
                          status,
                          true,
                        ),
                      );
                    },
                    rowStatus,
                    false,
                    { icon: UI_ICONS.sliders, className: 'agy-btn-compact' },
                  ),
                ]),
            button('Delete', () => openDeleteModelModal(model), rowStatus, false, {
              icon: UI_ICONS.trash,
              className: 'agy-btn-compact agy-btn-danger',
            }),
          );
          row.append(info, rowActions);
          card.append(row);
        }
        group.append(card);
        content.append(group);
      }
      target.replaceChildren(content);
      restoreScroll();
    } catch (error) {
      setStatus(target, error instanceof Error ? error.message : 'Could not load custom models.', true);
    }
  }

  async function openModelModal(
    existing?: CustomModelEntry,
    mode: 'edit' | 'duplicate' | 'discover' = 'edit',
  ): Promise<void> {
    const { body, status, close } = openModal(
      mode === 'duplicate'
        ? 'Duplicate model'
        : mode === 'discover'
          ? 'Discover provider models'
          : existing
            ? 'Edit model'
            : 'Add custom model',
    );
    try {
      const presets = await storageAPI.getPresets();
      if (!body.isConnected) return;
      const providers = [...presets];
      if (existing && !providers.some((preset) => preset.id === existing.provider))
        providers.push({
          id: existing.provider,
          label: existing.provider,
          defaultUrl: existing.apiUrl,
          apiFormat: existing.apiFormat || 'openai',
          keyRequired: false,
        });
      if (!providers.length) throw new Error('Provider presets are unavailable. Close this dialog and try again.');
      const provider = selectField(
        body,
        'Provider',
        'agy-provider',
        providers.map((preset) => [preset.id, preset.label]),
        existing?.provider || providers[0].id,
      );
      const preset = () => providers.find((value) => value.id === provider.value) || providers[0];
      const apiUrl = field(body, 'API URL', 'agy-api-url', existing?.apiUrl || preset().defaultUrl, 'url');
      const workersHint = element(
        'p',
        'agy-muted',
        'Cloudflare: replace ACCOUNT_ID in the API URL with your 32-character Account ID. Use the Workers AI API token template, or keep your existing authentication headers. Model discovery verifies catalog access; generation is not tested.',
      );
      body.append(workersHint);
      function workersConnection(): boolean {
        if (provider.value === 'workers-ai') return true;
        try {
          const url = new URL(apiUrl.value);
          return url.origin === 'https://api.cloudflare.com' && /^\/client\/v4\/accounts\//.test(url.pathname);
        } catch {
          return false;
        }
      }
      const updateWorkersHint = () => {
        workersHint.hidden = !workersConnection();
      };
      apiUrl.addEventListener('input', updateWorkersHint);
      updateWorkersHint();
      const apiKey = field(
        body,
        'API key',
        'agy-api-key',
        existing?.apiKey === 'none' ? '' : existing?.apiKey || '',
        'password',
      );
      apiKey.placeholder = preset().keyRequired ? 'Enter provider API key' : 'Optional for local servers';
      const opencodeAuth = selectField(body, 'OpenCode authentication', 'agy-opencode-auth',
        [['auth', 'API key'], ['noAuth', 'Keyless request']], existing?.apiKey && existing.apiKey !== 'none' ? 'auth' : 'noAuth');
      const opencodeHint = element('p', 'agy-muted', 'OpenCode may restrict keyless free models to its own app. If the service rejects this client, add an API key or choose another model/provider.');
      body.append(opencodeHint);
      const isOpencode = () => ['opencode', 'zen'].includes(provider.value) || (() => {
        try { const url = new URL(apiUrl.value); return url.origin === 'https://opencode.ai' && !/\/(?:zen|inference)\/go\//.test(url.pathname); } catch { return false; }
      })();
      const keylessOpencode = () => isOpencode() && opencodeAuth.value === 'noAuth';
      const updateOpencodeAuth = () => {
        opencodeAuth.closest('label')!.hidden = !isOpencode();
        opencodeHint.hidden = !isOpencode();
        apiKey.closest('label')!.hidden = provider.value === 'google-cloudcode' || keylessOpencode();
      };
      opencodeAuth.addEventListener('change', updateOpencodeAuth);
      apiUrl.addEventListener('input', updateOpencodeAuth);
      updateOpencodeAuth();
      const apiFormat = selectField(
        body,
        'API format',
        'agy-api-format',
        [
          ['openai', 'OpenAI compatible'],
          ['anthropic', 'Anthropic Messages'],
          ['google', 'Google Gemini'],
        ],
        existing?.apiFormat || preset().apiFormat,
      );
      const grid = element('div', 'agy-grid');
      const modelId = field(
        grid,
        'Provider model ID',
        'agy-model-id',
        mode === 'discover' ? '' : existing?.externalModelName || '',
      );
      const displayName = field(
        grid,
        'Display name',
        'agy-display-name',
        mode === 'duplicate'
          ? `${existing?.displayName || existing?.externalModelName || ''} copy`
          : mode === 'discover'
            ? ''
            : existing?.displayName || '',
      );
      body.append(grid);
      const name = field(
        body,
        'Configuration name (unique)',
        'agy-model-name',
        mode === 'duplicate' ? uniqueName(`${existing?.name}-copy`) : mode === 'discover' ? '' : existing?.name || '',
      );
      name.placeholder = 'Generated from provider and model ID when left blank';
      const description = field(body, 'Description', 'agy-description', String(existing?.description || ''));
      const googleConfig = element('div');
      googleConfig.id = 'agy-google-account-config';
      const googleProject = field(
        googleConfig,
        'Default Cloud Code project (optional)',
        'agy-google-project',
        String(existing?.googleProject || ''),
      );
      const initialPool = existing?.googlePool as
        | { strategy?: string; maxConcurrency?: number; cooldownMs?: number; preferredAccountId?: string; nativeFailoverEnabled?: boolean }
        | undefined;
      const poolGrid = element('div', 'agy-grid');
      const poolStrategy = selectField(
        poolGrid,
        'Account selection',
        'agy-google-pool-strategy',
        [
          ['round-robin', 'Round robin'],
          ['least-loaded', 'Least loaded'],
          ['quota', 'Remaining quota'],
          ['adaptive', 'Adaptive health and load'],
        ],
        initialPool?.strategy || 'least-loaded',
      );
      const poolConcurrency = field(
        poolGrid,
        'Maximum requests per account',
        'agy-google-pool-concurrency',
        String(initialPool?.maxConcurrency || 2),
        'number',
      );
      const poolCooldown = field(
        poolGrid,
        'Account cooldown (milliseconds)',
        'agy-google-pool-cooldown',
        String(initialPool?.cooldownMs || 60000),
        'number',
      );
      const nativeFailover = selectField(poolGrid, 'Native Google request fallback', 'agy-google-native-failover',
        [['false', 'Off'], ['true', 'Use this pool for matching native models']], String(initialPool?.nativeFailoverEnabled === true));
      googleConfig.append(poolGrid);
      googleConfig.append(element('p', 'agy-muted', 'Optional fallback uses this saved Google account pool only when a native request for the exact provider model fails. It does not change your signed-in IDE account.'));
      const readAccounts = createGoogleAccountPanel(
        googleConfig,
        Array.isArray(existing?.googleAccounts) ? (existing.googleAccounts as GoogleAccountEntry[]) : [],
        existing?.name,
      );
      const updateGoogleVisibility = () => {
        const isGoogle = provider.value === 'google-cloudcode';
        googleConfig.hidden = !isGoogle;
        updateOpencodeAuth();
        apiFormat.closest('label')!.hidden = isGoogle;
      };
      updateGoogleVisibility();
      body.append(googleConfig);
      const advanced = element('details');
      advanced.append(element('summary', '', 'Advanced settings'));
      const advancedGrid = element('div', 'agy-grid');
      const effort = selectField(
        advancedGrid,
        'Reasoning effort',
        'agy-reasoning-effort',
        ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].map((value) => [
          value,
          value || 'Provider default',
        ]),
        String(existing?.reasoningEffort || ''),
      );
      const thinking = field(
        advancedGrid,
        'Thinking budget (tokens)',
        'agy-thinking-budget',
        existing?.thinkingBudget != null ? String(existing.thinkingBudget) : '',
        'number',
      );
      const compactionEffort = selectField(
        advancedGrid,
        'Compaction reasoning effort',
        'agy-compaction-effort',
        ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh'].map((value) => [
          value,
          value || 'Use normal model settings',
        ]),
        String(existing?.compactionReasoningEffort || ''),
      );
      advancedGrid.append(
        element(
          'p',
          'agy-muted',
          'Only recognized IDE continuation summaries use this effort. Choose low for faster summaries, or none if your model supports disabling reasoning. Normal chat keeps its settings.',
        ),
      );
      const maxOutput = field(
        advancedGrid,
        'Maximum output tokens',
        'agy-max-output',
        existing?.maxOutputTokens != null ? String(existing.maxOutputTokens) : '',
        'number',
      );
      const context = field(
        advancedGrid,
        'Context window (tokens)',
        'agy-context-window',
        existing?.contextWindow != null ? String(existing.contextWindow) : '',
        'number',
      );
      const compactionThreshold = field(
        advancedGrid,
        'IDE compaction threshold (%)',
        'agy-compaction-threshold',
        existing?.compactionThresholdPercent != null ? String(existing.compactionThresholdPercent) : '',
        'number',
      );
      compactionThreshold.min = '10';
      compactionThreshold.max = '90';
      compactionThreshold.placeholder = 'IDE default';
      advancedGrid.append(element('p', 'agy-muted',
        'Optional, 10–90% of the actual context window in new tokens since the previous checkpoint. Native counts may differ from provider totals. With many tools, start at 50%; higher values can trim older history before a full checkpoint. Leave blank for IDE defaults. The threshold is capped to reserve the model output limit plus 1,024 tokens. Set accurate context and output limits, then fully quit and reopen the IDE; the model cache may take an additional turn to refresh.',
      ));
      advancedGrid.append(element('p', 'agy-muted',
        'IDE 2.5.5 needs at least 50,000 input tokens after those reserves. Its native picker may show a compatibility context, for example 90,000 for a real 85,000-token model. Your saved context and provider limit remain 85,000 in that example, and the custom checkpoint policy uses that real limit.',
      ));
      const timeout = field(
        advancedGrid,
        'Request timeout (milliseconds)',
        'agy-timeout',
        existing?.timeout != null ? String(existing.timeout) : '',
        'number',
      );
      const retries = field(
        advancedGrid,
        'Maximum retries (0–5)',
        'agy-max-retries',
        existing?.maxRetries != null ? String(existing.maxRetries) : '',
        'number',
      );
      retries.max = '5';
      const vision = selectField(
        advancedGrid,
        'Image input',
        'agy-vision',
        [
          ['', 'Auto detect'],
          ['true', 'Supported'],
          ['false', 'Unsupported'],
        ],
        existing?.supportsVision == null ? '' : String(existing.supportsVision),
      );
      const rawUrl = selectField(
        advancedGrid,
        'Endpoint path',
        'agy-raw-url',
        [
          ['false', 'Normalize for provider'],
          ['true', 'Use exactly as entered'],
        ],
        String(existing?.rawUrl === true),
      );
      const tls = selectField(
        advancedGrid,
        'TLS certificates',
        'agy-tls',
        [
          ['false', 'Verify certificates'],
          ['true', 'Allow self-signed certificates'],
        ],
        String(existing?.allowUnauthorized === true),
      );
      const enabled = selectField(
        advancedGrid,
        'Model state',
        'agy-enabled',
        [
          ['true', 'Enabled'],
          ['false', 'Disabled'],
        ],
        String(existing?.enabled !== false),
      );
      const initialNativeRoles = Array.isArray(existing?.nativeRoles) ? existing.nativeRoles : [];
      const initialHasOrch = initialNativeRoles.includes('orchestrator');
      const initialHasExec = initialNativeRoles.includes('executor');
      const nativeRoles = selectField(
        advancedGrid,
        'Orchestrator / Executor dropdowns',
        'agy-native-roles',
        [
          ['', 'Off (default)'],
          ['orchestrator', 'Orchestrator only'],
          ['executor', 'Executor only'],
          ['orchestrator,executor', 'Orchestrator and Executor'],
        ],
        initialHasOrch && initialHasExec
          ? 'orchestrator,executor'
          : initialHasOrch
            ? 'orchestrator'
            : initialHasExec
              ? 'executor'
              : '',
      );
      advancedGrid.append(
        element(
          'p',
          'agy-muted',
          'Optional opt-in to advertise this model in the native Orchestrator Model and/or Executor Model dropdowns on CCPA-routed accounts. Accounts routed to AICode do not list custom models in those dropdowns.',
        ),
      );
      advanced.append(advancedGrid);
      const fallbacks = field(
        advanced,
        'Fallback model configuration names (comma separated)',
        'agy-fallback-models',
        Array.isArray(existing?.fallbackModels) ? existing.fallbackModels.join(', ') : '',
      );
      const headers = jsonField(advanced, 'Custom headers (JSON)', 'agy-custom-headers', existing?.customHeaders);
      const extraBody = jsonField(advanced, 'Additional request fields (JSON)', 'agy-extra-body', existing?.extraBody);
      const systemPrompt = textAreaField(
        advanced,
        'System prompt (added after Antigravity’s own instructions)',
        'agy-system-prompt',
        existing?.systemPrompt,
        'For example: Always answer in Turkish.',
      );
      const breaker = existing?.circuitBreaker as
        | { enabled?: boolean; failureThreshold?: number; cooldownMs?: number }
        | undefined;
      const breakerGrid = element('div', 'agy-grid');
      const breakerEnabled = selectField(
        breakerGrid,
        'Circuit breaker',
        'agy-breaker-enabled',
        [
          ['', 'Default'],
          ['true', 'Enabled'],
          ['false', 'Disabled'],
        ],
        breaker?.enabled == null ? '' : String(breaker.enabled),
      );
      const breakerThreshold = field(
        breakerGrid,
        'Failures before cooldown',
        'agy-breaker-threshold',
        breaker?.failureThreshold != null ? String(breaker.failureThreshold) : '',
        'number',
      );
      const breakerCooldown = field(
        breakerGrid,
        'Cooldown (milliseconds)',
        'agy-breaker-cooldown',
        breaker?.cooldownMs != null ? String(breaker.cooldownMs) : '',
        'number',
      );
      advanced.append(breakerGrid);
      body.append(advanced);
      const discovery = element('div', 'agy-discovery');
      const discoveryFilter = element('div');
      discoveryFilter.hidden = true;
      const discoverySearch = field(discoveryFilter, 'Search provider models', 'agy-discovery-search', '', 'search');
      discoverySearch.placeholder = 'Filter by model name or ID';
      discoverySearch.addEventListener('input', () => showChoices());
      let choices: ModelChoice[] = [];
      const selected = new Set<string>();
      function hasWorkersAuthentication(customHeaders?: Record<string, unknown>): boolean {
        const authentication = Object.fromEntries(
          Object.entries(customHeaders || {}).map(([key, value]) => [
            key.toLowerCase(),
            typeof value === 'string' ? value.trim() : '',
          ]),
        );
        return !!(
          (apiKey.value.trim() && apiKey.value.trim() !== 'none') ||
          authentication.authorization ||
          (authentication['x-auth-key'] && authentication['x-auth-email'])
        );
      }
      function connection(): Partial<CustomModelEntry> {
        const endpoint = validUrl(apiUrl.value);
        const customHeaders = readJson(headers, 'Custom headers');
        if (workersConnection()) {
          if (
            !/^\/client\/v4\/accounts\/[a-f0-9]{32}\/ai\/v1(?:\/chat\/completions)?\/?$/i.test(
              new URL(endpoint).pathname,
            )
          )
            throw new Error('Replace ACCOUNT_ID in the Cloudflare API URL with your 32-character Account ID.');
          if (apiFormat.value !== 'openai')
            throw new Error('Cloudflare Workers AI requires the OpenAI compatible API format.');
          if (!hasWorkersAuthentication(customHeaders))
            throw new Error('Enter a Cloudflare Workers AI API token or authentication headers.');
        }
        return {
          provider: provider.value,
          apiUrl: endpoint,
          apiKey: keylessOpencode() ? 'none' : apiKey.value.trim() || 'none',
          apiFormat: apiFormat.value,
          name: existing?.name,
          allowUnauthorized: tls.value === 'true',
          externalModelName: modelId.value.trim(),
          customHeaders,
          rawUrl: rawUrl.value === 'true',
          ...(provider.value === 'google-cloudcode'
            ? {
                googleAccounts: readAccounts(),
                googleProject: googleProject.value.trim(),
                googlePool: {
                  ...initialPool,
                  preferredAccountId: readAccounts().some((account) => account.id === initialPool?.preferredAccountId) ? initialPool?.preferredAccountId : undefined,
                  strategy: poolStrategy.value,
                  nativeFailoverEnabled: nativeFailover.value === 'true',
                  maxConcurrency: readNumber(poolConcurrency, 'Account concurrency', 1),
                  cooldownMs: readNumber(poolCooldown, 'Account cooldown', 1),
                },
              }
            : {}),
        };
      }
      function modelConfig(id: string, title: string, localName?: string): CustomModelEntry {
        if (!id.trim() || /\s/.test(id.trim())) throw new Error('Enter a model ID without spaces.');
        if (preset().keyRequired && !keylessOpencode() && !apiKey.value.trim() && !workersConnection())
          throw new Error('Enter an API key for this provider.');
        if (provider.value === 'google-cloudcode' && !readAccounts().some((account) => account.enabled !== false))
          throw new Error('Add and enable at least one Google account.');
        const maxRetries = readNumber(retries, 'Maximum retries');
        if (maxRetries != null && maxRetries > 5) throw new Error('Maximum retries cannot exceed 5.');
        const compactionThresholdPercent = readNumber(compactionThreshold, 'IDE compaction threshold', 10);
        if (compactionThresholdPercent != null && compactionThresholdPercent > 90)
          throw new Error('IDE compaction threshold cannot exceed 90%.');
        if (compactionThresholdPercent != null && !context.value.trim())
          throw new Error('Set the actual context window before configuring the IDE compaction threshold.');
        const customHeaders = readJson(headers, 'Custom headers');
        if (customHeaders && Object.values(customHeaders).some((value) => typeof value !== 'string'))
          throw new Error('Custom header values must be strings.');
        return {
          ...(mode === 'edit' && existing ? existing : {}),
          ...connection(),
          name: localName || name.value.trim() || uniqueName(`models/${provider.value}/${id}`),
          provider: provider.value,
          apiUrl: apiUrl.value.trim(),
          apiKey: keylessOpencode() ? 'none' : apiKey.value.trim() || 'none',
          externalModelName: id.trim(),
          displayName: title || id.trim(),
          description: description.value.trim(),
          enabled: enabled.value === 'true',
          nativeRoles: nativeRoles.value
            ? (nativeRoles.value.split(',') as ('orchestrator' | 'executor')[])
            : undefined,
          apiFormat: apiFormat.value,
          googleAccounts: provider.value === 'google-cloudcode' ? readAccounts() : undefined,
          googleProject: provider.value === 'google-cloudcode' ? googleProject.value.trim() || undefined : undefined,
          googlePool:
            provider.value === 'google-cloudcode'
              ? {
                  ...initialPool,
                  preferredAccountId: readAccounts().some((account) => account.id === initialPool?.preferredAccountId) ? initialPool?.preferredAccountId : undefined,
                  strategy: poolStrategy.value,
                  nativeFailoverEnabled: nativeFailover.value === 'true',
                  maxConcurrency: readNumber(poolConcurrency, 'Account concurrency', 1),
                  cooldownMs: readNumber(poolCooldown, 'Account cooldown', 1),
                }
              : undefined,
          reasoningEffort: effort.value || undefined,
          compactionReasoningEffort: compactionEffort.value || undefined,
          compactionThresholdPercent,
          thinkingBudget: readNumber(thinking, 'Thinking budget'),
          maxOutputTokens: readNumber(maxOutput, 'Maximum output tokens', 1),
          contextWindow: readNumber(context, 'Context window', 1),
          timeout: readNumber(timeout, 'Timeout', 1),
          maxRetries,
          fallbackModels: fallbacks.value
            .split(',')
            .map((value) => value.trim())
            .filter(Boolean),
          customHeaders,
          extraBody: readJson(extraBody, 'Additional request fields'),
          systemPrompt: systemPrompt.value.trim() || undefined,
          supportsVision: vision.value === '' ? undefined : vision.value === 'true',
          rawUrl: rawUrl.value === 'true',
          allowUnauthorized: tls.value === 'true',
          circuitBreaker:
            breakerEnabled.value || breakerThreshold.value || breakerCooldown.value
              ? {
                  enabled: breakerEnabled.value !== 'false',
                  failureThreshold: readNumber(breakerThreshold, 'Failure threshold', 1),
                  cooldownMs: readNumber(breakerCooldown, 'Cooldown', 1),
                }
              : undefined,
          ...(existing?.name && mode === 'edit'
            ? { originalName: existing.name }
            : existing?.name
              ? { copyFrom: existing.name }
              : {}),
        };
      }
      let addSelectedBtn: HTMLButtonElement | undefined;
      function showChoices(): void {
        discovery.replaceChildren();
        discoveryFilter.hidden = !choices.length;
        if (addSelectedBtn) addSelectedBtn.hidden = !choices.length;
        if (!choices.length) return;
        const query = discoverySearch.value.trim().toLowerCase();
        const visible = choices.filter((model) =>
          `${model.displayName || ''} ${model.id}`.toLowerCase().includes(query),
        );
        const toolbar = element('div', 'agy-actions');
        const count = element(
          'span',
          'agy-muted',
          `${visible.length} of ${choices.length} models · ${selected.size} selected`,
        );
        toolbar.append(
          count,
          button(
            query ? 'Select filtered' : 'Select all',
            () => {
              for (const model of visible) selected.add(model.id);
              showChoices();
            },
            status,
          ),
          button(
            'Clear selection',
            () => {
              selected.clear();
              showChoices();
            },
            status,
          ),
        );
        discovery.append(toolbar);
        if (!visible.length) discovery.append(element('p', 'agy-muted', 'No provider models match this search.'));
        for (const model of visible) {
          const label = element('label', 'agy-choice');
          const checkbox = element('input');
          checkbox.type = 'checkbox';
          checkbox.checked = selected.has(model.id);
          checkbox.addEventListener('change', () => {
            if (checkbox.checked) selected.add(model.id);
            else selected.delete(model.id);
            count.textContent = `${visible.length} of ${choices.length} models · ${selected.size} selected`;
          });
          label.append(
            checkbox,
            element(
              'span',
              '',
              model.displayName && model.displayName !== model.id ? `${model.displayName} · ${model.id}` : model.id,
            ),
          );
          discovery.append(label);
        }
      }
      const actions = element('div', 'agy-modal-tools');
      actions.append(
        button(
          'Test connection',
          async () => {
            setStatus(status, 'Testing…');
            const result = requireSuccess(await storageAPI.testModelConnection(connection()));
            setStatus(status, result.message || 'Connection successful.');
          },
          status,
          false,
          { icon: UI_ICONS.zap },
        ),
        button(
          'Test generation (may incur charges)',
          async () => {
            setStatus(status, 'Sending a short generation test…');
            const result = requireSuccess(await storageAPI.testModelGeneration(connection()));
            setStatus(status, result.message || 'Generation succeeded.');
          },
          status,
          false,
          { icon: UI_ICONS.play },
        ),
        button(
          'Fetch provider models',
          async () => {
            setStatus(status, 'Fetching models…');
            const result = await storageAPI.discoverModels(connection());
            requireSuccess(result);
            choices = result.models || [];
            discoverySearch.value = '';
            selected.clear();
            showChoices();
            setStatus(
              status,
              choices.length
                ? 'Select models below, then choose Add selected.'
                : 'This provider returned no models. You can enter a model ID manually.',
            );
          },
          status,
          false,
          { icon: UI_ICONS.radar },
        ),
      );
      const footer = element('div', 'agy-modal-footer');
      const saveBtn = button(
        'Save model',
        async () => {
          requireSuccess(await storageAPI.saveCustomModel(modelConfig(modelId.value, displayName.value.trim())));
          await modelsChanged();
          close();
        },
        status,
        true,
      );
      addSelectedBtn = button(
        'Add selected',
        async () => {
          if (!selected.size) throw new Error('Select at least one model from the fetched list.');
          let saved = 0;
          for (const choice of choices.filter((model) => selected.has(model.id))) {
            const prior = modelList.find(
              (model) =>
                model.provider === provider.value &&
                model.apiUrl === apiUrl.value.trim() &&
                model.externalModelName === choice.id,
            );
            const config = modelConfig(
              choice.id,
              choice.displayName || choice.id,
              prior?.name || uniqueName(`models/${provider.value}/${choice.id}`),
            );
            // Prefer explicit form overrides; otherwise retain the catalog's advertised limits/capabilities.
            for (const key of ['contextWindow', 'maxOutputTokens', 'supportsVision', 'supportsThinking'] as const) {
              if (config[key] === undefined && choice[key] !== undefined) config[key] = choice[key];
            }
            if (
              typeof config.contextWindow === 'number' &&
              typeof config.maxOutputTokens === 'number' &&
              config.maxOutputTokens >= config.contextWindow &&
              !maxOutput.value.trim()
            ) {
              config.maxOutputTokens = config.contextWindow > 1 ? config.contextWindow - 1 : undefined;
            }
            delete config.originalName;
            if (prior) config.originalName = prior.name;
            else if (existing?.name) config.copyFrom = existing.name;
            requireSuccess(await storageAPI.saveCustomModel(config));
            saved++;
          }
          await modelsChanged();
          setStatus(status, `Saved ${saved} models.`);
        },
        status,
        false,
        { icon: UI_ICONS.plus },
      );
      addSelectedBtn.hidden = !choices.length;
      footer.append(addSelectedBtn, saveBtn);
      body.append(actions, discoveryFilter, discovery, footer);
      provider.addEventListener('change', () => {
        apiUrl.value = preset().defaultUrl;
        apiFormat.value = preset().apiFormat;
        apiKey.value = '';
        apiKey.placeholder = preset().keyRequired ? 'Enter provider API key' : 'Optional for local servers';
        updateWorkersHint();
        choices = [];
        selected.clear();
        discoverySearch.value = '';
        showChoices();
        updateGoogleVisibility();
      });
    } catch (error) {
      setStatus(status, error instanceof Error ? error.message : 'Could not open model settings.', true);
    }
  }

  async function openImportExport(kind: 'import' | 'export'): Promise<void> {
    const { body, status } = openModal(kind === 'export' ? 'Export models' : 'Import models');
    body.append(
      element(
        'p',
        'agy-muted',
        kind === 'export'
          ? 'Credentials are removed from this export. Add API keys on the destination device.'
          : 'Paste a model configuration as JSON or an exported base64 string. Existing configurations are merged by name.',
      ),
    );
    const input = jsonField(body, 'Configuration', 'agy-config-json', undefined);
    input.rows = 14;
    if (kind === 'export') {
      input.readOnly = true;
      try {
        input.value = JSON.stringify(await ipcRenderer.invoke('storage:export-custom-models'), null, 2);
      } catch (error) {
        setStatus(status, String(error), true);
      }
      const actions = element('div', 'agy-actions');
      actions.append(
        button(
          'Select all',
          () => {
            input.focus();
            input.select();
          },
          status,
        ),
        button(
          'Copy JSON',
          async () => {
            await navigator.clipboard.writeText(input.value);
            setStatus(status, 'Configuration copied.');
          },
          status,
        ),
      );
      body.append(actions);
    } else {
      const file = field(body, 'Or choose a JSON file', 'agy-import-file', '', 'file');
      file.accept = '.json,application/json';
      file.addEventListener('change', async () => {
        try {
          const selected = file.files?.[0];
          if (!selected) return;
          if (selected.size > 2 * 1024 * 1024) throw new Error('Configuration files must be smaller than 2 MB.');
          input.value = await selected.text();
        } catch (error) {
          setStatus(status, String(error), true);
        }
      });
      body.append(
        button(
          'Import configuration',
          async () => {
            if (!input.value.trim()) throw new Error('Paste a configuration or choose a file first.');
            const result = requireSuccess(await ipcRenderer.invoke('storage:import-custom-models', input.value.trim()));
            await modelsChanged();
            setStatus(status, `Imported ${result.count ?? 0} models. Add any missing API keys before use.`);
          },
          status,
          true,
        ),
      );
    }
  }
  async function discoverLocal(): Promise<void> {
    const { body, status } = openModal('Local model servers');
    setStatus(status, 'Checking Ollama, LM Studio and llama.cpp on this computer…');
    try {
      const result = (await ipcRenderer.invoke('storage:discover-local')) as ActionResult & {
        servers?: { provider: string; apiUrl: string; models: ModelChoice[] }[];
      };
      requireSuccess(result);
      if (!body.isConnected) return;
      setStatus(
        status,
        result.servers?.length
          ? 'Choose a server to configure its models.'
          : 'No local model servers were found. Start a server or add its URL manually.',
      );
      for (const server of result.servers || []) {
        const row = element('div', 'agy-row');
        row.append(
          element('span', '', `${server.provider} · ${server.models.length} models`),
          element('div', 'agy-muted', server.apiUrl),
          button(
            'Configure',
            () =>
              openModelModal(
                { name: '', provider: server.provider, apiUrl: server.apiUrl, apiKey: 'none', externalModelName: '' },
                'discover',
              ),
            status,
          ),
        );
        body.append(row);
      }
    } catch (error) {
      setStatus(status, String(error), true);
    }
  }
  function openGenerationTest(model: CustomModelEntry): void {
    const { body, status } = openModal('Test model generation');
    body.append(element('p', '', `Model: ${model.displayName || model.externalModelName || model.name}`));
    body.append(
      element(
        'p',
        'agy-muted',
        'Sends one “Reply with OK.” request with a 1024-token output limit using this model’s saved settings. Your provider may charge for the request. No conversation content is sent.',
      ),
    );
    body.append(
      button(
        'Run generation test',
        async () => {
          setStatus(status, 'Sending a short generation test…');
          const result = requireSuccess(await storageAPI.testModelGeneration(model));
          setStatus(status, result.message || 'Generation succeeded.');
        },
        status,
        true,
      ),
    );
  }

  async function openDiagnostics(): Promise<void> {
    const { body, status } = openModal('Proxy diagnostics');
    body.append(
      element(
        'p',
        'agy-muted',
        'Measured requests from this proxy process only; restarting clears the history. Up to 200 completed requests are retained. Prompts, responses, URLs and credentials are not recorded. Gateway requests have separate history in its dashboard.',
      ),
    );
    const summary = element('div');
    summary.id = 'agy-diagnostics-summary';
    const failoverSection = element('div');
    failoverSection.id = 'agy-diagnostics-failover';
    const search = field(body, 'Filter by model, provider, or route', 'agy-diagnostics-search');
    const recent = element('div');
    const list = element('div');
    list.id = 'agy-diagnostics-requests';
    const output = element('textarea');
    output.id = 'agy-diagnostics-export';
    output.readOnly = true;
    output.rows = 8;
    output.hidden = true;
    output.setAttribute('aria-label', 'Exported diagnostic metadata');
    let snapshot: DiagnosticsSnapshot | undefined;
    const token = (value: unknown) => (typeof value === 'number' ? value.toLocaleString() : 'unknown');
    const render = () => {
      if (!snapshot) return;
      const s = snapshot.summary;
      summary.replaceChildren(
        element(
          'p',
          '',
          `${s.requests} completed · ${snapshot.active} active · ${s.succeeded} succeeded · ${s.failed} failed · ${s.cancelled} cancelled`,
        ),
      );
      summary.append(
        element(
          'p',
          'agy-muted',
          s.measuredRequests
            ? `Provider-reported tokens: ${token(s.measuredInputRequests ? s.inputTokens : undefined)} input · ${token(s.measuredOutputRequests ? s.outputTokens : undefined)} output · ${token(s.measuredCachedRequests ? s.cachedTokens : undefined)} cached. Usage received for ${s.measuredRequests} of ${s.requests} requests; totals exclude unknown usage.`
            : 'Token usage: unknown. No provider-reported usage received yet.',
        ),
      );
      const ledger = snapshot.usageLedger;
      if (ledger && (ledger.totalEstimatedCostUsd > 0 || ledger.totalBudgetUsd !== undefined || ledger.budgetExceededCount > 0)) {
        const budgetSuffix =
          ledger.totalBudgetUsd !== undefined
            ? ` / $${ledger.totalBudgetUsd.toFixed(2)} ($${(ledger.remainingBudgetUsd ?? ledger.totalBudgetUsd - ledger.totalEstimatedCostUsd).toFixed(4)} remaining)`
            : '';
        const exceededSuffix = ledger.budgetExceededCount > 0 ? ` · Budget exceeded (HTTP 429) x${ledger.budgetExceededCount}` : '';
        summary.append(
          element(
            'p',
            'agy-muted',
            `Estimated cumulative spend: $${ledger.totalEstimatedCostUsd.toFixed(4)}${budgetSuffix}${exceededSuffix}`,
          ),
        );
        for (const [name, entry] of Object.entries(ledger.models)) {
          if (!entry.budgetUsd && !entry.estimatedCostUsd && !entry.budgetExceededCount) continue;
          const remaining =
            entry.budgetUsd !== undefined ? ` · $${(entry.budgetUsd - entry.estimatedCostUsd).toFixed(4)} left` : '';
          const expires = entry.expiresAt ? ` · expires ${entry.expiresAt}` : '';
          const exhausted = entry.budgetExceededCount > 0 ? ' · budget exceeded' : '';
          summary.append(
            element(
              'p',
              'agy-muted',
              `${name}: $${entry.estimatedCostUsd.toFixed(4)}${entry.budgetUsd !== undefined ? ` / $${entry.budgetUsd.toFixed(2)}` : ''}${remaining}${expires}${exhausted} (${token(entry.inputTokens)} in · ${token(entry.outputTokens)} out · ${token(entry.cachedTokens)} cached)`,
            ),
          );
        }
      }
      failoverSection.replaceChildren();
      const fo = snapshot.failover;
      if (fo) {
        const c = fo.counters;
        const foCard = element('div', 'agy-failover-card');
        const foHead = element('div', 'agy-failover-head');
        const header = element(
          'p',
          'agy-muted',
          `${tr('Failover & quota')}: ${c.quota429} HTTP 429 · ${c.overflowAttempts} overflow (${c.overflowSucceeded} succeeded, ${c.overflowFailed} failed) · ${c.poolFailovers} account-pool failovers`,
        );
        const legend = element('div', 'agy-failover-legend');
        for (const [color, text] of [
          ['var(--kit-danger)', '429'],
          ['var(--kit-accent)', tr('Overflow')],
          ['var(--kit-success)', tr('Pool failover')],
        ] as const) {
          const item = element('span', 'agy-legend-item');
          const swatch = element('span', 'agy-legend-swatch');
          swatch.style.background = color;
          item.append(swatch, element('span', '', text));
          legend.append(item);
        }
        foHead.append(header, legend);
        foCard.append(foHead);
        const foBody = element('div', 'agy-failover-body');
        if (fo.buckets.length) {
          const maxCount = Math.max(
            1,
            ...fo.buckets.map((b) => Math.max(b.quota429, b.overflowAttempts, b.poolFailovers)),
          );
          const svgNS = 'http://www.w3.org/2000/svg';
          const barW = Math.max(9, Math.min(24, Math.floor(340 / fo.buckets.length)));
          const segW = Math.max(2, Math.floor(barW / 3));
          const width = Math.max(120, fo.buckets.length * (barW + 3));
          const height = 44;
          const svg = document.createElementNS(svgNS, 'svg');
          svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
          svg.setAttribute('width', '100%');
          svg.setAttribute('height', String(height));
          svg.setAttribute('role', 'img');
          svg.setAttribute(
            'aria-label',
            `Quota 429, overflow, and pool failover timeline across ${fo.buckets.length} bucket(s) of ${Math.round(fo.bucketMs / 60000)} minute(s)`,
          );
          fo.buckets.forEach((b, i) => {
            const x = i * (barW + 3);
            const bars: Array<[number, string, number]> = [
              [b.quota429, 'var(--kit-danger)', 0],
              [b.overflowAttempts, 'var(--kit-accent)', segW],
              [b.poolFailovers, 'var(--kit-success)', segW * 2],
            ];
            for (const [val, fill, offset] of bars) {
              const h = Math.round((val / maxCount) * (height - 4));
              if (h <= 0) continue;
              const rect = document.createElementNS(svgNS, 'rect');
              rect.setAttribute('x', String(x + offset));
              rect.setAttribute('y', String(height - h));
              rect.setAttribute('width', String(segW));
              rect.setAttribute('height', String(h));
              rect.setAttribute('rx', '1');
              rect.setAttribute('fill', fill);
              svg.appendChild(rect);
            }
          });
          foBody.append(svg);
        }
        const query = search.value.trim().toLowerCase();
        const foEvents = fo.events.filter((e) =>
          `${e.requestedModel} ${e.overflowFrom || ''} ${e.targetModel} ${e.targetProvider} ${e.route || ''}`
            .toLowerCase()
            .includes(query),
        );
        if (foEvents.length) {
          const foList = element('div', 'agy-failover-list');
          for (const e of foEvents.slice(0, 12)) {
            const arrow = e.overflowFrom
              ? `${e.requestedModel} → ${e.targetModel}`
              : e.route === 'account-pool'
                ? `${e.requestedModel} → account-pool`
                : e.requestedModel;
            const labelText = `${new Date(e.timestamp).toLocaleTimeString()} · ${arrow}${e.status ? ` · HTTP ${e.status}` : ''} · ${e.overflowFrom ? `overflow ${e.outcome}` : e.outcome}`;
            foList.append(element('div', 'agy-failover-row', labelText));
          }
          foBody.append(foList);
        }
        if (fo.buckets.length || foEvents.length) foCard.append(foBody);
        failoverSection.append(foCard);
      }
      recent.replaceChildren();
      if (snapshot.recentModels.length)
        recent.append(element('p', 'agy-muted', `Recently used: ${snapshot.recentModels.join(' · ')}`));
      list.replaceChildren();
      const query = search.value.trim().toLowerCase();
      const rows = snapshot.requests.filter((r) =>
        `${r.model} ${r.provider} ${r.requestedModel || ''} ${r.overflowFrom || ''} ${r.route || ''}`
          .toLowerCase()
          .includes(query),
      );
      if (!rows.length) list.append(element('p', 'agy-muted', 'No matching requests recorded.'));
      for (const r of rows) {
        const row = element('div', 'agy-row');
        row.append(element('strong', '', `${r.model} · ${r.provider}`));
        row.append(
          element(
            'div',
            'agy-muted',
            `${new Date(r.timestamp).toLocaleTimeString()} · ${r.outcome}${r.status ? ` (HTTP ${r.status})` : ''} · ${r.latencyMs} ms · ${r.kind === 'generation-test' ? 'generation test' : r.stream ? 'streaming' : 'request'}`,
          ),
        );
        row.append(
          element(
            'div',
            'agy-muted',
            `Tokens: ${token(r.inputTokens)} input · ${token(r.outputTokens)} output · ${token(r.cachedTokens)} cached`,
          ),
        );
        list.append(row);
      }
    };
    const refresh = async () => {
      snapshot = await ipcRenderer.invoke('storage:get-diagnostics');
      requireSuccess(snapshot);
      if (body.isConnected) render();
    };
    search.addEventListener('input', render);
    const actions = element('div', 'agy-actions');
    actions.append(
      button('Refresh diagnostics', refresh, status),
      button(
        'Export diagnostics',
        () => {
          output.value = JSON.stringify(snapshot, null, 2);
          output.hidden = false;
          output.focus();
          output.select();
        },
        status,
      ),
      button(
        'Clear diagnostic history',
        async () => {
          requireSuccess(await ipcRenderer.invoke('storage:clear-diagnostics'));
          output.value = '';
          output.hidden = true;
          await refresh();
        },
        status,
      ),
    );
    body.append(summary, failoverSection, recent, actions, output, list);
    await refresh();
  }

  async function openGateway(): Promise<void> {
    const { body, status } = openModal('Remote gateway');
    try {
      const saved = (await ipcRenderer.invoke('storage:get-gateway')) as GatewayConfig;
      if (!body.isConnected) return;
      body.append(
        element(
          'p',
          'agy-muted',
          'Connect to your proxy gateway to import its model aliases and open its management dashboard.',
        ),
      );
      const url = field(body, 'Gateway URL', 'agy-gateway-url', saved?.url || '', 'url');
      const token = field(body, 'Gateway token', 'agy-gateway-token', saved?.token || '', 'password');
      const dashboard = field(body, 'Dashboard URL (optional)', 'agy-dashboard-url', saved?.dashboardUrl || '', 'url');
      const config = (): GatewayConfig => ({
        url: validUrl(url.value),
        token: token.value.trim(),
        dashboardUrl: dashboard.value.trim() ? validUrl(dashboard.value) : '',
      });
      const save = async () => {
        requireSuccess(await ipcRenderer.invoke('storage:save-gateway', config()));
      };
      const actions = element('div', 'agy-actions');
      actions.append(
        button(
          'Save connection',
          async () => {
            await save();
            setStatus(status, 'Gateway connection saved.');
          },
          status,
          true,
        ),
        button(
          'Test gateway',
          async () => {
            setStatus(status, 'Connecting…');
            const result = requireSuccess(await ipcRenderer.invoke('storage:test-gateway', config()));
            setStatus(status, result.message || 'Gateway reachable and authentication accepted.');
          },
          status,
        ),
        button(
          'Import model aliases',
          async () => {
            await save();
            const result = requireSuccess(await ipcRenderer.invoke('storage:import-gateway-models'));
            await modelsChanged();
            setStatus(status, `Imported ${result.count ?? 0} gateway models.`);
          },
          status,
        ),
        button(
          'Open dashboard',
          async () => {
            await save();
            requireSuccess(await ipcRenderer.invoke('storage:open-gateway-dashboard'));
          },
          status,
        ),
      );
      body.append(actions);
    } catch (error) {
      setStatus(status, String(error), true);
    }
  }
  function findSettingsMount(): HTMLElement | null {
    // Desktop settings are a modal over /c/...; older layouts use a settings route.
    // A chat span saying "MCP" is not evidence that the settings page is open.
    const settingsRoot = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[role="dialog"][aria-label="Settings"],.settings-modal-container,[data-testid="settings-view"],[data-testid="settings-panel"]',
      ),
    ).find(isSettingsContent);
    const settingsRoute =
      /^\/settings(?:\/|$)/i.test(window.location.pathname) || /^#\/?settings(?:\/|\?|$)/i.test(window.location.hash);
    const root = settingsRoot || (settingsRoute ? document.body : null);
    if (!root) return null;
    const headings = Array.from(root.querySelectorAll<HTMLElement>('h1,h2,h3,h4,[role="heading"],div,span'));
    const heading = headings.find((node) => {
      if (node.children.length !== 0 || !isSettingsContent(node)) return false;
      const text = node.textContent?.trim() || '';
      if (/^(Models\s*(?:&|and)\s*Usage|Model Settings|MCP Servers|MCP)$/i.test(text)) return true;
      return (/^H[1-4]$/.test(node.tagName) || node.getAttribute('role') === 'heading') && /^Models$/i.test(text);
    });
    if (heading) {
      const section = heading.closest('section');
      if (section && root.contains(section)) return section;
      const panel = heading.closest('[role="tabpanel"]');
      if (panel && root.contains(panel)) return panel as HTMLElement;
      let content: HTMLElement = heading;
      while (content.parentElement && content.parentElement !== root) {
        if (content.parentElement.classList.contains('overflow-y-auto')) return content;
        content = content.parentElement;
      }
      const fallback = heading.parentElement?.parentElement || heading.parentElement;
      return fallback && root.contains(fallback) ? fallback : root;
    }
    const refresh = findRefreshButton(root);
    const legacy = refresh?.parentElement?.parentElement?.parentElement;
    if (
      legacy &&
      root.contains(legacy) &&
      isSettingsContent(legacy) &&
      /MCP|Model Context Protocol/i.test(legacy.textContent || '')
    )
      return legacy;
    return null;
  }
  function injectCustomModelsSection(): void {
    const mount = findSettingsMount();
    const existing = document.getElementById('agy-custom-models-section');
    if (existing && mount && existing.parentElement === mount) return;
    existing?.remove();
    if (!mount) return;
    installStyles();
    const section = element('section');
    section.id = 'agy-custom-models-section';
    section.setAttribute('aria-label', 'Custom Models');
    applyHostTheme(section);
    const header = element('div', 'agy-section-header');
    const intro = element('div', 'agy-section-intro');
    intro.append(
      element('h2', '', tr('Custom Models')),
      element('p', 'agy-muted', tr('Provider connections, local models and remote gateways.')),
    );
    const addModel = button(tr('Add model'), () => openModelModal(), undefined, true, { icon: UI_ICONS.plus });
    addModel.id = 'agy-add-model';
    header.append(intro, addModel);
    const controlBar = element('div', 'agy-control-bar');
    const searchWrap = element('div', 'agy-search-wrap');
    const search = field(searchWrap, tr('Search models'), 'agy-model-search', searchTerm, 'search');
    const searchSpan = search.previousElementSibling;
    if (searchSpan) searchSpan.className = 'agy-search-label-text';
    searchWrap.append(svgIcon(UI_ICONS.search, 14));
    search.placeholder = tr('Search by name, model ID or provider');
    search.addEventListener('input', () => {
      searchTerm = search.value.trim().toLowerCase();
      void renderCustomModelsList();
    });
    const actions = element('div', 'agy-toolbar-actions');
    actions.append(
      button(tr('Discover local'), discoverLocal, undefined, false, { icon: UI_ICONS.radar }),
      button(tr('Import'), () => openImportExport('import'), undefined, false, { icon: UI_ICONS.upload }),
      button(tr('Export'), () => openImportExport('export'), undefined, false, { icon: UI_ICONS.download }),
      button(tr('Remote gateway'), openGateway, undefined, false, { icon: UI_ICONS.server }),
      button(tr('Diagnostics'), openDiagnostics, undefined, false, { icon: UI_ICONS.activity }),
    );
    controlBar.append(searchWrap, actions);
    const content = element('div');
    content.id = 'agy-custom-models-content';
    const fleet = element('div', 'agy-fleet');
    fleet.id = 'agy-google-account-pool-section';
    fleet.setAttribute('aria-label', 'Google account fleet and quotas');
    fleet.hidden = true;
    const status = statusNode();
    status.id = 'agy-main-status';
    section.append(header, controlBar, status, fleet, content);
    mount.append(section);
    void renderCustomModelsList();
  }
  let pickerSearch: { menu: HTMLElement; update: () => void; cleanup: () => void } | undefined;
  function pickerVisible(menu: HTMLElement): boolean {
    if (!menu.isConnected) return false;
    for (let node: HTMLElement | null = menu; node; node = node.parentElement) {
      if (node.hidden || node.getAttribute('aria-hidden') === 'true' || node.getAttribute('data-state') === 'closed') return false;
      const style = window.getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
    }
    return true;
  }
  function checkModelPickerSearch(): void {
    if (pickerSearch) {
      if (pickerVisible(pickerSearch.menu)) { pickerSearch.update(); return; }
      pickerSearch.cleanup();
      pickerSearch = undefined;
    }
    const menus = Array.from(document.querySelectorAll<HTMLElement>('[role="menu"], [role="listbox"]'));
    const menu = menus.find((candidate) => {
      if (!pickerVisible(candidate) || candidate.closest('#agy-modal-overlay, #agy-custom-models-section') ||
          candidate.parentElement?.closest('[role="menu"], [role="listbox"]') ||
          candidate.matches('[data-radix-menu-sub-content], [data-radix-dropdown-menu-sub-content]')) return false;
      const trigger = document.getElementById(candidate.getAttribute('aria-labelledby') || '');
      if (trigger?.closest('[role="menuitem"], [role="menuitemradio"]')) return false;
      const leaves = Array.from(candidate.querySelectorAll<HTMLElement>('*')).filter((node) => !node.children.length);
      const labels = leaves.map((node) => node.textContent?.trim() || '').filter(Boolean);
      return labels.slice(0, 2).includes('Model') && labels.some((label) => /^View\s+Usage$/i.test(label));
    });
    if (!menu) return;
    installStyles();
    const hadPickerAttr = menu.hasAttribute('data-agy-model-picker');
    const prevThemeAttr = menu.getAttribute('data-agy-theme');
    const setAttrIfChanged = (node: Element, name: string, value: string | null) => {
      if (value === null) {
        if (node.hasAttribute(name)) node.removeAttribute(name);
      } else if (node.getAttribute(name) !== value) {
        node.setAttribute(name, value);
      }
    };
    const taggedNodes = new Set<HTMLElement>();
    const tagAttr = (node: HTMLElement | null | undefined, name: string, value: string) => {
      if (!node) return;
      taggedNodes.add(node);
      setAttrIfChanged(node, name, value);
    };
    const clearNodeTag = (node: HTMLElement, name: string) => {
      setAttrIfChanged(node, name, null);
    };
    const MODEL_BRANDS: Array<[RegExp, string]> = [
      [/deepseek/i, 'deepseek'],
      [/\bclaude\b|anthropic/i, 'claude'],
      [/\bgpt[-_\s]?\d|\bgpt\b|openai|\bo[134](?:[-_\s]|$)|\bcodex\b/i, 'openai'],
      [/\bhunyuan\b|\bhy[-_\s]?\d/i, 'hunyuan'],
      [/\bsubq\b|subquadratic|\bsavant\b/i, 'subq'],
      [/gemini|gemma/i, 'gemini'],
      [/\bqwen\b|\bqwq\b/i, 'qwen'],
      [/\bgrok\b|\bxai\b/i, 'grok'],
      [/mistral|mixtral|codestral|pixtral/i, 'mistral'],
      [/minimax/i, 'minimax'],
      [/\bkimi\b|moonshot/i, 'kimi'],
    ];
    const detectModelBrand = (label: string): string | undefined =>
      MODEL_BRANDS.find(([pattern]) => pattern.test(label))?.[1];
    setAttrIfChanged(menu, 'data-agy-model-picker', '');
    applyHostTheme(menu);

    const makeSvg = (cls: string, size: number, shapes: () => SVGElement[]): SVGSVGElement => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', cls);
      svg.setAttribute('width', String(size));
      svg.setAttribute('height', String(size));
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '2');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      svg.setAttribute('aria-hidden', 'true');
      svg.append(...shapes());
      return svg;
    };

    const box = element('div', 'agy-model-search-box');
    const searchIcon = makeSvg('agy-model-search-icon', 14, () => {
      const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      circle.setAttribute('cx', '11');
      circle.setAttribute('cy', '11');
      circle.setAttribute('r', '8');
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      line.setAttribute('d', 'm21 21-4.3-4.3');
      return [circle, line];
    });
    const input = element('input', 'agy-model-search-input');
    input.type = 'search';
    input.placeholder = 'Search models…';
    input.setAttribute('aria-label', 'Search models');
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('spellcheck', 'false');
    const clearBtn = element('button', 'agy-model-search-clear');
    clearBtn.type = 'button';
    clearBtn.hidden = true;
    clearBtn.setAttribute('aria-label', 'Clear search');
    clearBtn.append(
      makeSvg('agy-icon', 12, () => {
        const p1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        p1.setAttribute('d', 'M18 6 6 18');
        const p2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        p2.setAttribute('d', 'm6 6 12 12');
        return [p1, p2];
      }),
    );
    const liveStatus = element('span', 'agy-sr-only');
    liveStatus.setAttribute('aria-live', 'polite');
    const empty = element('div', 'agy-model-no-results', 'No matching models');
    empty.hidden = true;
    const customHeader = element('div', 'agy-model-group-header');
    customHeader.setAttribute('role', 'presentation');
    customHeader.setAttribute('aria-hidden', 'true');
    const customLabel = element('span', '', tr('Custom Models'));
    const customCount = element('span', 'agy-model-group-count', '');
    customHeader.append(customLabel, customCount);
    customHeader.hidden = true;
    box.append(searchIcon, input, clearBtn, liveStatus);

    const header = Array.from(menu.querySelectorAll<HTMLElement>('*')).find((node) => !node.children.length && node.textContent?.trim() === 'Model');
    const headerRow = header?.parentElement;
    const isFlexHeader = Boolean(
      headerRow && headerRow !== menu && /flex/i.test(window.getComputedStyle(headerRow).display || ''),
    );
    const anchor = isFlexHeader && headerRow ? headerRow : header;
    if (isFlexHeader && headerRow) tagAttr(headerRow, 'data-agy-picker-header', '');
    let logo: HTMLElement | undefined;
    if (isFlexHeader && headerRow && header) {
      const svgNS = 'http://www.w3.org/2000/svg';
      logo = element('span', 'agy-picker-logo');
      logo.setAttribute('aria-hidden', 'true');
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('viewBox', '0 0 128 128');
      svg.setAttribute('focusable', 'false');
      const shapes: Array<[string, Record<string, string>]> = [
        ['rect', { x: '8', y: '8', width: '112', height: '112', rx: '30', fill: '#0A0D14', stroke: '#D4AF37', 'stroke-opacity': '0.6', 'stroke-width': '3' }],
        ['path', { d: 'M64 33 L39.5 86 L50.5 86 L64 55.5 Z', fill: '#E2E8F0' }],
        ['path', { d: 'M64 33 L64 55.5 L77.5 86 L88.5 86 Z', fill: '#E5C158' }],
        ['polygon', { points: '64,65.5 71.5,74 64,82.5 56.5,74', fill: '#06B6D4' }],
      ];
      for (const [name, attrs] of shapes) {
        const shape = document.createElementNS(svgNS, name);
        for (const [key, value] of Object.entries(attrs)) shape.setAttribute(key, value);
        svg.append(shape);
      }
      logo.append(svg);
      headerRow.insertBefore(logo, header);
    }
    (anchor || menu).insertAdjacentElement(anchor ? 'afterend' : 'afterbegin', box);
    box.after(empty);

    const displays = new Map<HTMLElement, { value: string; priority: string }>();
    const isFooterOrAction = (node: HTMLElement): boolean => {
      if (node.closest('.agy-model-search-box, .agy-model-group-header, [data-agy-picker-header], [data-agy-picker-footer], [data-agy-picker-usage], [data-agy-picker-cta]')) return true;
      const text = node.textContent?.trim() || '';
      return /^View\s+Usage$/i.test(text) || /^Upgrade\b/i.test(text) || /^Google\s+AI\b/i.test(text);
    };
    const findCheckIcon = (node: HTMLElement): SVGElement | undefined =>
      Array.from(node.querySelectorAll('svg')).find((svg) => {
        const cls = svg.getAttribute('class') || '';
        if (/\bcheck\b|lucide-check/i.test(cls)) return true;
        const d = Array.from(svg.querySelectorAll('path, polyline')).map((el) => el.getAttribute('d') || el.getAttribute('points') || '').join(' ');
        return /\b20\s+6\s+9\s+17\s+4\s+12\b|\bM20\s*6\s*9\s*17l-5-5\b/i.test(d);
      });
    const isSelectedRow = (node: HTMLElement): boolean => {
      const checked = node.getAttribute('aria-checked') || node.getAttribute('aria-selected');
      return checked === 'true' || node.getAttribute('data-state') === 'checked' || Boolean(findCheckIcon(node));
    };
    const hasLeadingIcon = (node: HTMLElement): boolean => {
      if (node.querySelector('img')) return true;
      const svgs = Array.from(node.querySelectorAll('svg'));
      if (!svgs.length) return false;
      return svgs.some((svg) => {
        const cls = svg.getAttribute('class') || '';
        return !/chevron|arrow|check|info/i.test(cls);
      });
    };
    const isInSubmenu = (node: HTMLElement): boolean => {
      const subSel = '[role="menu"], [role="listbox"], [role="dialog"], [data-radix-menu-sub-content], [data-radix-dropdown-menu-sub-content], [data-radix-popper-content-wrapper], [data-slot*="sub-content"], [data-slot*="subcontent"], [data-side], [data-align]';
      for (let el: HTMLElement | null = node.parentElement; el && el !== menu; el = el.parentElement) {
        if (el.matches(subSel)) return true;
        const firstText = el.firstElementChild?.textContent?.trim() || '';
        if (/^Thinking\s+effort$/i.test(firstText)) return true;
        const cs = window.getComputedStyle(el);
        if (cs.position === 'fixed') return true;
        if (cs.position === 'absolute') {
          const bg = cs.backgroundColor || '';
          const hasPanel = (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') ||
            Boolean(cs.boxShadow && cs.boxShadow !== 'none') ||
            Boolean(cs.backdropFilter && cs.backdropFilter !== 'none');
          if (hasPanel && el.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="option"], button').length >= 2) {
            return true;
          }
        }
      }
      return false;
    };
    const rawItems = () => Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"], [role="option"], button'))
      .filter((node) => !node.parentElement?.closest('[role="menuitem"], [role="menuitemradio"], [role="option"]') &&
        !node.closest('.agy-model-search-box, .agy-model-group-header, [data-agy-picker-header], [data-agy-picker-footer]') &&
        !isInSubmenu(node));
    const items = () => rawItems().filter((node) => !isFooterOrAction(node));
    const restore = (node: HTMLElement) => {
      const old = displays.get(node);
      if (!old) return;
      if (old.value) node.style.setProperty('display', old.value, old.priority);
      else node.style.removeProperty('display');
      displays.delete(node);
    };
    const decorateStaticSections = () => {
      for (const node of rawItems()) {
        const label = node.textContent?.trim() || '';
        if (/^View\s+Usage$/i.test(label)) {
          tagAttr(node, 'data-agy-picker-usage', '');
        } else if (/^Upgrade\b/i.test(label)) {
          tagAttr(node, 'data-agy-picker-cta', '');
          let footer: HTMLElement | null = node.parentElement;
          let chosen: HTMLElement | null = null;
          for (let depth = 0; depth < 3 && footer && footer !== menu; depth++, footer = footer.parentElement) {
            chosen = footer;
            if (/Google\s+AI|\bPro\b|\bUltra\b|limits/i.test(footer.textContent || '')) break;
          }
          if (chosen && chosen !== menu) tagAttr(chosen, 'data-agy-picker-footer', '');
        }
      }
    };
    const update = () => {
      applyHostTheme(menu);
      decorateStaticSections();
      const query = input.value.trim().toLowerCase();
      clearBtn.hidden = !input.value;
      const modelRows = items();
      const activeRowSet = new Set(modelRows);
      for (const node of taggedNodes) {
        if (!activeRowSet.has(node) && node.hasAttribute('data-agy-model-row')) {
          clearNodeTag(node, 'data-agy-model-row');
          clearNodeTag(node, 'data-agy-model-brand');
          clearNodeTag(node, 'data-agy-model-selected');
          for (const svg of node.querySelectorAll('[data-agy-check-icon]')) setAttrIfChanged(svg, 'data-agy-check-icon', null);
        }
      }
      let seenLeadingIcon = false;
      let firstCustom: HTMLElement | undefined;
      let customVisible = 0;
      let matches = 0;
      for (const node of modelRows) {
        const isIconRow = hasLeadingIcon(node);
        if (isIconRow) seenLeadingIcon = true;
        const isCustom = seenLeadingIcon && !isIconRow;
        tagAttr(node, 'data-agy-model-row', isCustom ? 'custom' : 'native');
        const brand = isCustom ? detectModelBrand(node.textContent || '') : undefined;
        if (brand) tagAttr(node, 'data-agy-model-brand', brand);
        else clearNodeTag(node, 'data-agy-model-brand');
        const checkIcon = findCheckIcon(node);
        if (isSelectedRow(node)) {
          tagAttr(node, 'data-agy-model-selected', 'true');
          if (checkIcon) tagAttr(checkIcon as unknown as HTMLElement, 'data-agy-check-icon', '');
        } else {
          clearNodeTag(node, 'data-agy-model-selected');
          for (const svg of node.querySelectorAll('[data-agy-check-icon]')) setAttrIfChanged(svg, 'data-agy-check-icon', null);
        }
        if (isCustom && !firstCustom) firstCustom = node;
        const matched = !query || (node.textContent || '').toLowerCase().includes(query);
        if (matched) {
          if (displays.has(node)) restore(node);
          if (pickerVisible(node)) {
            matches++;
            if (isCustom) customVisible++;
          }
        } else if (!displays.has(node)) {
          displays.set(node, { value: node.style.getPropertyValue('display'), priority: node.style.getPropertyPriority('display') });
          node.style.setProperty('display', 'none', 'important');
        }
      }
      if (firstCustom) {
        if (firstCustom.previousElementSibling !== customHeader) {
          firstCustom.insertAdjacentElement('beforebegin', customHeader);
        }
        const countText = String(customVisible);
        if (customCount.textContent !== countText) customCount.textContent = countText;
        const hideHeader = customVisible === 0;
        if (customHeader.hidden !== hideHeader) customHeader.hidden = hideHeader;
      } else if (customHeader.isConnected) {
        customHeader.remove();
      }
      const hidden = !query || matches > 0;
      if (empty.hidden !== hidden) empty.hidden = hidden;
      const nextStatus = query ? (matches === 0 ? 'No matching models' : `${matches} matching ${matches === 1 ? 'model' : 'models'}`) : '';
      if (liveStatus.textContent !== nextStatus) liveStatus.textContent = nextStatus;
    };
    for (const event of ['pointerdown', 'mousedown', 'click']) box.addEventListener(event, (e) => e.stopPropagation());
    clearBtn.addEventListener('click', () => {
      input.value = '';
      update();
      input.focus();
    });
    input.addEventListener('input', update);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !input.value) return;
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); input.value = ''; update(); }
      else if (event.key === 'Enter' || event.key === 'ArrowDown') {
        event.preventDefault();
        const first = items().find((node) => pickerVisible(node) && node.getAttribute('aria-disabled') !== 'true' && !(node as HTMLButtonElement).disabled);
        if (event.key === 'Enter') first?.click();
        else first?.focus();
      }
    });
    update();
    pickerSearch = {
      menu,
      update,
      cleanup: () => {
        for (const node of displays.keys()) restore(node);
        for (const node of taggedNodes) {
          clearNodeTag(node, 'data-agy-picker-header');
          clearNodeTag(node, 'data-agy-picker-usage');
          clearNodeTag(node, 'data-agy-picker-footer');
          clearNodeTag(node, 'data-agy-picker-cta');
          clearNodeTag(node, 'data-agy-model-row');
          clearNodeTag(node, 'data-agy-model-selected');
          clearNodeTag(node, 'data-agy-check-icon');
          clearNodeTag(node, 'data-agy-model-brand');
        }
        if (!hadPickerAttr) clearNodeTag(menu, 'data-agy-model-picker');
        setAttrIfChanged(menu, 'data-agy-theme', prevThemeAttr);
        logo?.remove();
        customHeader.remove();
        box.remove();
        empty.remove();
      },
    };
    setTimeout(() => { if (box.isConnected && pickerVisible(menu)) input.focus(); }, 0);
  }
  function setupInjectionObserver(): void {
    injectCustomModelsSection();
    if (!document.body) return;
    checkModelPickerSearch();
    fleetTimer = setInterval(() => { void refreshFleetQuotas(); }, 30_000);
    let pending: ReturnType<typeof setTimeout> | undefined;
    const observer = new MutationObserver(() => {
      if (pending) clearTimeout(pending);
      pending = setTimeout(() => {
        pending = undefined;
        injectCustomModelsSection();
        checkModelPickerSearch();
      }, 150);
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['hidden', 'aria-hidden', 'class', 'style', 'data-state'],
    });
    window.addEventListener(
      'pagehide',
      () => {
        observer.disconnect();
        if (pending) clearTimeout(pending);
        if (fleetTimer) clearInterval(fleetTimer);
      },
      { once: true },
    );
  }

  // --- Network Interceptor for Model Injection --------------------------

  function isSafeToIntercept(url: string): boolean {
    // Never touch the internal Connect-RPC LanguageServerService channel —
    // those responses are protocol-framed, not plain JSON, and rewriting
    // them corrupts the renderer's RPC client / store hydration.
    if (url.includes('exa.language_server_pb.')) return false;
    if (url.includes('/LanguageServerService/')) return false;
    return true;
  }

  function isJsonResponse(contentType: string | null): boolean {
    return contentType?.split(';', 1)[0].trim().toLowerCase() === 'application/json';
  }

  interface InjectedCustomModel {
    name?: string;
    displayName?: string;
    externalModelName?: string;
    enabled?: boolean;
    nativePickerAvailable?: boolean;
    nativeCatalogId?: string;
    nativeModelId?: string;
    nativeContextWindow?: number;
    contextWindow?: number;
    nativeMaxOutputTokens?: number;
    maxOutputTokens?: number;
    nativeModelExperiments?: unknown;
  }

  interface CatalogModelEntry {
    displayName?: string;
    model?: string;
    [key: string]: unknown;
  }

  interface TrackedXHR extends XMLHttpRequest {
    _agy_url?: string;
    _agy_method?: string;
    _agy_async?: boolean;
  }

  const customModelsCache: { models: InjectedCustomModel[]; ts: number } = { models: [], ts: 0 };

  function injectMissingCustomModels(parsed: Record<string, unknown>, customModels: InjectedCustomModel[]): boolean {
    const key = ['models', 'availableModels', 'available_models'].find((name) => parsed[name] !== undefined) || 'models';
    const collection = parsed[key];
    // Preserve list/protocol shapes we do not own; the proxy handles array catalogs.
    if (collection !== undefined && (!collection || typeof collection !== 'object' || Array.isArray(collection))) return false;
    const modelsObj = (collection || {}) as Record<string, CatalogModelEntry>;
    const legacySlug = (model: InjectedCustomModel) => 'custom-' + String(model.externalModelName || model.name || '')
      .replace(/^models\//, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
    const usedLabels = new Set(Object.values(modelsObj).map((entry) => entry?.displayName).filter((label) => typeof label === 'string'));
    let changed = false;
    for (const model of customModels) {
      if (model.nativePickerAvailable === false) continue;
      const authoritative = typeof model.nativeCatalogId === 'string' && typeof model.nativeModelId === 'string';
      const slug = authoritative ? model.nativeCatalogId : legacySlug(model);
      // Compatibility with older IPC: never guess a shared external alias for effort variants.
      if (!authoritative && customModels.filter((other) => legacySlug(other) === slug).length !== 1) continue;
      const placeholder = authoritative ? model.nativeModelId : 'MODEL_PLACEHOLDER_M' +
        (400 + hashCodeStr(String(model.displayName || model.name || 'custom-model').toLowerCase()) % 200);
      const baseLabel = model.displayName || model.name;
      // The proxy is authoritative. Reinjection must not overwrite its capabilities or add a legacy duplicate.
      if (Object.prototype.hasOwnProperty.call(modelsObj, slug) || Object.entries(modelsObj).some(([id, entry]) =>
        id.startsWith('custom-') && entry?.model === placeholder && entry.displayName === baseLabel,
      )) continue;
      let displayName = baseLabel;
      if (usedLabels.has(displayName) || customModels.filter((entry) => (entry.displayName || entry.name) === baseLabel).length > 1)
        displayName = `${baseLabel} (${String(model.name).replace(/^models\//, '')})`;
      let suffix = 2;
      while (usedLabels.has(displayName)) displayName = `${baseLabel} (${String(model.name).replace(/^models\//, '')} #${suffix++})`;
      usedLabels.add(displayName);
      modelsObj[slug] = {
        displayName, recommended: true,
        maxTokens: model.nativeContextWindow || model.contextWindow || 1048576,
        maxOutputTokens: model.nativeMaxOutputTokens || model.maxOutputTokens || 4096,
        tokenizerType: 'LLAMA_WITH_SPECIAL', model: placeholder,
        apiProvider: 'API_PROVIDER_GOOGLE_GEMINI', modelProvider: 'MODEL_PROVIDER_GOOGLE',
        ...(authoritative && model.nativeModelExperiments ? { modelExperiments: model.nativeModelExperiments } : {}),
      };
      changed = true;
    }
    if (changed) parsed[key] = modelsObj;
    return changed;
  }

  async function getCustomModelsForInjection(): Promise<InjectedCustomModel[]> {
    if (Date.now() - customModelsCache.ts < 30000) return customModelsCache.models;
    try {
      customModelsCache.models = (await storageAPI.getCustomModels()).filter((model) => model.enabled !== false);
      customModelsCache.ts = Date.now();
    } catch {
      /* ignore */
    }
    return customModelsCache.models;
  }

  // Intercept XHR to inject custom models into GetAvailableModels responses
  const origXHROpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (
    method: string,
    url: string | URL,
    async?: boolean,
    username?: string | null,
    password?: string | null,
  ) {
    const xhr = this as TrackedXHR;
    xhr._agy_url = typeof url === 'string' ? url : url.toString();
    xhr._agy_method = method;
    xhr._agy_async = async !== false;
    return origXHROpen.call(this, method, url, async !== false, username, password);
  };

  const origXHRSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (body?: Document | XMLHttpRequestBodyInit | null) {
    const xhr = this as TrackedXHR;
    const url: string = xhr._agy_url || '';

    if ((url.includes('GetAvailableModels') || url.includes('fetchAvailableModels')) && isSafeToIntercept(url)) {
      // Warm the cache without delaying native XHR events. If it is not ready by
      // DONE, leave the response alone; load/readystatechange ordering must survive.
      if (xhr._agy_async) void getCustomModelsForInjection();
      const origOnReady = this.onreadystatechange;
      this.onreadystatechange = (ev: Event) => {
        if (
          this.readyState === 4 &&
          this.status === 200 &&
          (this.responseType === '' || this.responseType === 'text') &&
          isJsonResponse(this.getResponseHeader('content-type'))
        ) {
          const customModels = customModelsCache.models;
          if (customModels && customModels.length > 0) {
            try {
              const responseText = this.responseText;
              if (responseText && responseText.length > 10) {
                const parsed = JSON.parse(responseText) as Record<string, unknown>;
                if (injectMissingCustomModels(parsed, customModels)) {
                  // Override only a changed response; keep native event ordering intact.
                  Object.defineProperty(this, 'responseText', { value: JSON.stringify(parsed), writable: true });
                  Object.defineProperty(this, 'response', { value: JSON.stringify(parsed), writable: true });
                }
              }
            } catch {
              /* ignore parse errors */
            }
          }
        }
        if (origOnReady) origOnReady.call(this, ev);
      };
    }
    return origXHRSend.call(this, body);
  };

  // Intercept fetch responses for model endpoints
  const origFetch = window.fetch;
  window.fetch = async function (input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const response = await origFetch.call(window, input, init);

    if (
      (url.includes('GetAvailableModels') || url.includes('fetchAvailableModels')) &&
      isSafeToIntercept(url) &&
      response.ok
    ) {
      if (!isJsonResponse(response.headers.get('content-type'))) {
        return response;
      }
      const customModels = await getCustomModelsForInjection();
      if (customModels && customModels.length > 0) {
        try {
          const cloned = response.clone();
          const text = await cloned.text();
          if (text && text.length > 10) {
            const parsed = JSON.parse(text) as Record<string, unknown>;
            if (!injectMissingCustomModels(parsed, customModels)) return response;
            return new Response(JSON.stringify(parsed), {
              status: response.status,
              statusText: response.statusText,
              headers: response.headers,
            });
          }
        } catch {
          /* ignore parse errors */
        }
      }
    }
    return response;
  };

  function hashCodeStr(s: string): number {
    let h = 5381;
    for (let i = 0; i < s.length; i++) {
      h = (h << 5) + h + s.charCodeAt(i);
      h = h & h;
    }
    return Math.abs(h);
  }

  // Start the observer
  setupInjectionObserver();
});
