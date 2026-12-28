import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { launchBrowserOrSkip } from './browser-helper.mjs';
import { injectAxe, runAxeAudit, resetA11yReport } from './a11y-helper.mjs';

const SHOT_DIR = process.env.AGY_SETTINGS_SHOT_DIR ? path.resolve(process.env.AGY_SETTINGS_SHOT_DIR) : '';
if (SHOT_DIR) fs.mkdirSync(SHOT_DIR, { recursive: true });

const PANELS_JS = fs.readFileSync(path.resolve('src/features/plugin/lib/native-panels.js'), 'utf8');
const DASHBOARD_JS = fs.readFileSync(path.resolve('src/features/plugin/lib/dashboard.mjs'), 'utf8').replaceAll('export function', 'function');
const HELPERS_JS = fs.readFileSync(path.resolve('src/features/plugin/lib/account-helpers.mjs'), 'utf8').replaceAll('export function', 'function');

const HOST_HTML = `<!doctype html>
<html lang="en" class="dark">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Agy Kit Settings Harness</title>
<style>
  :root {
    --background: #f5f5f7;
    --card: #ffffff;
    --secondary: #e8e8ed;
    --foreground: #111114;
    --secondary-foreground: #2c2c34;
    --muted-foreground: #52525b;
    --border: rgba(60,60,67,0.22);
    --primary: #0071ec;
    --primary-foreground: #ffffff;
    --success: #15803d;
    --warning: #b45309;
    --error: #dc2626;
    --ring: #007aff;
    --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    --font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    color-scheme: light;
  }
  html.dark {
    --background: #0d0d10;
    --card: #161619;
    --secondary: #26262b;
    --foreground: #f2f2f7;
    --secondary-foreground: #d1d1d6;
    --muted-foreground: #9f9fab;
    --border: rgba(255,255,255,0.12);
    --primary: #0a84ff;
    --primary-foreground: #ffffff;
    --success: #30d158;
    --warning: #ff9f0a;
    --error: #ff453a;
    --ring: #0a84ff;
    color-scheme: dark;
  }
  * { box-sizing: border-box; }
  html, body, #root { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: var(--background); color: var(--foreground); font-family: var(--font-sans); font-size: 13px; -webkit-font-smoothing: antialiased; }
  .pt-host-section { display: flex; flex-direction: column; gap: 10px; }
  .pt-host-section-title { margin: 0; font-size: 15px; font-weight: 600; color: var(--foreground); letter-spacing: -0.01em; }
  .pt-host-card { background: var(--card); border: 1px solid var(--border); border-radius: 16px; overflow: hidden; }
  .pt-host-card > :not(:first-child) { border-top: 1px solid var(--border); }
  .pt-host-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 13px 16px; min-height: 52px; }
  .pt-host-row-copy { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1; }
  .pt-host-row-label { font-size: 13px; font-weight: 500; color: var(--foreground); line-height: 1.4; }
  .pt-host-row-desc { font-size: 12px; color: var(--muted-foreground); line-height: 1.48; }
  .pt-host-row-right { flex: none; display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
  .pt-host-switch { position: relative; width: 38px; height: 22px; border-radius: 9999px; border: 0; padding: 2px; background: rgba(120,120,128,0.44); cursor: pointer; flex: none; transition: background 140ms ease; display: inline-flex; align-items: center; }
  .pt-host-switch[aria-checked="true"] { background: #0071ec; }
  .pt-host-switch::after { content: ''; width: 18px; height: 18px; border-radius: 9999px; background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,0.28); transform: translateX(0); transition: transform 140ms ease; }
  .pt-host-switch[aria-checked="true"]::after { transform: translateX(16px); }
  .pt-host-switch:disabled { opacity: 0.45; cursor: not-allowed; }
  .pt-host-switch:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
  .pt-host-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 30px; padding: 0 12px; border-radius: 9999px; font: inherit; font-size: 12px; font-weight: 500; cursor: pointer; border: 1px solid transparent; background: transparent; color: var(--foreground); white-space: nowrap; }
  .pt-host-btn:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
  .pt-host-btn:disabled { opacity: 0.45; cursor: not-allowed; }
  .pt-host-btn[data-variant="primary"] { background: #0071ec; color: #fff; }
  .pt-host-btn[data-variant="secondary"] { background: color-mix(in srgb, var(--secondary) 75%, var(--card)); border-color: var(--border); color: var(--foreground); }
  .pt-host-btn[data-variant="ghost"] { background: transparent; color: var(--foreground); }
  .pt-host-btn[data-variant="ghost"]:hover:not(:disabled) { background: color-mix(in srgb, var(--foreground) 7%, transparent); }
  .pt-host-btn[data-size="icon"] { width: 30px; height: 30px; padding: 0; border-radius: 8px; }
  .pt-host-btn[data-size="icon-lg"] { width: 34px; height: 34px; padding: 0; border-radius: 9999px; border-color: var(--border); }
  .pt-host-select-menu { position: fixed; z-index: 9500; min-width: 180px; background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 4px; box-shadow: 0 12px 32px rgba(0,0,0,0.28); }
  .pt-host-select-item { display: flex; width: 100%; align-items: center; padding: 6px 10px; border: 0; border-radius: 6px; background: transparent; color: var(--foreground); font: inherit; font-size: 12.5px; cursor: pointer; text-align: left; }
  .pt-host-select-item:hover, .pt-host-select-item[data-selected="true"] { background: var(--secondary); }
  .pt-host-disclosure { border-top: 1px solid var(--border); padding: 10px 16px; }
  .pt-host-disclosure > summary { cursor: pointer; font-size: 12px; font-weight: 500; color: var(--foreground); list-style: none; }
  .tabular-nums { font-variant-numeric: tabular-nums; }
  .animate-spin { animation: spin 1s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
</head>
<body>
<div id="root"></div>
<script>
(() => {
  let rootComponent = null;
  let rootEl = null;
  let pendingEffects = [];
  let stateIdx = 0, effectIdx = 0, refIdx = 0;
  let curSlot = null;
  const componentHooks = new Map();
  let renderScheduled = false;
  let renderGuard = 0;
  const Fragment = Symbol('Fragment');

  function createElement(type, props, ...children) {
    const flat = [];
    const push = (c) => {
      if (c == null || c === false || c === true) return;
      if (Array.isArray(c)) { c.forEach(push); return; }
      flat.push(c);
    };
    children.forEach(push);
    return { type, props: props || {}, children: flat };
  }
  function getSlot(key) {
    if (!componentHooks.has(key)) componentHooks.set(key, { states: [], effects: [], refs: [] });
    return componentHooks.get(key);
  }
  const React = {
    Fragment,
    createElement,
    Component: class Component { constructor(props) { this.props = props; this.state = {}; } },
    useId: () => 'agy-id',
    useRef: (init) => {
      if (!curSlot) return { current: init };
      const i = refIdx++;
      if (!(i in curSlot.refs)) curSlot.refs[i] = { current: init };
      return curSlot.refs[i];
    },
    useState: (init) => {
      const slot = curSlot;
      const i = stateIdx++;
      if (!(i in slot.states)) slot.states[i] = typeof init === 'function' ? init() : init;
      const set = (next) => {
        const val = typeof next === 'function' ? next(slot.states[i]) : next;
        if (Object.is(val, slot.states[i])) return;
        // Avoid infinite loop when DOM-element callback refs fire on full innerHTML re-render
        if (val && typeof val === 'object' && val.nodeType === 1 && slot.states[i] && slot.states[i].nodeType === 1) {
          const sameTag = val.tagName === slot.states[i].tagName;
          const sameId = val.getAttribute?.('data-testid') === slot.states[i].getAttribute?.('data-testid');
          slot.states[i] = val;
          if (sameTag && sameId) return;
        } else {
          slot.states[i] = val;
        }
        scheduleRender();
      };
      return [slot.states[i], set];
    },
    useEffect: (fn, deps) => {
      const slot = curSlot;
      const i = effectIdx++;
      const prev = slot.effects[i];
      const changed = !prev || !deps || !prev.deps || deps.length !== prev.deps.length || deps.some((d, idx) => !Object.is(d, prev.deps[idx]));
      if (changed) {
        pendingEffects.push(() => {
          if (prev?.cleanup) try { prev.cleanup(); } catch {}
          const cleanup = fn();
          slot.effects[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : null };
        });
      }
    },
    useLayoutEffect: (fn, deps) => React.useEffect(fn, deps),
    useSyncExternalStore: (sub, getSnap) => {
      const [, bump] = React.useState(0);
      React.useEffect(() => sub?.(() => bump((n) => n + 1)), [sub]);
      return getSnap();
    },
  };
  let burstTimer = null;
  function scheduleRender() {
    if (renderScheduled) return;
    if (++renderGuard > 80) return;
    if (!burstTimer) burstTimer = setTimeout(() => { renderGuard = 0; burstTimer = null; }, 50);
    renderScheduled = true;
    queueMicrotask(() => { renderScheduled = false; flushRender(); });
  }
  const activeKeys = new Set();
  function renderNode(vnode, pathKey) {
    if (vnode == null || vnode === false || vnode === true) return null;
    if (typeof vnode === 'string' || typeof vnode === 'number') return document.createTextNode(String(vnode));
    if (vnode.type === Fragment) {
      const frag = document.createDocumentFragment();
      (vnode.children || []).forEach((c, idx) => { const n = renderNode(c, pathKey + '.f' + (c?.props?.key ?? idx)); if (n) frag.appendChild(n); });
      return frag;
    }
    if (typeof vnode.type === 'function') {
      const key = pathKey + ':' + (vnode.type.name || 'anon') + ':' + (vnode.props?.key ?? '');
      activeKeys.add(key);
      const prevSlot = curSlot, prevS = stateIdx, prevE = effectIdx, prevR = refIdx;
      curSlot = getSlot(key); stateIdx = 0; effectIdx = 0; refIdx = 0;
      let out;
      try { out = vnode.type({ ...vnode.props, children: vnode.children.length <= 1 ? vnode.children[0] : vnode.children }); }
      finally { curSlot = prevSlot; stateIdx = prevS; effectIdx = prevE; refIdx = prevR; }
      return renderNode(out, key);
    }
    const isSvg = ['svg','path','circle','rect','line','polyline','polygon','g'].includes(vnode.type);
    const el = isSvg ? document.createElementNS('http://www.w3.org/2000/svg', vnode.type) : document.createElement(vnode.type);
    const props = vnode.props || {};
    for (const [k, v] of Object.entries(props)) {
      if (k === 'key' || k === 'children' || v == null) continue;
      if (k.startsWith('aria-') && typeof v === 'boolean') {
        el.setAttribute(k, String(v));
        continue;
      }
      if (v === false) continue;
      if (k === 'ref') {
        if (typeof v === 'function') { try { v(el); } catch {} }
        else if (v && typeof v === 'object') v.current = el;
      } else if (k === 'className') {
        if (isSvg) el.setAttribute('class', v); else el.className = v;
      } else if (k === 'style' && typeof v === 'object') {
        for (const [sk, sv] of Object.entries(v)) {
          if (sv == null) continue;
          if (sk.startsWith('--')) el.style.setProperty(sk, String(sv));
          else el.style[sk] = typeof sv === 'number' && !['opacity','zIndex','flex','flexGrow','flexShrink','fontWeight','lineHeight','order'].includes(sk) ? sv + 'px' : String(sv);
        }
      } else if (k.startsWith('on') && typeof v === 'function') {
        const evt = k.slice(2).toLowerCase();
        const isTextChange = evt === 'change' && ((vnode.type === 'input' && ['text','search','password','range',undefined].includes(props.type)) || vnode.type === 'textarea');
        el.addEventListener(isTextChange ? 'input' : evt, v);
      } else if (k === 'value') {
        if ('value' in el) el.value = String(v);
        else el.setAttribute('value', String(v));
      } else if (['checked','disabled','readOnly','autoFocus','spellCheck'].includes(k)) {
        el[k] = Boolean(v);
        if (v && (k === 'disabled' || k === 'checked')) el.setAttribute(k, '');
      } else if (k === 'htmlFor') {
        el.setAttribute('for', String(v));
      } else if (['strokeWidth','strokeLinecap','strokeLinejoin','preserveAspectRatio','fillRule','clipRule','vectorEffect'].includes(k)) {
        el.setAttribute(k.replace(/[A-Z]/g, m => '-' + m.toLowerCase()), String(v));
      } else if (k === 'viewBox') {
        el.setAttribute('viewBox', String(v));
      } else if (v === true) {
        el.setAttribute(k, '');
      } else {
        el.setAttribute(k, String(v));
      }
    }
    (vnode.children || []).forEach((c, idx) => { const n = renderNode(c, pathKey + '.' + (c?.props?.key ?? idx)); if (n) el.appendChild(n); });
    return el;
  }
  const ICONS = {
    tune: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    close: '<path d="M18 6 6 18M6 6l12 12"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M3 21v-5h5"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    warning: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
    keyboard_arrow_down: '<path d="m6 9 6 6 6-6"/>',
    chevron_right: '<path d="m9 18 6-6-6-6"/>',
    chevron_left: '<path d="m15 18-6-6 6-6"/>',
    open_in_new: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    add: '<path d="M12 5v14M5 12h14"/>',
    check: '<path d="m5 12 5 5L20 7"/>',
    check_circle: '<circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/>',
    play_arrow: '<polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none"/>',
    edit: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    delete: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>',
    download: '<path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
  };
  function patchIconsAndIndicators() {
    document.querySelectorAll('g[data-ico]').forEach(g => {
      g.outerHTML = ICONS[g.getAttribute('data-ico')] || ICONS.info;
    });
    document.querySelectorAll('.pt-tabs').forEach(nav => {
      const sel = nav.querySelector('[aria-current="page"]');
      if (sel && sel.offsetWidth) {
        nav.style.setProperty('--pt-tab-x', sel.offsetLeft + 'px');
        nav.style.setProperty('--pt-tab-y', sel.offsetTop + 'px');
        nav.style.setProperty('--pt-tab-w', sel.offsetWidth + 'px');
        nav.style.setProperty('--pt-tab-h', sel.offsetHeight + 'px');
        nav.setAttribute('data-tab-indicator', '');
      }
    });
  }
  function flushRender() {
    if (!rootComponent || !rootEl) return;
    const activeEl = document.activeElement;
    const activeTestId = activeEl?.getAttribute?.('data-testid');
    const selStart = activeEl?.selectionStart;
    const selEnd = activeEl?.selectionEnd;
    const scrollEl = document.querySelector('.pt-settings-panel');
    const prevScroll = scrollEl ? scrollEl.scrollTop : 0;
    activeKeys.clear();
    pendingEffects = [];
    const dom = renderNode(createElement(rootComponent, {}), 'root');
    rootEl.innerHTML = '';
    if (dom) rootEl.appendChild(dom);
    for (const [k, slot] of componentHooks.entries()) {
      if (!activeKeys.has(k)) {
        slot.effects.forEach(e => { if (e?.cleanup) try { e.cleanup(); } catch {} });
        componentHooks.delete(k);
      }
    }
    patchIconsAndIndicators();
    const nextScrollEl = document.querySelector('.pt-settings-panel');
    if (nextScrollEl && prevScroll) {
      nextScrollEl.scrollTop = prevScroll;
      const nav = document.querySelector('[data-testid="agy-settings-nav"]');
      if (nav) nav.toggleAttribute('data-scrolled', prevScroll > 4);
    }
    if (activeTestId) {
      const target = document.querySelector('[data-testid="' + activeTestId + '"]');
      if (target && target !== document.activeElement) {
        target.focus({ preventScroll: true });
        if (typeof selStart === 'number' && typeof target.setSelectionRange === 'function') {
          try { target.setSelectionRange(selStart, selEnd ?? selStart); } catch {}
        }
      }
    }
    const effects = pendingEffects; pendingEffects = [];
    effects.forEach(fn => { try { fn(); } catch {} });
  }

  window.React = React;
  window.ReactDOM = { createPortal: (node) => node, flushSync: (fn) => { fn(); flushRender(); } };
  window.dq = ({ name, size = 16, className = '', style }) => createElement('span', {
    className: 'pt-ico ' + className, 'aria-hidden': 'true',
    style: { display: 'inline-flex', width: size, height: size, flex: 'none', alignItems: 'center', justifyContent: 'center', ...(style || {}) },
  }, createElement('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.85, strokeLinecap: 'round', strokeLinejoin: 'round' },
    createElement('g', { 'data-ico': name })));
  window.VP = ({ title, children }) => createElement('section', { className: 'pt-host-section' },
    title ? createElement('h2', { className: 'pt-host-section-title' }, title) : null, children);
  window.TP = ({ children }) => createElement('div', { className: 'pt-host-card' }, children);
  window.UP = ({ label, description, descriptionId, extraContent, rightElement, ...rest }) => createElement('div', { className: 'pt-host-row', ...rest },
    createElement('div', { className: 'pt-host-row-copy' },
      label != null ? createElement('div', { className: 'pt-host-row-label' }, label) : null,
      description != null ? createElement('div', { className: 'pt-host-row-desc', id: descriptionId }, description) : null,
      extraContent || null),
    rightElement != null ? createElement('div', { className: 'pt-host-row-right' }, rightElement) : null);
  window.XP = ({ checked, onCheckedChange, disabled, ...rest }) => createElement('button', {
    type: 'button', role: 'switch', 'aria-checked': Boolean(checked), disabled: Boolean(disabled),
    className: 'pt-host-switch',
    onClick: () => { if (!disabled) onCheckedChange?.(!checked); },
    ...rest
  });
  window.Uy = ({ variant = 'secondary', size = 'sm', asChild, onClick, disabled, className = '', children, tooltip, ...rest }) => {
    const arr = Array.isArray(children) ? children : (children != null ? [children] : []);
    if (asChild && arr[0] && typeof arr[0] === 'object') {
      return { ...arr[0], props: { ...(arr[0].props || {}), className: ('pt-host-btn ' + (arr[0].props?.className || '') + ' ' + className).trim(), 'data-variant': variant, 'data-size': size }, children: arr[0].children || [] };
    }
    return createElement('button', { type: rest.type || 'button', disabled: Boolean(disabled), className: ('pt-host-btn ' + className).trim(), 'data-variant': variant, 'data-size': size, title: tooltip, onClick, ...rest }, ...arr);
  };
  window.k0 = ({ trigger, defaultExpanded, dataTestId, children }) => createElement('details', { className: 'pt-host-disclosure', open: Boolean(defaultExpanded), 'data-testid': dataTestId },
    createElement('summary', {}, trigger), children);
  window.Sy = () => null;
  window.HC = ({ children }) => createElement('div', { style: { position: 'relative', display: 'inline-flex' } }, children);
  window.IC = ({ children }) => (Array.isArray(children) ? children[0] : children) || null;
  window.JC = () => null;
  window.kT = ({ children }) => createElement('div', { style: { position: 'relative', display: 'inline-flex' } }, children);
  window.lT = ({ children }) => (Array.isArray(children) ? children[0] : children) || null;
  window.mT = () => null;
  window.nT = ({ children, onClick, selected, ...rest }) => createElement('button', { type: 'button', className: 'pt-host-select-item', 'data-selected': String(Boolean(selected)), onClick, ...rest }, children);

  window.__mountHarness = (optsInit = {}, scenario = {}) => {
    renderGuard = 0;
    componentHooks.clear();
    let rev = 1;
    const listeners = new Set();
    const emit = () => { rev++; listeners.forEach(l => l()); scheduleRender(); };
    window.__calls = { reset: 0, import: [], export: 0, changes: [] };
    let opts = {
      enabled: true, language: 'en', customFont: '', customFontWeight: 0, compact: true,
      userBubbleTint: false, userBubblePreset: 'accent', userBubbleColor: '#2F75C3', userBubbleStrength: 20,
      customCssEnabled: false, titlebarQuickPanel: false,
      composerWorkingBeam: false, composerWorkingBeamPalette: 'gemini', composerWorkingBeamSpeed: 100,
      composerQuotaHalo: false, composerQuotaHaloWindow: 'auto', composerQuotaHaloTone: 'semantic',
      sidebarRunningBeam: false, sidebarRunningBeamPalette: 'sync', sidebarRunningBeamStyle: 'sweep', sidebarRunningBeamSpeed: 100, sidebarHideNativeSpinner: true,
      sidebarRunningGroup: false, sidebarRunningGroupKeepUnread: false, sidebarRunningGroupKeepRead: false, sidebarProjectLimit: 0,
      taskbarBadge: true, keepTurnOutline: true, keepOverviewOpen: true, pinOverview: false,
      pricingMode: 'standard', tokenUnit: 'compact', currency: 'USD',
      contextRing: true, speedStats: true, composerIndicatorTone: 'semantic', composerIndicatorCompact: false,
      progress: true, progressOrb: true, overviewQuota: false, overviewCodexQuota: false,
      composerQuota: false, composerQuotaWindow: 'auto', subagentTelemetry: true,
      timing: true, toolDetails: true, turnMeta: false,
      stageUpdates: true, efficientIO: false, autoAllow: false, autoAllowScope: 'once', autoAllowTurboOnly: true,
      sessionSearch: true, bundledRules: true, responseBranch: true, messageEdit: true, fileContextMenu: true,
      sshCommandPaste: true, pasteCollapse: false, pasteCollapseThreshold: 2000,
      sidebarFolderDrop: true, sidebarFolderDropPin: false,
      multiAccount: false, accountSwitcher: true, autoSwitchAccount: false, autoSwitchQuotaGroup: 'any',
      proxyEnabled: false, proxyUrl: '', proxyBypass: 'localhost,127.0.0.1,::1', proxyForceHttp1: false,
      contextLimit: 0, syncEnabled: false, syncDir: '', syncDeviceName: '', syncSshHosts: '', syncPrivacyMode: false, syncSharedQuotaPool: false,
      updateChannel: 'stable', autoCheckUpdates: true, autoInstallUpdates: false,
      betaThinkingTranslate: false, betaActivityTranslate: false, betaSidebarTitleTranslate: false,
      betaThinkingEngine: 'free', betaThinkingDisplay: 'replace', betaThinkingTrigger: 'auto',
      betaComposerPredict: false, betaAiModel: '', betaAiTranslateModel: '', betaAiPredictModel: '',
      externalSubagents: false, externalWorkerTarget: '', externalPermission: 'read-only',
      ...optsInit
    };
    const models = scenario.models || [];
    const providers = scenario.providers || [];
    const panels = window.__agyPanels({
      adapter: { router: () => ({ navigate: async () => {} }) },
      bindings: { k0: window.k0, HC: window.HC, IC: window.IC, JC: window.JC, Uy: window.Uy, dq: window.dq },
      t: (v) => v,
      version: '2.7.0',
      defaults: { ...opts },
      project: { name: 'Agy Kit', githubUrl: 'https://github.com/example/agy-kit' },
      platform: 'win32',
      state: () => ({ contextWindow: { maxTokens: 512000 } }),
      options: () => opts,
      subscribe: (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
      revision: () => rev,
      dashboard: () => ({}),
      settingsError: () => '',
      consumeRequestedTab: () => 'settings',
      consumeScrollToAbout: () => false,
      change: async (patch) => { window.__calls.changes.push(patch); opts = { ...opts, ...patch }; emit(); },
      resetSettings: async () => { window.__calls.reset += 1; emit(); },
      exportSettings: async () => { window.__calls.export += 1; return { ok: true, strippedProxyAuth: false }; },
      importSettings: async (raw) => { window.__calls.import.push(raw); return { ok: true, appliedCount: 2 }; },
      loadLocalFonts: async () => ['Inter', 'JetBrains Mono'],
      fontInfo: () => ({}),
      windowsDirectLauncher: () => ({ exists: false }),
      betaProviders: () => providers,
      betaProvidersList: async () => {
        if (scenario.providersMode === 'loading') return new Promise(() => {});
        if (scenario.providersMode === 'error') throw new Error('Simulated provider store error');
        return { ok: true, providers };
      },
      betaProviderSave: async (entry) => {
        const saved = { ...entry, id: entry.id || 'prov-new-1' };
        const idx = providers.findIndex(p => p.id === saved.id);
        if (idx >= 0) providers[idx] = saved; else providers.push(saved);
        return { ok: true, provider: saved, providers: [...providers] };
      },
      betaProviderDelete: async (id) => {
        const idx = providers.findIndex(p => p.id === id);
        if (idx >= 0) providers.splice(idx, 1);
        return { ok: true, providers: [...providers] };
      },
      request: async (method) => {
        if (method === 'models.list') {
          if (scenario.modelsMode === 'loading') return new Promise(() => {});
          if (scenario.modelsMode === 'error') throw new Error('Simulated models RPC error');
          return { ok: true, models };
        }
        if (method === 'update.status') return { status: 'idle' };
        return { ok: true };
      },
      proxyStatus: () => ({ mismatch: false, reason: 'idle', canRelaunch: true }),
      loadProxyStatus: async () => {},
    });
    rootComponent = panels.Page;
    rootEl = document.getElementById('root');
    flushRender();
  };
  window.__triggerMockImport = (fileName, text) => {
    const input = document.querySelector('[data-testid="agy-import-settings-input"]');
    if (!input) throw new Error('Missing import input');
    const file = new File([text], fileName, { type: 'application/json' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  window.__forceRefetch = () => {
    const btn = document.querySelector('[data-testid="agy-settings-panel"]');
    return Boolean(btn);
  };
})();
</script>
<script>
${DASHBOARD_JS}
${HELPERS_JS}
globalThis.__agyDashboard = { modelIdentity, timestampToMs, resolveWeeklyQuotaWindow, dateRange, summarizeRequests, subscriptionIdentity, distributionModels, summarizeDevices, distributionDevices, projectIdentity, summarizeProjects, distributionProjects };
globalThis.__agyAccounts = { resolveCurrentAccount, quotaGroupMeta, resolveModelQuotaGroup, accountBucketStatus, summarizeAccountQuota, formatRelativeTime, formatResetCountdown, formatCompactCountdown, accountInitials, selectAutoSwitchCandidate };
</script>
<script>
${PANELS_JS}
</script>
</body>
</html>`;

const CATS = ['general', 'beams', 'features', 'accounts', 'system', 'beta'];

function startFixtureServer() {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Connection': 'close' });
    res.end(HOST_HTML);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}/`,
        close: () => { server.closeAllConnections?.(); server.close(); },
      });
    });
  });
}

test('Playwright: Agy Kit Settings redesign covers all 6 sections in dark, light, small windows, search, confirms, provider states, and a11y', async (t) => {
  const browser = await launchBrowserOrSkip(t);
  if (!browser) return;
  resetA11yReport();
  const fixture = await startFixtureServer();
  const shot = async (page, name) => {
    if (!SHOT_DIR) return;
    await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`), timeout: 6000 });
  };

  try {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
    const page = await ctx.newPage();
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(fixture.url, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => window.__mountHarness());
    await page.waitForSelector('[data-testid="agy-settings-categories"]');

    // 1. Dark mode: all 6 sections, single About placement, distinct main vs section tabs, sticky scroll
    for (const cat of CATS) {
      await page.click(`[data-testid="agy-settings-cat-${cat}"]`);
      await page.waitForTimeout(60);
      const aboutCount = await page.locator('[data-testid="agy-about-version"]').count();
      assert.equal(aboutCount, cat === 'system' ? 1 : 0, `About must appear only in System (got ${aboutCount} in ${cat})`);
      const overflowX = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      assert.equal(overflowX, false, `Unexpected horizontal scroll in dark/${cat}`);
      await shot(page, `dark-${cat}`);
    }

    // Distinct main pill bar vs underline section tab strip
    const tabDiff = await page.evaluate(() => {
      const main = document.querySelector('[data-testid="agy-page-tabs"]');
      const sec = document.querySelector('[data-testid="agy-settings-categories"]');
      return {
        mainRadius: parseFloat(getComputedStyle(main).borderRadius),
        secRadius: parseFloat(getComputedStyle(sec).borderRadius),
        secBorderTop: parseFloat(getComputedStyle(sec).borderTopWidth),
      };
    });
    assert.ok(tabDiff.mainRadius >= 100, `Main tabs should stay pill-shaped (got ${tabDiff.mainRadius})`);
    assert.equal(tabDiff.secRadius, 0, 'Section tabs on desktop should use flat underline style');
    assert.equal(tabDiff.secBorderTop, 0, 'Section tabs should not have an enclosing capsule border');

    // Sticky nav & header stay visible on scroll with data-scrolled hairline
    await page.click('[data-testid="agy-settings-cat-features"]');
    await page.waitForTimeout(60);
    const stickyState = await page.evaluate(() => {
      const pane = document.querySelector('.pt-settings-panel');
      pane.scrollTop = 260;
      pane.dispatchEvent(new Event('scroll'));
      const hdr = document.querySelector('[data-testid="agy-management-header"]').getBoundingClientRect();
      const nav = document.querySelector('[data-testid="agy-settings-nav"]');
      const navRect = nav.getBoundingClientRect();
      return { scrolled: nav.hasAttribute('data-scrolled'), hdrTop: hdr.top, navTop: navRect.top, navBottom: navRect.bottom };
    });
    assert.equal(stickyState.scrolled, true, 'Settings nav must set data-scrolled when content scrolls');
    assert.ok(stickyState.hdrTop >= 0 && stickyState.navTop >= 0 && stickyState.navBottom < 200, 'Header and section tabs must remain pinned while scrolling');

    // Dependent control cues & calm warnings
    await page.click('[data-testid="agy-settings-cat-general"]');
    await page.waitForSelector('[data-testid="agy-custom-font-weight"]');
    assert.equal(await page.locator('[data-testid="agy-custom-font-weight"]').isDisabled(), true);
    await page.waitForSelector('[data-testid="agy-custom-font-weight-reason"]');

    await page.click('[data-testid="agy-settings-cat-accounts"]');
    await page.waitForSelector('[data-testid="agy-multi-account-risk-note"]');
    await page.waitForSelector('[data-testid="agy-proxy-risk-note"]');
    assert.equal(await page.locator('[data-testid="agy-win-launcher-create"]').getAttribute('data-variant'), 'secondary', 'Shortcut button should not be primary while proxy is OFF');

    await page.click('[data-testid="agy-settings-cat-beta"]');
    await page.waitForSelector('[data-testid="agy-beta-predict-dep"]');
    await page.waitForSelector('[data-testid="agy-kit-models-empty"]');
    await page.waitForSelector('[data-testid="agy-ai-providers-empty"]');

    // 2. Search across sections, highlights, category pills, meta count, empty state
    await page.click('[data-testid="agy-settings-cat-general"]');
    await page.waitForSelector('[data-testid="agy-settings-search"]');
    await page.fill('[data-testid="agy-settings-search"]', 'proxy');
    await page.waitForSelector('[data-testid="agy-settings-search-meta"]');
    await page.waitForSelector('[data-testid="agy-setting-proxyEnabled"]');
    await page.waitForSelector('[data-testid="agy-settings-search-cat-accounts-proxy"]');
    assert.ok(await page.locator('[data-testid="agy-settings-categories"]').evaluate(el => el.hasAttribute('data-searching')), 'Global search must mark section tabs as searching');
    await shot(page, 'dark-search-proxy');

    await page.fill('[data-testid="agy-settings-search"]', 'line height');
    await page.waitForSelector('mark.pt-search-hit');
    assert.ok((await page.locator('mark.pt-search-hit').count()) >= 1, 'Search must highlight matches with <mark class="pt-search-hit">');
    await page.waitForSelector('[data-testid="agy-settings-search-cat-general-main"]');

    await page.fill('[data-testid="agy-settings-search"]', 'zzz-no-such-setting');
    await page.waitForSelector('[data-testid="agy-settings-search-empty"]');
    await shot(page, 'dark-search-empty');
    await page.click('[data-testid="agy-settings-search-empty-clear"]');

    // 3. Confirmation dialogs: Restore defaults & Import settings
    await page.click('[data-testid="agy-settings-cat-system"]');
    await page.waitForTimeout(80);
    await page.click('[data-testid="agy-reset-settings-btn"]');
    await page.waitForSelector('[data-testid="agy-reset-confirm-dialog"]');
    await page.waitForTimeout(260);
    await shot(page, 'dark-confirm-reset');
    await page.click('[data-testid="agy-reset-cancel-btn"]');
    assert.equal(await page.evaluate(() => window.__calls.reset), 0);
    await page.click('[data-testid="agy-reset-settings-btn"]');
    await page.click('[data-testid="agy-reset-confirm-btn"]');
    await page.waitForTimeout(40);
    assert.equal(await page.evaluate(() => window.__calls.reset), 1);

    // Invalid JSON fails inline without opening confirm
    await page.evaluate(() => window.__triggerMockImport('broken.json', '{not-json'));
    await page.waitForSelector('[data-testid="agy-settings-transfer-status"]');
    assert.equal(await page.locator('[data-testid="agy-import-confirm-dialog"]').count(), 0);
    // Valid JSON requires confirm & clears stale error banner
    await page.evaluate(() => window.__triggerMockImport('backup.json', JSON.stringify({ format: 'agy-kit-settings', schemaVersion: 1, settings: { compact: false, timing: true } })));
    await page.waitForSelector('[data-testid="agy-import-confirm-dialog"]');
    await page.waitForTimeout(260);
    assert.equal(await page.locator('[data-testid="agy-settings-transfer-status"]').count(), 0, 'Valid pending import should clear stale prior error banner');
    await shot(page, 'dark-confirm-import');
    await page.click('[data-testid="agy-import-cancel-btn"]');
    assert.equal(await page.evaluate(() => window.__calls.import.length), 0);
    await page.evaluate(() => window.__triggerMockImport('backup.json', JSON.stringify({ format: 'agy-kit-settings', schemaVersion: 1, settings: { compact: false, timing: true } })));
    await page.click('[data-testid="agy-import-confirm-btn"]');
    await page.waitForTimeout(40);
    assert.equal(await page.evaluate(() => window.__calls.import.length), 1);

    // 4. Custom Models & Custom providers: loading, error, add & edit modal
    await page.evaluate(() => window.__mountHarness({}, { modelsMode: 'loading', providersMode: 'loading' }));
    await page.click('[data-testid="agy-settings-cat-beta"]');
    await page.waitForSelector('[data-testid="agy-kit-models-loading"]');
    await page.waitForSelector('[data-testid="agy-ai-providers-loading"]');
    await shot(page, 'dark-beta-loading');

    await page.evaluate(() => window.__mountHarness({}, { modelsMode: 'error', providersMode: 'error' }));
    await page.click('[data-testid="agy-settings-cat-beta"]');
    await page.waitForSelector('[data-testid="agy-kit-models-error"]');
    await page.waitForSelector('[data-testid="agy-ai-providers-load-error"]');
    await shot(page, 'dark-beta-error');

    await page.evaluate(() => window.__mountHarness({}, {
      models: [{ id: 'm1', name: 'DeepSeek Flash', provider: 'open-code', modelId: 'deepseek-v4.1-flash', enabled: true, usage: { requests: 12, estimatedCostUsd: 0.42, budgetUsd: 5, alertLevel: 'none' } }],
      providers: [{ id: 'p1', name: 'My Relay', protocol: 'openai', baseUrl: 'https://relay.example.com/v1', apiKey: 'sk-test', models: ['gpt-4o-mini', 'gpt-4.1'] }],
    }));
    await page.click('[data-testid="agy-settings-cat-beta"]');
    await page.waitForSelector('[data-testid="agy-ai-provider-row-p1"]');
    await page.evaluate(() => {
      const pane = document.querySelector('.pt-settings-panel');
      pane.scrollTop = pane.scrollHeight;
      pane.dispatchEvent(new Event('scroll'));
    });
    await page.waitForTimeout(80);
    await shot(page, 'dark-beta-providers');
    await page.click('[data-testid="agy-ai-provider-add"]');
    await page.waitForSelector('[data-testid="agy-ai-provider-modal"]');
    await page.waitForTimeout(260);
    await shot(page, 'dark-beta-add-modal');
    await page.click('[data-testid="agy-provider-cancel"]');

    // 5. Light theme screenshots + axe-core WCAG AA checks (dark + light)
    await page.evaluate(() => { window.__mountHarness(); document.documentElement.classList.remove('dark'); });
    for (const cat of CATS) {
      await page.click(`[data-testid="agy-settings-cat-${cat}"]`);
      await page.waitForTimeout(60);
      await shot(page, `light-${cat}`);
    }
    await injectAxe(page);
    await page.click('[data-testid="agy-settings-cat-general"]');
    const lightViolations = await runAxeAudit(page, { contextName: 'settings-light-general', include: '.pt-page' });
    const criticalLight = lightViolations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
    assert.deepEqual(criticalLight.map((v) => `${v.id}: ${v.help}`), [], `Light WCAG violations: ${JSON.stringify(criticalLight)}`);

    await page.evaluate(() => document.documentElement.classList.add('dark'));
    await page.click('[data-testid="agy-settings-cat-accounts"]');
    await page.waitForTimeout(60);
    const darkViolations = await runAxeAudit(page, { contextName: 'settings-dark-accounts', include: '.pt-page' });
    const criticalDark = darkViolations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
    assert.deepEqual(criticalDark.map((v) => `${v.id}: ${v.help}`), [], `Dark WCAG violations: ${JSON.stringify(criticalDark)}`);

    // 6. Small window (520x640, 390x700) & short height (900x440) without clipping/horizontal overflow
    await page.setViewportSize({ width: 520, height: 640 });
    await page.click('[data-testid="agy-settings-cat-general"]');
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false, 'No horizontal overflow at 520px');
    await shot(page, 'small-520-general');

    await page.click('[data-testid="agy-settings-cat-beta"]');
    await page.waitForTimeout(80);
    await shot(page, 'small-520-beta');

    await page.setViewportSize({ width: 390, height: 700 });
    await page.click('[data-testid="agy-settings-cat-accounts"]');
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false, 'No horizontal overflow at 390px');
    await shot(page, 'small-390-accounts');

    await page.setViewportSize({ width: 900, height: 440 });
    await page.click('[data-testid="agy-settings-cat-system"]');
    await page.waitForTimeout(80);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false, 'No horizontal overflow at 900x440');

    // 7. Reduced motion & reduced transparency emulation
    await page.emulateMedia({ reducedMotion: 'reduce', reducedTransparency: 'reduce' });
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.click('[data-testid="agy-settings-cat-general"]');
    const rtCheck = await page.evaluate(() => {
      const nav = document.querySelector('[data-testid="agy-settings-nav"]');
      nav.setAttribute('data-scrolled', '');
      const styleText = Array.from(document.querySelectorAll('style')).map((s) => s.textContent || '').join('\n');
      return {
        rtMatches: matchMedia('(prefers-reduced-transparency: reduce)').matches,
        backdropFilter: getComputedStyle(nav).backdropFilter,
        hasRule: /@media\(prefers-reduced-transparency:reduce\)\{[^}]*\.pt-settings-nav\[data-scrolled\]\{[^}]*backdrop-filter:none/.test(styleText),
      };
    });
    assert.equal(rtCheck.hasRule, true, 'settings stylesheet must define reduced-transparency rule for scrolled settings nav');
    if (rtCheck.rtMatches) {
      assert.equal(rtCheck.backdropFilter, 'none', 'prefers-reduced-transparency must disable backdrop-filter on settings nav');
    }
    await page.emulateMedia({ contrast: 'more' });
    const hcBackdrop = await page.evaluate(() => {
      const nav = document.querySelector('[data-testid="agy-settings-nav"]');
      nav.setAttribute('data-scrolled', '');
      return getComputedStyle(nav).backdropFilter;
    });
    assert.equal(hcBackdrop, 'none', 'prefers-contrast: more must disable backdrop-filter on settings nav');
    await page.emulateMedia({ contrast: 'no-preference', reducedTransparency: 'no-preference', reducedMotion: 'no-preference' });

    // 8. Master switch OFF still shows About once
    await page.evaluate(() => window.__mountHarness({ enabled: false }));
    assert.equal(await page.locator('[data-testid="agy-about-version"]').count(), 1, 'About must remain visible when enabled is false');

    // 9. Keyboard navigation across section tabs (ArrowRight wraps/moves)
    await page.evaluate(() => window.__mountHarness({ enabled: true }));
    await page.focus('[data-testid="agy-settings-cat-general"]');
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(60);
    assert.equal(await page.locator('[data-testid="agy-settings-cat-beams"]').getAttribute('aria-selected'), 'true');

    assert.deepEqual(errors, [], `Expected zero page errors, got: ${errors.join('; ')}`);
  } finally {
    await browser.close();
    fixture.close();
  }
});
