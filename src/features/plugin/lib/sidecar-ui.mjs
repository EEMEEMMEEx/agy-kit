import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { toZhTw } from './zh-tw.mjs';
import {
  deleteCustomModel,
  getKitAccountsQuota,
  listCustomModelsWithUsage,
  testCustomModel,
  upsertCustomModel,
} from './kit-models-store.mjs';
import {
  controlKitService,
  readServiceLogTail,
  validateServiceAction,
  validateServiceName,
} from './kit-service-control.mjs';
import {
  readAddonSettingsState,
  saveAddonSettings,
} from './addon-settings-store.mjs';

function findPreloadJs(env) {
  const candidates = [
    env.AGY_KIT_APP_DATA_DIR && join(env.AGY_KIT_APP_DATA_DIR, 'lib', 'node_modules', 'sidecar_sdk', 'preload.js'),
    join(homedir(), '.gemini', 'antigravity', 'lib', 'node_modules', 'sidecar_sdk', 'preload.js')
  ].filter(Boolean);
  for (const path of candidates) {
    if (existsSync(path)) {
      try { return readFileSync(path, 'utf8'); } catch {}
    }
  }
  return '';
}

function readJsonBody(req, maxBytes = 4096) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > maxBytes) {
        reject(new Error('请求体过大'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) { resolve({}); return; }
      try { resolve(JSON.parse(raw)); }
      catch { reject(new Error('请求格式无效')); }
    });
    req.on('error', reject);
  });
}

import { getLocalePack, SUPPORTED_LANGUAGES } from './locales/index.mjs';
import { renderDesignTokensCss } from './shared-tokens.mjs';

const SIDECAR_SHARED_TOKENS_CSS = renderDesignTokensCss({
  prefix: 'kit-shared',
  defaultScheme: 'light',
  selectorLight: ':root',
  selectorDark: '@media (prefers-color-scheme: dark)',
  includeSelectPopup: true,
});

export function renderAuxPaneHtml({ version = '', language = 'zh-CN' } = {}) {
  const initialLang = SUPPORTED_LANGUAGES.includes(language) ? language : 'zh-CN';
  const zhTwCopy = {
    upgradeTitle: toZhTw('需要重启 Antigravity 以启用 Agy Kit 插件'),
    upgradeDesc: toZhTw('当前客户端未开启本地调试端口（首次安装、客户端升级或从无参数快捷方式启动时会出现）。后台已尝试自动修复常用快捷方式，点击下方按钮可带参数重启；若无法自动重启，请完全退出客户端后从快捷方式或终端手动启动。'),
    compatTitlePrefix: toZhTw('检测到 Antigravity '),
    compatTitleSuffix: toZhTw(' 与当前插件暂不兼容'),
    compatTitleFallback: toZhTw('检测到 Antigravity 升级导致当前插件暂不兼容'),
    compatDesc: toZhTw('客户端升级后部分原生界面组件发生变化，左侧栏 Agy Kit 入口暂时无法挂载。无需手动重装，可直接在此处检查并一键更新到适配版本。'),
    activeTitle: toZhTw('Agy Kit 运行正常'),
    activeDesc: toZhTw('原生输入框圆环、紧凑排版、原位消息编辑与左侧栏 Agy Kit 面板均已启用。'),
    disabledTitle: toZhTw('Agy Kit 当前已暂停'),
    disabledDesc: '重新啟用後即可恢復 Agy Kit 功能。',
    reenable: '重新啟用 Agy Kit',
    reenableFailed: '無法重新啟用 Agy Kit，請重試。',
    sshTitle: toZhTw('当前处于 SSH 远端模式'),
    sshDesc: toZhTw('远端主机上没有本地 Antigravity 桌面调试接口，远端服务无法直接接管本地客户端界面。请在本地桌面端安装 Agy Kit，开启本地客户端后即可自动增强远程 SSH 窗口并实时同步远端会话统计。'),
    relaunch: toZhTw('立即重启启用'),
    relaunchProxy: toZhTw('带代理重启启用'),
    proxyPendingDesc: toZhTw('已开启免 TUN 本地代理但当前窗口尚未生效，点击下方按钮可带完整代理参数重启 Antigravity。'),
    relaunching: toZhTw('正在重启 Antigravity…'),
    relaunchSent: toZhTw('已触发后台重启，正在关闭并重新打开 Antigravity，请稍候…'),
    relaunchTimeout: toZhTw('等待重启超时，请完全退出 Antigravity（含系统托盘）后从桌面/开始菜单快捷方式重新打开，或在终端运行下方命令。'),
    relaunchBlocked: toZhTw('自动重启未启动或被安全软件拦截，请完全退出 Antigravity（含系统托盘）后手动重新打开，或在终端运行下方命令。'),
    relaunchFailed: toZhTw('自动重启失败，请完全退出 Antigravity 后手动重新打开，或在终端运行下方命令。'),
    macAutoRelaunchTitle: toZhTw('冷启动自动重启启用（macOS）'),
    macAutoRelaunchDesc: toZhTw('直接打开原版 Antigravity 时若未检测到调试端口，自动带参数重启一次启用插件（内置防循环保护，无需第二个图标）；关闭后可随时手动点击上方按钮重启。'),
    copyCmd: toZhTw('复制启动命令'),
    copiedCmd: toZhTw('已复制命令'),
    copyDiag: toZhTw('复制诊断信息'),
    copiedDiag: toZhTw('已复制诊断信息'),
    checkUpdate: toZhTw('检查插件更新'),
    checkingUpdate: toZhTw('正在检查更新…'),
    installUpdatePrefix: toZhTw('立即更新到 v'),
    installUpdateFallback: toZhTw('立即更新'),
    updating: toZhTw('正在更新…'),
    openDownload: toZhTw('打开下载页'),
    upToDate: toZhTw('已是最新版本'),
    upToDateCompat: toZhTw('已是当前最新版本（如刚升级 Antigravity，请稍候作者发布适配版后再次检查）'),
    availablePrefix: toZhTw('发现适配新版 v'),
    availableSuffix: toZhTw('，点击下方按钮即可一键校验更新。'),
    checkFailed: toZhTw('检查更新失败，请检查网络连接或稍后重试。'),
    rateLimited: toZhTw('检查次数过多，请稍后重试。'),
    noRelease: toZhTw('暂未检测到可用正式版本。'),
    progress: {
      preparing: toZhTw('正在准备更新…'),
      downloading: toZhTw('正在下载安装包…'),
      verifying: toZhTw('正在校验 SHA-256…'),
      installing: toZhTw('正在安装并启动新版本…'),
      completed: toZhTw('更新完成，插件正在重新接入窗口…'),
      'rolled-back': toZhTw('更新启动失败，已自动回滚至旧版本。'),
      failed: toZhTw('更新失败，请稍后重试。')
    }
  };
  return `<!doctype html>
<html lang="${initialLang}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Agy Kit</title>
  <script src="/preload.js"></script>
  <style>
    ${SIDECAR_SHARED_TOKENS_CSS}
    :root {
      color-scheme: light dark;
    }
    /* Native dropdown popups follow the active OS appearance on Windows/Electron
       so controls and option lists stay legible in both light and dark modes. */
    select, select option, select optgroup {
      color-scheme: light;
      background-color: var(--kit-shared-select-bg);
      color: var(--kit-shared-select-text);
    }
    select optgroup { color: var(--kit-shared-text-muted); }
    select option:checked, select option:hover { background-color: var(--kit-shared-select-active-bg); color: var(--kit-shared-select-text); }
    @media (prefers-color-scheme: dark) {
      select, select option, select optgroup {
        color-scheme: dark;
        background-color: var(--kit-shared-select-bg);
        color: var(--kit-shared-select-text);
      }
      select optgroup { color: var(--kit-shared-text-muted); }
      select option:checked, select option:hover { background-color: var(--kit-shared-select-active-bg); color: var(--kit-shared-select-text); }
    }
    /* Accessibility tokens: the panel paints its own surfaces, so it owns its
       text colors too. Light host values by default, dark host values under
       prefers-color-scheme. Every text pair is >=4.5:1 and every control border
       and focus ring is >=3:1 against the surface it is painted on. */
    :root {
      --kit-page-bg: #f2f2f7;
      --kit-page-fg: #000000;
      --kit-page-muted: #4c4c54;
      --kit-page-muted: color-mix(in srgb, var(--foreground, #000000) 72%, var(--background, #f2f2f7));
      --kit-focus: var(--kit-shared-focus-ring);
      --kit-focus-panel: var(--kit-shared-focus-ring);
      --kit-btn-bg: rgba(120, 120, 128, 0.14);
      --kit-panel-bg: #f2f2f7;
      --kit-panel-border: rgba(60, 60, 67, 0.22);
      --kit-surface: var(--kit-shared-surface);
      --kit-surface-border: rgba(60, 60, 67, 0.18);
      --kit-text: var(--kit-shared-text-secondary);
      --kit-strong: var(--kit-shared-text);
      --kit-muted: var(--kit-shared-text-muted);
      --kit-accent: var(--kit-shared-accent-text);
      --kit-accent-border: var(--kit-shared-accent-text);
      --kit-gold: var(--kit-shared-gold);
      --kit-success: var(--kit-shared-success);
      --kit-danger: var(--kit-shared-danger);
      --kit-warn: var(--kit-shared-warning);
      --kit-input-bg: var(--kit-shared-input-bg);
      --kit-input-text: var(--kit-shared-text);
      --kit-input-border: rgba(60, 60, 67, 0.36);
      --kit-log-bg: var(--kit-shared-input-bg);
      --kit-log-text: var(--kit-shared-text);
      --kit-track: #d1d1d6;
      --kit-scheme: light;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --kit-panel-bg: #0e0e10;
        --kit-panel-border: rgba(84, 84, 88, 0.58);
        --kit-surface: #1c1c1e;
        --kit-surface-border: rgba(84, 84, 88, 0.55);
        --kit-text: #d1d1d6;
        --kit-strong: var(--kit-shared-text);
        --kit-muted: var(--kit-shared-text-muted);
        --kit-accent: var(--kit-shared-accent-text);
        --kit-accent-border: var(--kit-shared-accent-text);
        --kit-gold: var(--kit-shared-gold);
        --kit-success: var(--kit-shared-success);
        --kit-danger: var(--kit-shared-danger);
        --kit-warn: var(--kit-shared-warning);
        --kit-input-bg: #111115;
        --kit-input-text: var(--kit-shared-text);
        --kit-input-border: rgba(142, 142, 147, 0.65);
        --kit-log-bg: #111115;
        --kit-log-text: #d1d1d6;
        --kit-btn-bg: rgba(120, 120, 128, 0.28);
        --kit-scheme: dark;
      }
    }
    /* Closed selects and their native popups follow the panel palette, so the
       control and the option list always agree in both host schemes. */
    #agy-kit-panel select {
      color-scheme: var(--kit-scheme);
      background-color: var(--kit-input-bg);
      color: var(--kit-input-text);
    }
    #agy-kit-panel select option, #agy-kit-panel select optgroup {
      background-color: var(--kit-input-bg);
      color: var(--kit-input-text);
    }
    /* Panel-scoped secondary buttons must not inherit the host text color: the
       panel paints an opaque surface of its own in both host schemes. */
    #agy-kit-panel button.secondary, #agy-kit-panel a.btn.secondary {
      background: var(--kit-btn-bg);
      color: var(--kit-text);
    }
    .kit-sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      margin: -1px;
      padding: 0;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
      clip-path: inset(50%);
      white-space: nowrap;
      border: 0;
    }
    :where(button, a[href], input, select, textarea, summary, [tabindex]):focus-visible {
      outline: 2px solid var(--kit-focus);
      outline-offset: 2px;
    }
    #agy-kit-panel :where(button, a[href], input, select, textarea, summary, [tabindex]):focus-visible {
      outline-color: var(--kit-focus-panel);
    }
    .kit-disclosure {
      margin-top: 10px;
      border-radius: 8px;
      background: var(--kit-surface);
      border: 1px solid var(--kit-surface-border);
      overflow: hidden;
    }
    .kit-disclosure > summary {
      cursor: pointer;
      padding: 8px 10px;
      font-size: 11px;
      font-weight: 600;
      color: var(--kit-strong);
      list-style-position: inside;
    }
    .kit-disclosure[open] > summary {
      border-bottom: 1px solid var(--kit-surface-border);
    }
    .kit-disclosure > form {
      margin-top: 0;
      border: 0;
      border-radius: 0;
      background: transparent;
    }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; }
    }
    @media (prefers-reduced-transparency: reduce) {
      .card, #agy-kit-panel {
        background: var(--kit-panel-bg);
        -webkit-backdrop-filter: none;
        backdrop-filter: none;
      }
      .toggle-row, .cmd-box, .update-notes {
        background: var(--kit-surface);
      }
    }
    @media (prefers-contrast: more) {
      :root {
        --kit-page-muted: #1c1c1e;
        --kit-panel-border: rgba(0, 0, 0, 0.55);
        --kit-surface-border: rgba(0, 0, 0, 0.45);
        --kit-input-border: rgba(0, 0, 0, 0.72);
        --kit-muted: #1c1c1e;
      }
      .card, .toggle-row { border-color: var(--kit-panel-border); }
      :where(button, a[href], input, select, textarea, summary, [tabindex]):focus-visible { outline-width: 3px; }
    }
    @media (prefers-contrast: more) and (prefers-color-scheme: dark) {
      :root {
        --kit-page-muted: #f2f2f7;
        --kit-panel-border: rgba(255, 255, 255, 0.52);
        --kit-surface-border: rgba(255, 255, 255, 0.42);
        --kit-input-border: rgba(255, 255, 255, 0.72);
        --kit-muted: #e5e5ea;
      }
    }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    body {
      margin: 0;
      padding: 16px;
      background: var(--background, #fafafa);
      color: var(--foreground, var(--kit-page-fg));
      font: 13px/1.5 var(--kit-shared-font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
    }
    .card {
      border: 1px solid var(--border, rgba(127, 127, 127, 0.22));
      background: var(--card, rgba(127, 127, 127, 0.05));
      border-radius: 12px;
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-weight: 500;
      color: var(--kit-page-muted);
    }
    .dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--kit-shared-warning);
      flex-shrink: 0;
    }
    .dot[data-healthy="true"] {
      background: var(--kit-shared-success);
    }
    .dot[data-state="incompatible"] {
      background: var(--kit-shared-danger);
    }
    h1 {
      margin: 0;
      font-size: 14px;
      font-weight: 600;
      line-height: 1.45;
    }
    p {
      margin: 0;
      font-size: 12px;
      color: var(--kit-page-muted);
      line-height: 1.55;
    }
    button, a.btn {
      appearance: none;
      border: 0;
      border-radius: 8px;
      padding: 8px 14px;
      font: inherit;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      background: var(--primary, var(--kit-shared-accent-solid));
      color: var(--primary-foreground, #ffffff);
      transition: opacity 120ms ease;
      align-self: flex-start;
    }
    button:hover:not(:disabled), a.btn:hover { opacity: 0.9; }
    button:disabled { opacity: 0.6; cursor: default; }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
    }
    button.secondary, a.btn.secondary {
      background: var(--secondary, rgba(127, 127, 127, 0.14));
      color: var(--foreground, var(--kit-page-fg));
    }
    .cmd-box {
      font: 11px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      padding: 8px 10px;
      border-radius: 8px;
      background: var(--secondary, rgba(127, 127, 127, 0.1));
      color: var(--foreground, var(--kit-page-fg));
      word-break: break-all;
      user-select: all;
    }
    .meta {
      font-size: 11px;
      color: var(--kit-page-muted);
      font-variant-numeric: tabular-nums;
      line-height: 1.5;
    }
    .toggle-row {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
      padding: 10px 12px;
      border-radius: 10px;
      background: var(--secondary, rgba(127, 127, 127, 0.08));
      border: 1px solid var(--border, rgba(127, 127, 127, 0.16));
    }
    .toggle-row-text { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
    .toggle-row-title { font-size: 12px; font-weight: 600; color: var(--foreground, var(--kit-page-fg)); }
    .toggle-row-desc { font-size: 11px; line-height: 1.45; color: var(--kit-page-muted); }
    .toggle-row input[type=checkbox] { width: 16px; height: 16px; margin-top: 2px; flex: none; accent-color: var(--primary, var(--kit-shared-accent)); cursor: pointer; }
    .update-box {
      border-top: 1px solid var(--border, rgba(127, 127, 127, 0.18));
      padding-top: 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .update-notes {
      margin: 0;
      padding: 8px 10px;
      border-radius: 8px;
      background: var(--secondary, rgba(127, 127, 127, 0.08));
      color: var(--kit-page-muted);
      font: 11px/1.5 var(--kit-shared-font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      max-height: 140px;
      overflow: auto;
    }
  </style>
</head>
<body>
  <main class="card" id="root">
    <div class="badge"><span class="dot" id="dot"></span><span id="state-text">Agy Kit ${version}</span></div>
    <h1 id="title"></h1>
    <p id="desc"></p>
    <label class="toggle-row" id="mac-auto-relaunch-row" hidden>
      <span class="toggle-row-text">
        <span class="toggle-row-title" id="mac-auto-relaunch-title"></span>
        <span class="toggle-row-desc" id="mac-auto-relaunch-desc"></span>
      </span>
      <input type="checkbox" id="mac-auto-relaunch-toggle" />
    </label>
    <div class="cmd-box" id="compat-box" hidden></div>
    <div class="actions" id="primary-actions" hidden>
      <button type="button" id="reenable-btn" hidden></button>
      <button type="button" id="relaunch-btn" hidden></button>
      <button type="button" id="copy-cmd-btn" class="secondary" hidden></button>
      <button type="button" id="copy-diag-btn" class="secondary" hidden></button>
    </div>
    <div class="cmd-box" id="cmd-box" hidden></div>
    <div class="meta" id="feedback" hidden></div>
    <div class="update-box" id="update-box">
      <div class="actions">
        <button type="button" id="check-update-btn" class="secondary"></button>
        <button type="button" id="install-update-btn" hidden></button>
        <a id="download-link" class="btn secondary" target="_blank" rel="noopener noreferrer" hidden></a>
      </div>
      <div class="meta" id="update-feedback" hidden></div>
      <pre class="update-notes" id="update-notes" tabindex="0" hidden></pre>
    </div>
    <section id="agy-kit-panel" aria-labelledby="kit-panel-title" style="margin-top:16px;padding:14px;border-radius:12px;border:1px solid var(--kit-panel-border);background:var(--kit-panel-bg);color:var(--kit-text);">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;">
        <div style="display:flex;align-items:center;gap:7px;font-weight:600;font-size:13px;color:var(--kit-strong);">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--kit-accent)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/></svg>
          <span id="kit-panel-title">agy-kit Control Center</span>
        </div>
        <button type="button" id="kit-refresh-btn" class="secondary" style="padding:4px 9px;font-size:11px;">Refresh</button>
      </div>
      <div id="kit-tablist" role="tablist" aria-label="agy-kit views" style="display:flex;gap:6px;margin-bottom:10px;">
        <button type="button" id="kit-tab-status" role="tab" aria-selected="true" aria-controls="kit-view-status" class="secondary" style="flex:1;padding:5px 8px;font-size:11px;border-color:var(--kit-accent-border);color:var(--kit-accent);">Status</button>
        <button type="button" id="kit-tab-models" role="tab" aria-selected="false" aria-controls="kit-view-models" class="secondary" style="flex:1;padding:5px 8px;font-size:11px;">Models</button>
        <button type="button" id="kit-tab-accounts" role="tab" aria-selected="false" aria-controls="kit-view-accounts" class="secondary" style="flex:1;padding:5px 8px;font-size:11px;">Accounts</button>
      </div>
      <div id="kit-view-status" role="tabpanel" aria-labelledby="kit-tab-status">
        <div style="display:grid;gap:8px;font-size:12px;color:var(--kit-text);">
          <div style="display:grid;gap:6px;padding:8px 10px;border-radius:8px;background:var(--kit-surface);border:1px solid var(--kit-surface-border);">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <span>Model Gateway</span>
              <span id="kit-gateway-status" style="font-weight:600;color:var(--kit-muted);">Checking…</span>
            </div>
            <div style="display:flex;gap:5px;flex-wrap:wrap;">
              <button type="button" id="kit-gateway-start" data-kit-service="gateway" data-kit-action="start" class="secondary" style="display:inline-flex;align-items:center;gap:4px;padding:4px 8px;font-size:11px;">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><polygon points="6 3 20 12 6 21 6 3"/></svg>
                <span>Start</span>
              </button>
              <button type="button" id="kit-gateway-stop" data-kit-service="gateway" data-kit-action="stop" class="secondary" style="display:inline-flex;align-items:center;gap:4px;padding:4px 8px;font-size:11px;">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>
                <span>Stop</span>
              </button>
              <button type="button" id="kit-gateway-restart" data-kit-service="gateway" data-kit-action="restart" class="secondary" style="display:inline-flex;align-items:center;gap:4px;padding:4px 8px;font-size:11px;">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>
                <span>Restart</span>
              </button>
            </div>
          </div>
          <div style="display:grid;gap:6px;padding:8px 10px;border-radius:8px;background:var(--kit-surface);border:1px solid var(--kit-surface-border);">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <span>Local Proxy / Patcher</span>
              <span id="kit-proxy-status" style="font-weight:600;color:var(--kit-muted);">Checking…</span>
            </div>
            <div style="display:flex;gap:5px;flex-wrap:wrap;">
              <button type="button" id="kit-proxy-start" data-kit-service="proxy" data-kit-action="start" class="secondary" style="display:inline-flex;align-items:center;gap:4px;padding:4px 8px;font-size:11px;">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><polygon points="6 3 20 12 6 21 6 3"/></svg>
                <span>Start</span>
              </button>
              <button type="button" id="kit-proxy-stop" data-kit-service="proxy" data-kit-action="stop" class="secondary" style="display:inline-flex;align-items:center;gap:4px;padding:4px 8px;font-size:11px;">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>
                <span>Stop</span>
              </button>
              <button type="button" id="kit-proxy-restart" data-kit-service="proxy" data-kit-action="restart" class="secondary" style="display:inline-flex;align-items:center;gap:4px;padding:4px 8px;font-size:11px;">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>
                <span>Restart</span>
              </button>
            </div>
          </div>
        </div>
        <div id="kit-service-feedback" class="meta" style="margin-top:8px;font-size:11px;" hidden></div>
        <div id="kit-logs-panel" style="margin-top:10px;padding:8px 10px;border-radius:8px;background:var(--kit-surface);border:1px solid var(--kit-surface-border);">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:6px;flex-wrap:wrap;">
            <div style="display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:600;color:var(--kit-strong);">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--kit-accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>
              <span>Tail Logs</span>
            </div>
            <div style="display:flex;align-items:center;gap:4px;">
              <button type="button" id="kit-log-src-gateway" class="secondary" style="padding:3px 7px;font-size:11px;border-color:var(--kit-accent-border);color:var(--kit-accent);">Gateway</button>
              <button type="button" id="kit-log-src-proxy" class="secondary" style="padding:3px 7px;font-size:11px;">Proxy</button>
              <button type="button" id="kit-logs-refresh" class="secondary" aria-label="Refresh logs" style="display:inline-flex;align-items:center;padding:4px 6px;font-size:11px;">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>
              </button>
            </div>
          </div>
          <pre id="kit-logs-output" tabindex="0" aria-label="Tail logs output" style="margin:0;padding:7px 8px;max-height:130px;overflow:auto;border-radius:6px;background:var(--kit-log-bg);border:1px solid var(--kit-surface-border);font-family:var(--kit-shared-font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:11px;line-height:1.45;color:var(--kit-log-text);white-space:pre-wrap;word-break:break-word;">Loading logs…</pre>
        </div>
        <div class="actions" style="margin-top:10px;">
          <a id="kit-gateway-link" class="btn secondary" href="http://127.0.0.1:51000" target="_blank" rel="noopener noreferrer" style="border-color:var(--kit-accent-border);color:var(--kit-accent);">Open Gateway Dashboard</a>
        </div>
      </div>
      <div id="kit-view-models" role="tabpanel" aria-labelledby="kit-tab-models" hidden>
        <div id="kit-models-list" style="display:grid;gap:6px;margin-bottom:10px;font-size:12px;color:var(--kit-text);"></div>
        <form id="kit-model-form" aria-labelledby="kit-model-form-title" style="display:grid;gap:7px;padding:10px;border-radius:8px;background:var(--kit-surface);border:1px solid var(--kit-surface-border);">
          <input type="hidden" id="kit-model-id" value="">
          <div style="font-size:11px;font-weight:600;color:var(--kit-strong);" id="kit-model-form-title">Add Custom Model</div>
          <label class="kit-sr-only" for="kit-model-name">Display Name</label>
          <input type="text" id="kit-model-name" placeholder="Display Name (e.g. GPT-4o Custom)" required style="padding:6px 8px;border-radius:6px;border:1px solid var(--kit-input-border);background:var(--kit-input-bg);color:var(--kit-input-text);font-size:12px;">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
            <label class="kit-sr-only" for="kit-model-provider">Provider</label>
            <select id="kit-model-provider" style="padding:6px 8px;border-radius:6px;border:1px solid var(--kit-input-border);font-size:12px;">
              <option value="openai">OpenAI</option>
              <option value="anthropic">Anthropic</option>
              <option value="google">Google Gemini</option>
              <option value="openrouter">OpenRouter</option>
              <option value="deepseek">DeepSeek</option>
              <option value="ollama">Ollama (Local)</option>
              <option value="custom">Custom</option>
            </select>
            <label class="kit-sr-only" for="kit-model-format">API Format</label>
            <select id="kit-model-format" style="padding:6px 8px;border-radius:6px;border:1px solid var(--kit-input-border);font-size:12px;">
              <option value="openai">OpenAI Format</option>
              <option value="anthropic">Anthropic Format</option>
              <option value="google">Google Format</option>
            </select>
          </div>
          <label class="kit-sr-only" for="kit-model-modelid">Model ID</label>
          <input type="text" id="kit-model-modelid" placeholder="Model ID (e.g. gpt-4o)" required style="padding:6px 8px;border-radius:6px;border:1px solid var(--kit-input-border);background:var(--kit-input-bg);color:var(--kit-input-text);font-size:12px;">
          <label class="kit-sr-only" for="kit-model-url">API URL</label>
          <input type="url" id="kit-model-url" placeholder="API URL (https://api.openai.com/v1/chat/completions)" required style="padding:6px 8px;border-radius:6px;border:1px solid var(--kit-input-border);background:var(--kit-input-bg);color:var(--kit-input-text);font-size:12px;">
          <label class="kit-sr-only" for="kit-model-key">API Key</label>
          <input type="password" id="kit-model-key" placeholder="API Key (optional when editing)" autocomplete="off" style="padding:6px 8px;border-radius:6px;border:1px solid var(--kit-input-border);background:var(--kit-input-bg);color:var(--kit-input-text);font-size:12px;">
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="submit" id="kit-model-save-btn" style="padding:6px 10px;font-size:11px;">Save Model</button>
            <button type="button" id="kit-model-test-btn" class="secondary" style="padding:6px 10px;font-size:11px;">Test</button>
            <button type="button" id="kit-model-cancel-btn" class="secondary" style="padding:6px 10px;font-size:11px;" hidden>Cancel</button>
          </div>
          <div id="kit-model-feedback" class="meta" style="font-size:11px;" hidden></div>
        </form>
        <details id="kit-routing-disclosure" class="kit-disclosure">
          <summary id="kit-routing-summary">Advanced Routing</summary>
        <form id="kit-routing-form" aria-labelledby="kit-routing-form-title" style="display:grid;gap:7px;padding:10px;">
          <div style="font-size:11px;font-weight:600;color:var(--kit-strong);" id="kit-routing-form-title">Routing (addon_settings.json)</div>
          <div id="kit-routing-form-desc" style="font-size:11px;color:var(--kit-muted);">Subagent type/tier maps, @aliases, hidden native models, and 429 overflow target. Saved atomically with .bak backup.</div>
          <div style="display:grid;gap:4px;">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <span id="kit-routing-types-label" style="font-size:11px;color:var(--kit-text);">Subagent Type Map</span>
              <button type="button" id="kit-routing-add-type" class="secondary" style="padding:3px 8px;font-size:11px;">Add</button>
            </div>
            <div id="kit-routing-types" style="display:grid;gap:4px;"></div>
          </div>
          <div style="display:grid;gap:4px;">
            <span id="kit-routing-tiers-label" style="font-size:11px;color:var(--kit-text);">Subagent Tier Map</span>
            <div id="kit-routing-tiers" style="display:grid;gap:4px;">
              <div style="display:grid;grid-template-columns:76px 1fr;gap:4px;align-items:center;">
                <label for="kit-tier-inherit" style="font-size:11px;color:var(--kit-muted);">inherit</label>
                <input type="text" id="kit-tier-inherit" data-tier="inherit" list="kit-routing-model-options" placeholder="Optional model or @alias" style="padding:4px 6px;border-radius:6px;border:1px solid var(--kit-input-border);background:var(--kit-input-bg);color:var(--kit-input-text);font-size:11px;">
              </div>
              <div style="display:grid;grid-template-columns:76px 1fr;gap:4px;align-items:center;">
                <label for="kit-tier-flash_lite" style="font-size:11px;color:var(--kit-muted);">flash_lite</label>
                <input type="text" id="kit-tier-flash_lite" data-tier="flash_lite" list="kit-routing-model-options" placeholder="Optional model or @alias" style="padding:4px 6px;border-radius:6px;border:1px solid var(--kit-input-border);background:var(--kit-input-bg);color:var(--kit-input-text);font-size:11px;">
              </div>
              <div style="display:grid;grid-template-columns:76px 1fr;gap:4px;align-items:center;">
                <label for="kit-tier-flash" style="font-size:11px;color:var(--kit-muted);">flash</label>
                <input type="text" id="kit-tier-flash" data-tier="flash" list="kit-routing-model-options" placeholder="Optional model or @alias" style="padding:4px 6px;border-radius:6px;border:1px solid var(--kit-input-border);background:var(--kit-input-bg);color:var(--kit-input-text);font-size:11px;">
              </div>
              <div style="display:grid;grid-template-columns:76px 1fr;gap:4px;align-items:center;">
                <label for="kit-tier-pro" style="font-size:11px;color:var(--kit-muted);">pro</label>
                <input type="text" id="kit-tier-pro" data-tier="pro" list="kit-routing-model-options" placeholder="Optional model or @alias" style="padding:4px 6px;border-radius:6px;border:1px solid var(--kit-input-border);background:var(--kit-input-bg);color:var(--kit-input-text);font-size:11px;">
              </div>
            </div>
          </div>
          <div style="display:grid;gap:4px;">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <span id="kit-routing-aliases-label" style="font-size:11px;color:var(--kit-text);">Model Aliases (@name)</span>
              <button type="button" id="kit-routing-add-alias" class="secondary" style="padding:3px 8px;font-size:11px;">Add</button>
            </div>
            <div id="kit-routing-aliases" style="display:grid;gap:4px;"></div>
          </div>
          <div style="display:grid;gap:3px;">
            <label for="kit-routing-hidden" id="kit-routing-hidden-label" style="font-size:11px;color:var(--kit-text);">Hidden Native Models</label>
            <textarea id="kit-routing-hidden" rows="2" placeholder="Comma or newline separated model IDs" style="padding:5px 8px;border-radius:6px;border:1px solid var(--kit-input-border);background:var(--kit-input-bg);color:var(--kit-input-text);font-size:11px;resize:vertical;"></textarea>
          </div>
          <div style="display:grid;gap:3px;">
            <label for="kit-routing-overflow" id="kit-routing-overflow-label" style="font-size:11px;color:var(--kit-text);">Native Overflow Model (HTTP 429)</label>
            <input type="text" id="kit-routing-overflow" list="kit-routing-model-options" placeholder="Saved model name or @alias" style="padding:5px 8px;border-radius:6px;border:1px solid var(--kit-input-border);background:var(--kit-input-bg);color:var(--kit-input-text);font-size:11px;">
            <datalist id="kit-routing-model-options"></datalist>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="submit" id="kit-routing-save-btn" style="padding:5px 10px;font-size:11px;">Save Routing</button>
            <button type="button" id="kit-routing-reload-btn" class="secondary" style="padding:5px 10px;font-size:11px;">Reload</button>
          </div>
          <div id="kit-routing-feedback" class="meta" style="font-size:11px;" role="status" hidden></div>
        </form>
        </details>
      </div>
      <div id="kit-view-accounts" role="tabpanel" aria-labelledby="kit-tab-accounts" hidden>
        <div id="kit-accounts-list" style="display:grid;gap:8px;font-size:12px;color:var(--kit-text);"></div>
      </div>
    </section>
  </main>
  <script>
    (() => {
      const params = new URLSearchParams(location.search);
      const token = params.get('token') || '';
      const dot = document.getElementById('dot');
      const stateText = document.getElementById('state-text');
      const title = document.getElementById('title');
      const desc = document.getElementById('desc');
      const macAutoRow = document.getElementById('mac-auto-relaunch-row');
      const macAutoTitle = document.getElementById('mac-auto-relaunch-title');
      const macAutoDesc = document.getElementById('mac-auto-relaunch-desc');
      const macAutoToggle = document.getElementById('mac-auto-relaunch-toggle');
      const compatBox = document.getElementById('compat-box');
      const primaryActions = document.getElementById('primary-actions');
      const btn = document.getElementById('relaunch-btn');
      const reenableBtn = document.getElementById('reenable-btn');
      const copyBtn = document.getElementById('copy-cmd-btn');
      const copyDiagBtn = document.getElementById('copy-diag-btn');
      const cmdBox = document.getElementById('cmd-box');
      const feedback = document.getElementById('feedback');
      const updateBox = document.getElementById('update-box');
      const checkBtn = document.getElementById('check-update-btn');
      const installBtn = document.getElementById('install-update-btn');
      const downloadLink = document.getElementById('download-link');
      const updateFeedback = document.getElementById('update-feedback');
      const updateNotes = document.getElementById('update-notes');

      let currentLang = ${JSON.stringify(initialLang)};
      let currentVersion = ${JSON.stringify(version)};
      let manualCommand = '';
      let lastCompatError = '';
      let lastClientVersion = '';
      let autoCheckedCompat = false;
      let busy = false;
      let checkingUpdate = false;
      let updatePhase = 'idle';
      let nextUpdateRequest = 0;
      let lastAppliedUpdateRequest = 0;
      let statusPollInFlight = 0;
      let lastAppliedStatusRequest = 0;
      let availableUpdate = null;
      let lastUpdateActionAt = 0;
      let relaunchTimer = null;
      let keepRelaunchNotice = false;
      let relaunchNoticeForProxy = false;
      let lastProxyMismatch = false;
      let updatePollTimer = null;

      const copy = {
        'zh-CN': {
          upgradeTitle: '需要重启 Antigravity 以启用 Agy Kit 插件',
          upgradeDesc: '当前客户端未开启本地调试端口（首次安装、客户端升级或从无参数快捷方式启动时会出现）。后台已尝试自动修复常用快捷方式，点击下方按钮可带参数重启；若无法自动重启，请完全退出客户端后从快捷方式或终端手动启动。',
          compatTitle: ver => ver ? ('检测到 Antigravity ' + ver + ' 与当前插件暂不兼容') : '检测到 Antigravity 升级导致当前插件暂不兼容',
          compatDesc: '客户端升级后部分原生界面组件发生变化，左侧栏 Agy Kit 入口暂时无法挂载。无需手动重装，可直接在此处检查并一键更新到适配版本。',
          activeTitle: 'Agy Kit 运行正常',
          activeDesc: '原生输入框圆环、紧凑排版、原位消息编辑与左侧栏 Agy Kit 面板均已启用。',
          disabledTitle: 'Agy Kit 当前已暂停',
          disabledDesc: '重新启用后即可恢复 Agy Kit 功能。',
          reenable: '重新启用 Agy Kit',
          reenableFailed: '无法重新启用 Agy Kit，请重试。',
          sshTitle: '当前处于 SSH 远端模式',
          sshDesc: '远端主机上没有本地 Antigravity 桌面调试接口，远端服务无法直接接管本地客户端界面。请在本地桌面端安装 Agy Kit，开启本地客户端后即可自动增强远程 SSH 窗口并实时同步远端会话统计。',
          relaunch: '立即重启启用',
          relaunchProxy: '带代理重启启用',
          proxyPendingDesc: '已开启免 TUN 本地代理但当前窗口尚未生效，点击下方按钮可带完整代理参数重启 Antigravity。',
          relaunching: '正在重启 Antigravity…',
          relaunchSent: '已触发后台重启，正在关闭并重新打开 Antigravity，请稍候…',
          relaunchTimeout: '等待重启超时，请完全退出 Antigravity（含系统托盘）后从桌面/开始菜单快捷方式重新打开，或在终端运行下方命令。',
          relaunchBlocked: '自动重启未启动或被安全软件拦截，请完全退出 Antigravity（含系统托盘）后手动重新打开，或在终端运行下方命令。',
          relaunchFailed: '自动重启失败，请完全退出 Antigravity 后手动重新打开，或在终端运行下方命令。',
          macAutoRelaunchTitle: '冷启动自动重启启用（macOS）',
          macAutoRelaunchDesc: '直接打开原版 Antigravity 时若未检测到调试端口，自动带参数重启一次启用插件（内置防循环保护，无需第二个图标）；关闭后可随时手动点击上方按钮重启。',
          copyCmd: '复制启动命令',
          copiedCmd: '已复制命令',
          copyDiag: '复制诊断信息',
          copiedDiag: '已复制诊断信息',
          checkUpdate: '检查插件更新',
          checkingUpdate: '正在检查更新…',
          installUpdate: ver => ver ? ('立即更新到 v' + ver) : '立即更新',
          updating: '正在更新…',
          openDownload: '打开下载页',
          upToDate: '已是最新版本',
          upToDateCompat: '已是当前最新版本（如刚升级 Antigravity，请稍候作者发布适配版后再次检查）',
          available: ver => '发现适配新版 v' + ver + '，点击下方按钮即可一键校验更新。',
          checkFailed: '检查更新失败，请检查网络连接或稍后重试。',
          rateLimited: '检查次数过多，请稍后重试。',
          noRelease: '暂未检测到可用正式版本。',
          progress: {
            preparing: '正在准备更新…',
            downloading: '正在下载安装包…',
            verifying: '正在校验 SHA-256…',
            installing: '正在安装并启动新版本…',
            completed: '更新完成，插件正在重新接入窗口…',
            'rolled-back': '更新启动失败，已自动回滚至旧版本。',
            failed: '更新失败，请稍后重试。'
          }
        },
        'zh-TW': (() => {
          const d = ${JSON.stringify(zhTwCopy)};
          return {
            ...d,
            compatTitle: ver => ver ? (d.compatTitlePrefix + ver + d.compatTitleSuffix) : d.compatTitleFallback,
            installUpdate: ver => ver ? (d.installUpdatePrefix + ver) : d.installUpdateFallback,
            available: ver => d.availablePrefix + ver + d.availableSuffix
          };
        })(),
        en: {
          upgradeTitle: 'Restart Antigravity to enable Agy Kit',
          upgradeDesc: 'Antigravity was launched without its local debugging port (common after a fresh install, client update, or launching from an unpatched shortcut). Click below to relaunch with debugging enabled, or quit Antigravity completely and reopen it from your shortcut or terminal.',
          compatTitle: ver => ver ? ('Antigravity ' + ver + ' is not compatible with this plugin version') : 'Antigravity update broke plugin compatibility',
          compatDesc: 'Native UI bindings changed after the client update, so the sidebar Agy Kit page is temporarily unavailable. Check and install a compatible update directly from here without reinstalling manually.',
          activeTitle: 'Agy Kit is active',
          activeDesc: 'Context ring, compact layout, in-place message editing, and the sidebar Agy Kit dashboard are running.',
          disabledTitle: 'Agy Kit is paused',
          disabledDesc: 'Re-enable Agy Kit to restore its features.',
          reenable: 'Re-enable Agy Kit',
          reenableFailed: 'Could not re-enable Agy Kit. Try again.',
          sshTitle: 'Running in SSH Remote mode',
          sshDesc: 'No local Antigravity desktop debugging interface is available on the remote SSH host. Install Agy Kit on your local desktop to automatically enhance SSH windows and sync remote session telemetry over OpenSSH.',
          relaunch: 'Restart to Enable',
          relaunchProxy: 'Restart with Proxy',
          proxyPendingDesc: 'Local non-TUN proxy is enabled but not active in this window yet. Click below to relaunch Antigravity with proxy applied.',
          relaunching: 'Restarting Antigravity…',
          relaunchSent: 'Relaunch triggered. Closing and reopening Antigravity, please wait…',
          relaunchTimeout: 'Relaunch timed out. Please quit Antigravity completely (including system tray) and reopen from your shortcut, or run the command below.',
          relaunchBlocked: 'Automatic restart did not start or was blocked by security software. Please quit Antigravity completely (including system tray) and reopen it manually, or run the command below.',
          relaunchFailed: 'Automatic restart failed. Please quit Antigravity completely and reopen it manually, or run the command below.',
          macAutoRelaunchTitle: 'Auto-relaunch on cold start (macOS)',
          macAutoRelaunchDesc: 'Automatically relaunches the original Antigravity app once with the debug flag on cold start (with loop protection and no duplicate app icon). Turn off to relaunch manually above.',
          copyCmd: 'Copy launch command',
          copiedCmd: 'Copied',
          copyDiag: 'Copy diagnostic',
          copiedDiag: 'Diagnostic copied',
          checkUpdate: 'Check for plugin updates',
          checkingUpdate: 'Checking for updates…',
          installUpdate: ver => ver ? ('Install v' + ver) : 'Install update',
          updating: 'Updating…',
          openDownload: 'Open download page',
          upToDate: 'Up to date',
          upToDateCompat: 'Already on the latest release (if Antigravity just updated, check again once a compatibility release is published).',
          available: ver => 'Version v' + ver + ' is available. Click below to verify and install.',
          checkFailed: 'Update check failed. Check your network and try again.',
          rateLimited: 'Too many checks. Try again later.',
          noRelease: 'No published release found.',
          progress: {
            preparing: 'Preparing update…',
            downloading: 'Downloading package…',
            verifying: 'Verifying SHA-256…',
            installing: 'Installing and restarting runtime…',
            completed: 'Update completed. Reattaching to Antigravity…',
            'rolled-back': 'Update failed to start. Previous version restored.',
            failed: 'Update failed. Try again later.'
          }
        }
      };

      const activeCopy = ${JSON.stringify(getLocalePack(initialLang)?.sidecar || null).replaceAll('<','\\u003c')};
      if (activeCopy) {
        copy[currentLang] = {...activeCopy};
        for (const key of ['compatTitle','installUpdate','available']) {
          copy[currentLang][key] = version => version ? activeCopy[key].replace('{version}', () => version) : activeCopy[key+'Empty'];
        }
      }

      function authUrl(path) {
        return path + (token ? '?token=' + encodeURIComponent(token) : '');
      }
      function authHeaders(json) {
        const headers = {};
        if (json) headers['Content-Type'] = 'application/json';
        if (token) headers['x-sidecar-token'] = token;
        return headers;
      }
      function isSafeHttps(url) {
        return typeof url === 'string' && /^https:\\/\\//i.test(url);
      }

      function syncPrimaryActions() {
        primaryActions.hidden = reenableBtn.hidden && btn.hidden && copyBtn.hidden && copyDiagBtn.hidden;
      }

      function showManualCommand() {
        if (!manualCommand) return;
        cmdBox.hidden = false;
        cmdBox.textContent = manualCommand;
        copyBtn.hidden = false;
        copyBtn.textContent = copy[currentLang].copyCmd;
        syncPrimaryActions();
      }

      function updateInProgress(phase) {
        return ['submitting', 'preparing', 'downloading', 'verifying', 'installing'].includes(phase);
      }

      function renderUpdateControls() {
        const t = copy[currentLang];
        const installingUpdate = updateInProgress(updatePhase);
        checkBtn.disabled = checkingUpdate || installingUpdate;
        checkBtn.textContent = checkingUpdate ? t.checkingUpdate : t.checkUpdate;
        if (availableUpdate && availableUpdate.status === 'available' && availableUpdate.canInstall) {
          installBtn.hidden = false;
          installBtn.disabled = installingUpdate || checkingUpdate;
          installBtn.textContent = installingUpdate ? t.updating : t.installUpdate(availableUpdate.version);
        } else {
          installBtn.hidden = true;
        }
        if (availableUpdate && availableUpdate.status === 'available' && isSafeHttps(availableUpdate.releaseUrl)) {
          downloadLink.hidden = false;
          downloadLink.href = availableUpdate.releaseUrl;
          downloadLink.textContent = t.openDownload;
        } else {
          downloadLink.hidden = true;
        }
        if (availableUpdate && availableUpdate.status === 'available' && availableUpdate.notes) {
          updateNotes.hidden = false;
          updateNotes.textContent = availableUpdate.notes;
        } else {
          updateNotes.hidden = true;
        }
      }

      function isVersionAtLeast(cur, target) {
        if (!cur || !target) return false;
        const parse = v => String(v).trim().match(/^v?(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)(?:-([0-9A-Za-z.-]+))?(?:\\+[0-9A-Za-z.-]+)?$/i);
        const a = parse(cur), b = parse(target);
        if (!a || !b) return cur === target;
        for (let i = 1; i <= 3; i++) {
          const left = Number(a[i]), right = Number(b[i]);
          if (left !== right) return left > right;
        }
        if (!a[4] && !b[4]) return true;
        if (!a[4]) return true;
        if (!b[4]) return false;
        const left = a[4].split('.'), right = b[4].split('.');
        for (let i = 0; i < Math.max(left.length, right.length); i++) {
          if (left[i] === undefined) return false;
          if (right[i] === undefined) return true;
          if (left[i] === right[i]) continue;
          const ln = /^\\d+$/.test(left[i]), rn = /^\\d+$/.test(right[i]);
          if (ln && rn) return Number(left[i]) > Number(right[i]);
          if (ln !== rn) return !ln;
          return left[i] > right[i];
        }
        return true;
      }

      function applyUpdateProgress(st, requestId, { fromUpdatePoll = false } = {}) {
        if (!st?.status) return;
        // Both polling endpoints can overlap each other and the install POST.
        if (requestId != null && (updatePhase === 'submitting' || requestId < lastAppliedUpdateRequest)) return;
        const active = updateInProgress(st.status);
        const t = copy[currentLang];
        const baseMsg = t.progress[st.status];
        if (st.status === 'idle') {
          lastAppliedUpdateRequest = requestId ?? ++nextUpdateRequest;
          // The restarted runtime may consume completed before either poll sees it.
          if (!updateInProgress(updatePhase) && updatePhase !== 'completed') return;
          updatePhase = 'idle';
          if (updatePollTimer) {
            clearInterval(updatePollTimer);
            updatePollTimer = null;
          }
          if (availableUpdate && (!currentVersion || !availableUpdate.version || isVersionAtLeast(currentVersion, availableUpdate.version))) {
            availableUpdate = null;
          }
          updateFeedback.textContent = '';
          updateFeedback.hidden = true;
          renderUpdateControls();
          if (fromUpdatePoll && !statusPollInFlight) void poll();
          return;
        }
        if (!baseMsg) return;
        if (requestId != null && !active && lastUpdateActionAt &&
            (st.at ? st.at < lastUpdateActionAt : !updateInProgress(updatePhase))) return;
        lastAppliedUpdateRequest = requestId ?? ++nextUpdateRequest;
        updateFeedback.hidden = false;
        updateFeedback.textContent = (st.error && (st.status === 'failed' || st.status === 'rolled-back'))
          ? (baseMsg + ' (' + st.error + ')')
          : baseMsg;
        updatePhase = st.status;
        if (updatePhase === 'completed') availableUpdate = null;
        if (!active && updatePollTimer) {
          clearInterval(updatePollTimer);
          updatePollTimer = null;
        }
        renderUpdateControls();
      }

      function applyCheckResult(data) {
        const t = copy[currentLang];
        availableUpdate = data;
        updateFeedback.hidden = false;
        if (data.status === 'available') updateFeedback.textContent = t.available(data.version || '');
        else if (data.status === 'current') updateFeedback.textContent = lastCompatError ? t.upToDateCompat : t.upToDate;
        else if (data.status === 'rate-limited') updateFeedback.textContent = t.rateLimited;
        else if (data.status === 'no-release') updateFeedback.textContent = t.noRelease;
        else updateFeedback.textContent = t.checkFailed;
      }

      async function checkUpdates() {
        if (checkingUpdate || updateInProgress(updatePhase)) return;
        checkingUpdate = true;
        updatePhase = 'idle';
        lastAppliedUpdateRequest = ++nextUpdateRequest;
        lastUpdateActionAt = Date.now();
        renderUpdateControls();
        const t = copy[currentLang];
        try {
          const res = await fetch(authUrl('/api/update/check'), { method: 'POST', headers: authHeaders(true), body: '{}' });
          const data = await res.json().catch(() => ({}));
          if (updatePhase !== 'idle') return;
          if (data?.code === 'RATE_LIMITED' || data?.status === 'rate-limited' || res.status === 429) {
            applyCheckResult({ ...data, status: 'rate-limited' });
            return;
          }
          if (!res.ok) throw new Error(data.error || 'failed');
          applyCheckResult(data);
        } catch {
          if (updatePhase !== 'idle') return;
          availableUpdate = null;
          updateFeedback.hidden = false;
          updateFeedback.textContent = t.checkFailed;
        } finally {
          checkingUpdate = false;
          renderUpdateControls();
        }
      }

      async function installUpdate() {
        if (updateInProgress(updatePhase) || checkingUpdate || !availableUpdate?.canInstall) return;
        lastUpdateActionAt = Date.now();
        updatePhase = 'submitting';
        const t = copy[currentLang];
        updateFeedback.hidden = false;
        updateFeedback.textContent = t.progress.preparing;
        renderUpdateControls();
        try {
          const res = await fetch(authUrl('/api/update/install'), {
            method: 'POST',
            headers: authHeaders(true),
            body: JSON.stringify({ version: availableUpdate.version })
          });
          const data = await res.json().catch(() => ({}));
          if (data?.code === 'VERSION_CHANGED' || /版本信息已变化/.test(String(data?.error || ''))) {
            updatePhase = 'idle';
            lastAppliedUpdateRequest = ++nextUpdateRequest;
            if (data.latest && typeof data.latest === 'object') {
              applyCheckResult(data.latest);
              renderUpdateControls();
            } else {
              renderUpdateControls();
              await checkUpdates();
            }
            return;
          }
          if (data?.code === 'RATE_LIMITED' || data?.status === 'rate-limited' || res.status === 429) {
            updatePhase = 'failed';
            lastAppliedUpdateRequest = ++nextUpdateRequest;
            updateFeedback.hidden = false;
            updateFeedback.textContent = t.rateLimited;
            renderUpdateControls();
            return;
          }
          if (!res.ok) throw new Error(data.error || 'failed');
          if (data.status !== 'idle' && !Object.hasOwn(t.progress, data.status)) throw new Error('failed');
          applyUpdateProgress(data);
          if (!updateInProgress(updatePhase)) return;
          clearInterval(updatePollTimer);
          updatePollTimer = setInterval(async () => {
            const requestId = ++nextUpdateRequest;
            try {
              const sr = await fetch(authUrl('/api/update/status'), { headers: authHeaders(false) });
              if (sr.ok) applyUpdateProgress(await sr.json(), requestId, { fromUpdatePoll: true });
            } catch {}
          }, 900);
        } catch (err) {
          if (/版本信息已变化/.test(String(err?.message || ''))) {
            updatePhase = 'idle';
            lastAppliedUpdateRequest = ++nextUpdateRequest;
            renderUpdateControls();
            await checkUpdates();
            return;
          }
          updatePhase = 'failed';
          lastAppliedUpdateRequest = ++nextUpdateRequest;
          updateFeedback.hidden = false;
          if (err?.code === 'RATE_LIMITED' || /检查次数过多/.test(String(err?.message || ''))) {
            updateFeedback.textContent = t.rateLimited;
          } else {
            updateFeedback.textContent = err && err.message && err.message !== 'failed' ? err.message : t.progress.failed;
          }
          renderUpdateControls();
        }
      }

      function applyStatus(data, requestId) {
        if (data.language && !copy[data.language]) { location.reload(); return; }
        currentLang = data.language || currentLang;
        document.documentElement.lang = currentLang;
        applyRoutingI18n();
        if (typeof data.version === 'string' && data.version && data.version !== currentVersion) {
          currentVersion = data.version;
          if (stateText) stateText.textContent = 'Agy Kit ' + currentVersion;
          if (availableUpdate && availableUpdate.version && isVersionAtLeast(currentVersion, availableUpdate.version)) {
            availableUpdate = null;
          }
        }
        if (typeof data.manualCommand === 'string') manualCommand = data.manualCommand;
        lastCompatError = typeof data.compatibilityError === 'string' ? data.compatibilityError : '';
        lastClientVersion = typeof data.clientVersion === 'string' ? data.clientVersion : '';
        const t = copy[currentLang];
        const healthy = Boolean(data.healthy);
        const enabled = data.enabled !== false;
        reenableBtn.hidden = enabled;
        reenableBtn.textContent = t.reenable;
        const isCompatFail = enabled && !healthy && Boolean(lastCompatError);
        dot.dataset.healthy = String(healthy);
        dot.dataset.state = isCompatFail ? 'incompatible' : (healthy ? 'healthy' : 'warning');

        const showMacAuto = data.platform === 'darwin' && enabled && data.mode !== 'ssh-remote';
        macAutoRow.hidden = !showMacAuto;
        if (showMacAuto) {
          macAutoTitle.textContent = t.macAutoRelaunchTitle;
          macAutoDesc.textContent = t.macAutoRelaunchDesc;
          macAutoToggle.checked = data.macAutoRelaunch !== false;
        }

        if (!enabled) {
          lastProxyMismatch = false;
          title.textContent = t.disabledTitle;
          desc.textContent = t.disabledDesc;
          compatBox.hidden = true;
          copyDiagBtn.hidden = true;
          btn.hidden = true;
          copyBtn.hidden = true;
          cmdBox.hidden = true;
          updateBox.hidden = false;
        } else if (data.mode === 'ssh-remote') {
          lastProxyMismatch = false;
          title.textContent = t.sshTitle;
          desc.textContent = t.sshDesc;
          compatBox.hidden = true;
          copyDiagBtn.hidden = true;
          btn.hidden = true;
          copyBtn.hidden = true;
          cmdBox.hidden = true;
          feedback.hidden = true;
          updateBox.hidden = true;
        } else if (healthy) {
          const proxyMismatch = Boolean(data.proxy && data.proxy.configured && data.proxy.mismatch);
          lastProxyMismatch = proxyMismatch;
          title.textContent = t.activeTitle;
          desc.textContent = proxyMismatch ? t.proxyPendingDesc : t.activeDesc;
          compatBox.hidden = true;
          copyDiagBtn.hidden = true;
          btn.hidden = !proxyMismatch;
          if (proxyMismatch && !busy) btn.textContent = t.relaunchProxy;
          if (keepRelaunchNotice && relaunchNoticeForProxy && !proxyMismatch) {
            keepRelaunchNotice = false;
            relaunchNoticeForProxy = false;
          }
          if (!keepRelaunchNotice && !busy) {
            copyBtn.hidden = true;
            cmdBox.hidden = true;
            feedback.hidden = true;
          } else if (manualCommand && !copyBtn.hidden) {
            copyBtn.textContent = t.copyCmd;
          }
          updateBox.hidden = false;
        } else if (isCompatFail) {
          lastProxyMismatch = false;
          title.textContent = t.compatTitle(lastClientVersion);
          desc.textContent = t.compatDesc;
          compatBox.hidden = false;
          compatBox.textContent = lastCompatError;
          copyDiagBtn.hidden = false;
          copyDiagBtn.textContent = t.copyDiag;
          btn.hidden = true;
          copyBtn.hidden = true;
          cmdBox.hidden = true;
          feedback.hidden = true;
          updateBox.hidden = false;
          if (!autoCheckedCompat) {
            autoCheckedCompat = true;
            void checkUpdates();
          }
        } else {
          const proxyMismatch = Boolean(data.proxy && data.proxy.configured && data.proxy.mismatch);
          lastProxyMismatch = proxyMismatch;
          title.textContent = t.upgradeTitle;
          desc.textContent = proxyMismatch ? t.proxyPendingDesc : t.upgradeDesc;
          compatBox.hidden = true;
          copyDiagBtn.hidden = true;
          btn.hidden = false;
          if (!busy) btn.textContent = proxyMismatch ? t.relaunchProxy : t.relaunch;
          if (manualCommand && !copyBtn.hidden) copyBtn.textContent = t.copyCmd;
          updateBox.hidden = false;
        }
        applyUpdateProgress(data.update, requestId);
        syncPrimaryActions();
        renderUpdateControls();
      }

      async function poll() {
        const requestId = ++nextUpdateRequest;
        statusPollInFlight++;
        try {
          const res = await fetch(authUrl('/api/status'), { headers: authHeaders(false) });
          if (!res.ok) return;
          const data = await res.json();
          if (requestId < lastAppliedStatusRequest) return;
          lastAppliedStatusRequest = requestId;
          applyStatus(data, requestId);
        } catch {} finally {
          statusPollInFlight--;
        }
      }

      copyBtn.addEventListener('click', async () => {
        if (!manualCommand) return;
        try {
          await navigator.clipboard.writeText(manualCommand);
          copyBtn.textContent = copy[currentLang].copiedCmd;
          setTimeout(() => { copyBtn.textContent = copy[currentLang].copyCmd; }, 1600);
        } catch {}
      });

      copyDiagBtn.addEventListener('click', async () => {
        if (!lastCompatError) return;
        const text = 'Agy Kit ' + currentVersion + (lastClientVersion ? ' | Antigravity ' + lastClientVersion : '') + '\\n' + lastCompatError;
        try {
          await navigator.clipboard.writeText(text);
          copyDiagBtn.textContent = copy[currentLang].copiedDiag;
          setTimeout(() => { copyDiagBtn.textContent = copy[currentLang].copyDiag; }, 1600);
        } catch {}
      });

      checkBtn.addEventListener('click', () => { void checkUpdates(); });
      installBtn.addEventListener('click', () => { void installUpdate(); });
      macAutoToggle.addEventListener('change', async () => {
        const next = Boolean(macAutoToggle.checked);
        macAutoToggle.disabled = true;
        try {
          const res = await fetch(authUrl('/api/settings'), { method: 'POST', headers: authHeaders(true), body: JSON.stringify({ macAutoRelaunch: next }) });
          if (!res.ok) macAutoToggle.checked = !next;
        } catch {
          macAutoToggle.checked = !next;
        } finally {
          macAutoToggle.disabled = false;
        }
      });

      reenableBtn.addEventListener('click', async () => {
        if (reenableBtn.disabled) return;
        reenableBtn.disabled = true;
        feedback.hidden = true;
        try {
          const res = await fetch(authUrl('/api/settings'), { method: 'POST', headers: authHeaders(true), body: JSON.stringify({ enabled: true }) });
          if (!res.ok) throw new Error();
          lastAppliedStatusRequest = nextUpdateRequest + 1;
          await poll();
        } catch {
          feedback.textContent = copy[currentLang].reenableFailed;
          feedback.hidden = false;
        } finally {
          reenableBtn.disabled = false;
        }
      });

      btn.addEventListener('click', async () => {
        if (busy) return;
        busy = true;
        keepRelaunchNotice = false;
        relaunchNoticeForProxy = lastProxyMismatch;
        const t = copy[currentLang];
        btn.disabled = true;
        btn.textContent = t.relaunching;
        feedback.hidden = false;
        feedback.textContent = t.relaunchSent;
        clearTimeout(relaunchTimer);
        relaunchTimer = setTimeout(() => {
          busy = false;
          keepRelaunchNotice = true;
          btn.disabled = false;
          btn.textContent = lastProxyMismatch ? copy[currentLang].relaunchProxy : copy[currentLang].relaunch;
          feedback.hidden = false;
          feedback.textContent = copy[currentLang].relaunchTimeout;
          showManualCommand();
        }, 15000);
        try {
          const res = await fetch(authUrl('/api/relaunch'), { method: 'POST', headers: authHeaders(true), body: '{}' });
          const data = await res.json().catch(() => ({}));
          if (data && typeof data.manualCommand === 'string' && data.manualCommand) manualCommand = data.manualCommand;
          if (!res.ok) throw new Error(data.error || 'failed');
          if (data?.manualRestartRequired || data?.scheduled === false) {
            clearTimeout(relaunchTimer);
            busy = false;
            keepRelaunchNotice = true;
            btn.disabled = false;
            const c = copy[currentLang];
            btn.textContent = lastProxyMismatch ? c.relaunchProxy : c.relaunch;
            feedback.hidden = false;
            feedback.textContent = data.reason === 'relaunch-blocked'
              ? c.relaunchBlocked
              : (data.error && data.error !== 'failed' ? c.relaunchFailed + ' (' + data.error + ')' : c.relaunchFailed);
            showManualCommand();
          }
        } catch (err) {
          clearTimeout(relaunchTimer);
          busy = false;
          keepRelaunchNotice = true;
          btn.disabled = false;
          const c = copy[currentLang];
          btn.textContent = lastProxyMismatch ? c.relaunchProxy : c.relaunch;
          feedback.hidden = false;
          feedback.textContent = err && err.message && err.message !== 'failed' ? c.relaunchFailed + ' (' + err.message + ')' : c.relaunchFailed;
          showManualCommand();
        }
      });

      const kitGatewayStatus = document.getElementById('kit-gateway-status');
      const kitProxyStatus = document.getElementById('kit-proxy-status');
      const kitGatewayLink = document.getElementById('kit-gateway-link');
      const kitRefreshBtn = document.getElementById('kit-refresh-btn');
      const kitTabStatus = document.getElementById('kit-tab-status');
      const kitTabModels = document.getElementById('kit-tab-models');
      const kitTabAccounts = document.getElementById('kit-tab-accounts');
      const kitViewStatus = document.getElementById('kit-view-status');
      const kitViewModels = document.getElementById('kit-view-models');
      const kitViewAccounts = document.getElementById('kit-view-accounts');
      const kitModelsList = document.getElementById('kit-models-list');
      const kitModelForm = document.getElementById('kit-model-form');
      const kitModelFormTitle = document.getElementById('kit-model-form-title');
      const kitModelIdInput = document.getElementById('kit-model-id');
      const kitModelNameInput = document.getElementById('kit-model-name');
      const kitModelProviderInput = document.getElementById('kit-model-provider');
      const kitModelFormatInput = document.getElementById('kit-model-format');
      const kitModelModelIdInput = document.getElementById('kit-model-modelid');
      const kitModelUrlInput = document.getElementById('kit-model-url');
      const kitModelKeyInput = document.getElementById('kit-model-key');
      const kitModelTestBtn = document.getElementById('kit-model-test-btn');
      const kitModelCancelBtn = document.getElementById('kit-model-cancel-btn');
      const kitModelFeedback = document.getElementById('kit-model-feedback');
      const kitRoutingForm = document.getElementById('kit-routing-form');
      const kitRoutingFormTitle = document.getElementById('kit-routing-form-title');
      const kitRoutingFormDesc = document.getElementById('kit-routing-form-desc');
      const kitRoutingTypesLabel = document.getElementById('kit-routing-types-label');
      const kitRoutingTiersLabel = document.getElementById('kit-routing-tiers-label');
      const kitRoutingAliasesLabel = document.getElementById('kit-routing-aliases-label');
      const kitRoutingHiddenLabel = document.getElementById('kit-routing-hidden-label');
      const kitRoutingOverflowLabel = document.getElementById('kit-routing-overflow-label');
      const kitRoutingTypes = document.getElementById('kit-routing-types');
      const kitRoutingTiers = document.getElementById('kit-routing-tiers');
      const kitRoutingAliases = document.getElementById('kit-routing-aliases');
      const kitRoutingHidden = document.getElementById('kit-routing-hidden');
      const kitRoutingAddType = document.getElementById('kit-routing-add-type');
      const kitRoutingAddAlias = document.getElementById('kit-routing-add-alias');
      const kitRoutingOverflow = document.getElementById('kit-routing-overflow');
      const kitRoutingModelOptions = document.getElementById('kit-routing-model-options');
      const kitRoutingSaveBtn = document.getElementById('kit-routing-save-btn');
      const kitRoutingReloadBtn = document.getElementById('kit-routing-reload-btn');
      const kitRoutingFeedback = document.getElementById('kit-routing-feedback');
      let addonSettingsHash = '';
      const routingCopy = {
        en: { title: 'Routing (addon_settings.json)', desc: 'Subagent type/tier maps, @aliases, hidden native models, and 429 overflow target. Saved atomically with .bak backup.', types: 'Subagent Type Map', tiers: 'Subagent Tier Map', aliases: 'Model Aliases (@name)', hidden: 'Hidden Native Models', hiddenPh: 'Comma or newline separated model IDs', overflow: 'Native Overflow Model (HTTP 429)', overflowPh: 'Saved model name or @alias', tierPh: 'Optional model or @alias', typePh: 'Type (e.g. browser)', targetPh: 'Target or inherit', aliasPh: '@alias', modelPh: 'Saved model name', add: 'Add', remove: 'Remove', save: 'Save Routing', reload: 'Reload', saved: 'Saved addon_settings.json (backup updated).', loadFail: 'Failed to load addon_settings.json: ', saveFail: 'Save failed: ' },
        'zh-CN': { title: '路由设置 (addon_settings.json)', desc: '子代理类型/层级映射、@别名、隐藏原生模型及 429 溢出目标。原子写入并保留 .bak 备份。', types: '子代理类型映射', tiers: '子代理层级映射', aliases: '模型别名 (@name)', hidden: '隐藏原生模型', hiddenPh: '逗号或换行分隔的模型 ID', overflow: '原生溢出模型 (HTTP 429)', overflowPh: '已保存模型名或 @别名', tierPh: '可选模型或 @别名', typePh: '类型 (如 browser)', targetPh: '目标或 inherit', aliasPh: '@别名', modelPh: '已保存模型名', add: '添加', remove: '移除', save: '保存路由', reload: '重新加载', saved: '已保存 addon_settings.json（已更新备份）。', loadFail: '加载 addon_settings.json 失败：', saveFail: '保存失败：' },
        'zh-TW': { title: '路由設定 (addon_settings.json)', desc: '子代理類型/層級對應、@別名、隱藏原生模型及 429 溢位目標。原子寫入並保留 .bak 備份。', types: '子代理類型對應', tiers: '子代理層級對應', aliases: '模型別名 (@name)', hidden: '隱藏原生模型', hiddenPh: '逗號或換行分隔的模型 ID', overflow: '原生溢位模型 (HTTP 429)', overflowPh: '已儲存模型名稱或 @別名', tierPh: '選填模型或 @別名', typePh: '類型 (如 browser)', targetPh: '目標或 inherit', aliasPh: '@別名', modelPh: '已儲存模型名稱', add: '新增', remove: '移除', save: '儲存路由', reload: '重新載入', saved: '已儲存 addon_settings.json（已更新備份）。', loadFail: '載入 addon_settings.json 失敗：', saveFail: '儲存失敗：' },
        th: { title: 'การกำหนดเส้นทาง (addon_settings.json)', desc: 'แมปประเภท/ระดับ subagent, @alias, ซ่อนโมเดลเนทีฟ และโมเดลสำรองเมื่อ 429 บันทึกแบบ atomic พร้อมไฟล์ .bak', types: 'แมปประเภท Subagent', tiers: 'แมประดับ Subagent', aliases: 'ชื่อย่อโมเดล (@name)', hidden: 'ซ่อนโมเดลเนทีฟ', hiddenPh: 'รหัสโมเดลคั่นด้วยจุลภาคหรือขึ้นบรรทัดใหม่', overflow: 'โมเดลสำรองเนทีฟ (HTTP 429)', overflowPh: 'ชื่อโมเดลที่บันทึกไว้หรือ @alias', tierPh: 'โมเดลหรือ @alias (ไม่บังคับ)', typePh: 'ประเภท (เช่น browser)', targetPh: 'เป้าหมายหรือ inherit', aliasPh: '@alias', modelPh: 'ชื่อโมเดลที่บันทึกไว้', add: 'เพิ่ม', remove: 'ลบ', save: 'บันทึกการตั้งค่า', reload: 'โหลดใหม่', saved: 'บันทึก addon_settings.json แล้ว (อัปเดตสำรอง)', loadFail: 'โหลด addon_settings.json ไม่สำเร็จ: ', saveFail: 'บันทึกไม่สำเร็จ: ' },
        ja: { title: 'ルーティング (addon_settings.json)', desc: 'サブエージェント種別/階層マップ、@エイリアス、非表示ネイティブモデル、429 オーバーフロー先。', types: 'サブエージェント種別マップ', tiers: 'サブエージェント階層マップ', aliases: 'モデルエイリアス (@name)', hidden: '非表示ネイティブモデル', hiddenPh: 'カンマまたは改行区切りのモデルID', overflow: 'ネイティブ 429 オーバーフロー先', overflowPh: '保存済みモデル名または @alias', tierPh: 'モデルまたは @alias (任意)', typePh: '種別 (例: browser)', targetPh: '対象または inherit', aliasPh: '@alias', modelPh: '保存済みモデル名', add: '追加', remove: '削除', save: '保存', reload: '再読込', saved: 'addon_settings.json を保存しました。', loadFail: '読み込みに失敗しました: ', saveFail: '保存に失敗しました: ' },
        ko: { title: '라우팅 (addon_settings.json)', desc: '서브에이전트 유형/계층 맵, @별칭, 숨길 네이티브 모델, 429 오버플로 대상.', types: '서브에이전트 유형 맵', tiers: '서브에이전트 계층 맵', aliases: '모델 별칭 (@name)', hidden: '숨긴 네이티브 모델', hiddenPh: '쉼표 또는 줄바꿈으로 구분된 모델 ID', overflow: '네이티브 오버플로 모델 (HTTP 429)', overflowPh: '저장된 모델 이름 또는 @alias', tierPh: '선택 모델 또는 @alias', typePh: '유형 (예: browser)', targetPh: '대상 또는 inherit', aliasPh: '@alias', modelPh: '저장된 모델 이름', add: '추가', remove: '삭제', save: '저장', reload: '새로고침', saved: 'addon_settings.json 저장 완료 (.bak 업데이트).', loadFail: '불러오기 실패: ', saveFail: '저장 실패: ' },
        fr: { title: 'Routage (addon_settings.json)', desc: 'Tables de types/niveaux, @alias, modèles natifs masqués et cible de débordement 429.', types: 'Types de sous-agents', tiers: 'Niveaux de sous-agents', aliases: 'Alias de modèles (@name)', hidden: 'Modèles natifs masqués', hiddenPh: 'IDs séparés par virgule ou saut de ligne', overflow: 'Modèle de débordement (HTTP 429)', overflowPh: 'Nom enregistré ou @alias', tierPh: 'Modèle ou @alias (optionnel)', typePh: 'Type (ex. browser)', targetPh: 'Cible ou inherit', aliasPh: '@alias', modelPh: 'Nom enregistré', add: 'Ajouter', remove: 'Retirer', save: 'Enregistrer', reload: 'Recharger', saved: 'addon_settings.json enregistré (.bak mis à jour).', loadFail: 'Échec du chargement : ', saveFail: 'Échec de la sauvegarde : ' },
        de: { title: 'Routing (addon_settings.json)', desc: 'Subagent-Typ-/Stufen-Maps, @Aliase, ausgeblendete Modelle und 429-Überlaufziel.', types: 'Subagent-Typ-Map', tiers: 'Subagent-Stufen-Map', aliases: 'Modell-Aliase (@name)', hidden: 'Ausgeblendete native Modelle', hiddenPh: 'Komma- oder zeilengetrennte Modell-IDs', overflow: 'Überlaufmodell (HTTP 429)', overflowPh: 'Gespeicherter Modellname oder @alias', tierPh: 'Optionales Modell oder @alias', typePh: 'Typ (z. B. browser)', targetPh: 'Ziel oder inherit', aliasPh: '@alias', modelPh: 'Gespeicherter Modellname', add: 'Hinzufügen', remove: 'Entfernen', save: 'Speichern', reload: 'Neu laden', saved: 'addon_settings.json gespeichert (.bak aktualisiert).', loadFail: 'Laden fehlgeschlagen: ', saveFail: 'Speichern fehlgeschlagen: ' },
        es: { title: 'Enrutamiento (addon_settings.json)', desc: 'Mapas de tipo/nivel, @alias, modelos nativos ocultos y destino de desborde 429.', types: 'Mapa de tipos de subagente', tiers: 'Mapa de niveles de subagente', aliases: 'Alias de modelo (@name)', hidden: 'Modelos nativos ocultos', hiddenPh: 'IDs separados por coma o línea', overflow: 'Modelo de desborde (HTTP 429)', overflowPh: 'Modelo guardado o @alias', tierPh: 'Modelo o @alias (opcional)', typePh: 'Tipo (ej. browser)', targetPh: 'Destino o inherit', aliasPh: '@alias', modelPh: 'Modelo guardado', add: 'Añadir', remove: 'Quitar', save: 'Guardar', reload: 'Recargar', saved: 'addon_settings.json guardado (.bak actualizado).', loadFail: 'Error al cargar: ', saveFail: 'Error al guardar: ' },
        ru: { title: 'Маршрутизация (addon_settings.json)', desc: 'Карты типов/уровней, @псевдонимы, скрытые модели и цель переполнения 429.', types: 'Карта типов субагентов', tiers: 'Карта уровней субагентов', aliases: 'Псевдонимы моделей (@name)', hidden: 'Скрытые встроенные модели', hiddenPh: 'ID через запятую или перенос строки', overflow: 'Резервная модель (HTTP 429)', overflowPh: 'Сохранённая модель или @alias', tierPh: 'Модель или @alias (необяз.)', typePh: 'Тип (напр. browser)', targetPh: 'Цель или inherit', aliasPh: '@alias', modelPh: 'Сохранённая модель', add: 'Добавить', remove: 'Удалить', save: 'Сохранить', reload: 'Обновить', saved: 'addon_settings.json сохранён (.bak обновлён).', loadFail: 'Ошибка загрузки: ', saveFail: 'Ошибка сохранения: ' },
        vi: { title: 'Định tuyến (addon_settings.json)', desc: 'Ánh xạ loại/cấp subagent, @alias, ẩn mô hình gốc và đích dự phòng 429.', types: 'Ánh xạ loại Subagent', tiers: 'Ánh xạ cấp Subagent', aliases: 'Bí danh mô hình (@name)', hidden: 'Mô hình gốc đã ẩn', hiddenPh: 'ID cách nhau bằng dấu phẩy hoặc dòng', overflow: 'Mô hình dự phòng (HTTP 429)', overflowPh: 'Tên mô hình đã lưu hoặc @alias', tierPh: 'Mô hình hoặc @alias (tùy chọn)', typePh: 'Loại (vd: browser)', targetPh: 'Đích hoặc inherit', aliasPh: '@alias', modelPh: 'Tên mô hình đã lưu', add: 'Thêm', remove: 'Xóa', save: 'Lưu định tuyến', reload: 'Tải lại', saved: 'Đã lưu addon_settings.json (cập nhật .bak).', loadFail: 'Tải thất bại: ', saveFail: 'Lưu thất bại: ' },
        'pt-BR': { title: 'Roteamento (addon_settings.json)', desc: 'Mapas de tipo/nível, @aliases, modelos nativos ocultos e destino 429.', types: 'Mapa de tipos de subagente', tiers: 'Mapa de níveis de subagente', aliases: 'Aliases de modelo (@name)', hidden: 'Modelos nativos ocultos', hiddenPh: 'IDs separados por vírgula ou linha', overflow: 'Modelo de overflow (HTTP 429)', overflowPh: 'Modelo salvo ou @alias', tierPh: 'Modelo ou @alias (opcional)', typePh: 'Tipo (ex.: browser)', targetPh: 'Destino ou inherit', aliasPh: '@alias', modelPh: 'Modelo salvo', add: 'Adicionar', remove: 'Remover', save: 'Salvar', reload: 'Recarregar', saved: 'addon_settings.json salvo (.bak atualizado).', loadFail: 'Falha ao carregar: ', saveFail: 'Falha ao salvar: ' },
        tr: { title: 'Yönlendirme (addon_settings.json)', desc: 'Alt ajan tür/seviye eşlemeleri, @takma adlar, gizli modeller ve 429 taşma hedefi.', types: 'Alt Ajan Tür Eşlemesi', tiers: 'Alt Ajan Seviye Eşlemesi', aliases: 'Model Takma Adları (@name)', hidden: 'Gizli Yerel Modeller', hiddenPh: 'Virgül veya satırla ayrılmış model ID', overflow: 'Yerel Taşma Modeli (HTTP 429)', overflowPh: 'Kayıtlı model adı veya @alias', tierPh: 'İsteğe bağlı model veya @alias', typePh: 'Tür (ör. browser)', targetPh: 'Hedef veya inherit', aliasPh: '@alias', modelPh: 'Kayıtlı model adı', add: 'Ekle', remove: 'Kaldır', save: 'Kaydet', reload: 'Yenile', saved: 'addon_settings.json kaydedildi (.bak güncellendi).', loadFail: 'Yüklenemedi: ', saveFail: 'Kaydedilemedi: ' },
      };
      function getRoutingCopy() { return routingCopy[currentLang] || routingCopy.en; }
      function applyRoutingI18n() {
        const rt = getRoutingCopy();
        if (kitRoutingFormTitle) kitRoutingFormTitle.textContent = rt.title;
        if (kitRoutingFormDesc) kitRoutingFormDesc.textContent = rt.desc;
        if (kitRoutingTypesLabel) kitRoutingTypesLabel.textContent = rt.types;
        if (kitRoutingTiersLabel) kitRoutingTiersLabel.textContent = rt.tiers;
        if (kitRoutingAliasesLabel) kitRoutingAliasesLabel.textContent = rt.aliases;
        if (kitRoutingHiddenLabel) kitRoutingHiddenLabel.textContent = rt.hidden;
        if (kitRoutingHidden) kitRoutingHidden.placeholder = rt.hiddenPh;
        if (kitRoutingOverflowLabel) kitRoutingOverflowLabel.textContent = rt.overflow;
        if (kitRoutingOverflow) kitRoutingOverflow.placeholder = rt.overflowPh;
        if (kitRoutingAddType) kitRoutingAddType.textContent = rt.add;
        if (kitRoutingAddAlias) kitRoutingAddAlias.textContent = rt.add;
        if (kitRoutingSaveBtn) kitRoutingSaveBtn.textContent = rt.save;
        if (kitRoutingReloadBtn) kitRoutingReloadBtn.textContent = rt.reload;
        if (kitRoutingTiers) {
          for (const input of kitRoutingTiers.querySelectorAll('input[data-tier]')) {
            input.placeholder = rt.tierPh;
          }
        }
      }
      const kitAccountsList = document.getElementById('kit-accounts-list');
      const kitServiceFeedback = document.getElementById('kit-service-feedback');
      const kitLogSrcGateway = document.getElementById('kit-log-src-gateway');
      const kitLogSrcProxy = document.getElementById('kit-log-src-proxy');
      const kitLogsRefresh = document.getElementById('kit-logs-refresh');
      const kitLogsOutput = document.getElementById('kit-logs-output');
      const kitServiceButtons = [
        ['gateway', 'start', document.getElementById('kit-gateway-start')],
        ['gateway', 'stop', document.getElementById('kit-gateway-stop')],
        ['gateway', 'restart', document.getElementById('kit-gateway-restart')],
        ['proxy', 'start', document.getElementById('kit-proxy-start')],
        ['proxy', 'stop', document.getElementById('kit-proxy-stop')],
        ['proxy', 'restart', document.getElementById('kit-proxy-restart')],
      ].filter((entry) => Boolean(entry[2]));
      let activeLogService = 'gateway';
      let serviceActionBusy = false;

      let activeKitTab = 'status';
      function switchKitTab(tab, opts) {
        const focusTab = Boolean(opts && opts.focus);
        activeKitTab = tab;
        const tabs = [
          ['status', kitTabStatus, kitViewStatus],
          ['models', kitTabModels, kitViewModels],
          ['accounts', kitTabAccounts, kitViewAccounts],
        ];
        for (const [key, tabEl, viewEl] of tabs) {
          const active = key === tab;
          if (tabEl) {
            tabEl.setAttribute('aria-selected', active ? 'true' : 'false');
            tabEl.style.borderColor = active ? 'var(--kit-accent-border)' : '';
            tabEl.style.color = active ? 'var(--kit-accent)' : '';
            if (active && focusTab) tabEl.focus();
          }
          if (viewEl) viewEl.hidden = !active;
        }
        if (tab === 'models') {
          void loadKitModels();
          void loadAddonSettings();
        }
        if (tab === 'accounts') void loadKitAccounts();
      }
      if (kitTabStatus) kitTabStatus.addEventListener('click', () => switchKitTab('status'));
      if (kitTabModels) kitTabModels.addEventListener('click', () => switchKitTab('models'));
      if (kitTabAccounts) kitTabAccounts.addEventListener('click', () => switchKitTab('accounts'));
      const kitTabOrder = [['status', kitTabStatus], ['models', kitTabModels], ['accounts', kitTabAccounts]]
        .filter((entry) => Boolean(entry[1]));
      for (const [key, tabEl] of kitTabOrder) {
        tabEl.addEventListener('keydown', (ev) => {
          const keys = ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'];
          if (!keys.includes(ev.key)) return;
          ev.preventDefault();
          const index = kitTabOrder.findIndex((entry) => entry[0] === key);
          let next = index;
          if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') next = (index + 1) % kitTabOrder.length;
          else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') next = (index - 1 + kitTabOrder.length) % kitTabOrder.length;
          else if (ev.key === 'Home') next = 0;
          else if (ev.key === 'End') next = kitTabOrder.length - 1;
          const target = kitTabOrder[next];
          if (target) switchKitTab(target[0], { focus: true });
        });
      }

      function showModelFeedback(msg, isError) {
        if (!kitModelFeedback) return;
        kitModelFeedback.textContent = msg;
        kitModelFeedback.style.color = isError ? 'var(--kit-danger)' : 'var(--kit-success)';
        kitModelFeedback.hidden = !msg;
      }

      function resetModelForm() {
        if (kitModelIdInput) kitModelIdInput.value = '';
        if (kitModelNameInput) kitModelNameInput.value = '';
        if (kitModelProviderInput) kitModelProviderInput.value = 'openai';
        if (kitModelFormatInput) kitModelFormatInput.value = 'openai';
        if (kitModelModelIdInput) kitModelModelIdInput.value = '';
        if (kitModelUrlInput) kitModelUrlInput.value = '';
        if (kitModelKeyInput) kitModelKeyInput.value = '';
        if (kitModelForm) kitModelForm.dataset.enabled = 'true';
        if (kitModelFormTitle) kitModelFormTitle.textContent = 'Add Custom Model';
        if (kitModelCancelBtn) kitModelCancelBtn.hidden = true;
      }

      function renderKitModels(models) {
        if (!kitModelsList) return;
        kitModelsList.textContent = '';
        if (!Array.isArray(models) || models.length === 0) {
          const empty = document.createElement('div');
          empty.style.cssText = 'padding:8px 10px;border-radius:8px;background:var(--kit-surface);color:var(--kit-muted);';
          empty.textContent = 'No custom models configured yet.';
          kitModelsList.appendChild(empty);
          return;
        }
        for (const m of models) {
          const isEnabled = m.enabled !== false;
          const row = document.createElement('div');
          row.dataset.enabled = String(isEnabled);
          row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:8px;background:var(--kit-surface);border:1px solid var(--kit-surface-border);flex-wrap:wrap;' + (isEnabled ? '' : 'opacity:0.68;');
          const meta = document.createElement('div');
          meta.style.cssText = 'min-width:140px;flex:1;';
          const nameEl = document.createElement('div');
          nameEl.style.cssText = 'font-weight:600;color:var(--kit-strong);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
          nameEl.textContent = m.name;
          const subEl = document.createElement('div');
          subEl.style.cssText = 'font-size:11px;color:var(--kit-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
          subEl.textContent = m.provider + ' / ' + m.modelId + (m.hasApiKey ? (' (' + m.apiKeyPreview + ')') : '');
          meta.appendChild(nameEl);
          meta.appendChild(subEl);

          const u = m.usage;
          if (u && (u.requests > 0 || u.estimatedCostUsd > 0 || u.budgetExceededCount > 0)) {
            const badges = document.createElement('div');
            badges.style.cssText = 'display:flex;gap:4px;flex-wrap:wrap;margin-top:4px;';
            const makePill = (label, tone) => {
              const pill = document.createElement('span');
              pill.textContent = label;
              const color = tone === 'exceeded' ? 'var(--kit-danger)' : (tone === 'warning' ? 'var(--kit-warn)' : 'var(--kit-muted)');
              const border = tone === 'exceeded' ? 'var(--kit-danger)' : (tone === 'warning' ? 'var(--kit-warn)' : 'var(--kit-surface-border)');
              pill.style.cssText = 'display:inline-flex;align-items:center;padding:1px 6px;border-radius:999px;font-size:11px;line-height:1.4;border:1px solid ' + border + ';color:' + color + ';white-space:nowrap;';
              return pill;
            };
            if (u.requests > 0) badges.appendChild(makePill(u.requests + ' req', 'none'));
            if (u.estimatedCostUsd > 0 || u.budgetUsd != null) {
              const costText = u.budgetUsd != null
                ? ('$' + Number(u.estimatedCostUsd || 0).toFixed(2) + '/$' + Number(u.budgetUsd).toFixed(0))
                : ('$' + Number(u.estimatedCostUsd || 0).toFixed(u.estimatedCostUsd < 0.1 ? 3 : 2));
              badges.appendChild(makePill(costText, u.alertLevel || 'none'));
            }
            if (u.budgetExceededCount > 0) {
              badges.appendChild(makePill('429 Budget x' + u.budgetExceededCount, 'exceeded'));
            }
            meta.appendChild(badges);
          }

          const btns = document.createElement('div');
          btns.style.cssText = 'display:flex;gap:4px;flex-shrink:0;align-items:center;';

          const toggleBtn = document.createElement('button');
          toggleBtn.type = 'button';
          toggleBtn.className = 'secondary';
          toggleBtn.setAttribute('role', 'switch');
          toggleBtn.setAttribute('aria-checked', String(isEnabled));
          toggleBtn.setAttribute('aria-label', (isEnabled ? 'Disable ' : 'Enable ') + m.name);
          toggleBtn.style.cssText = 'padding:3px 7px;font-size:11px;border-radius:999px;' + (isEnabled ? 'color:var(--kit-success);' : 'color:var(--kit-muted);');
          toggleBtn.textContent = isEnabled ? 'Disable' : 'Enable';
          toggleBtn.addEventListener('click', async () => {
            toggleBtn.disabled = true;
            try {
              const res = await fetch(authUrl('/api/kit/models'), {
                method: 'POST',
                headers: authHeaders(true),
                body: JSON.stringify({
                  id: m.id,
                  name: m.name,
                  provider: m.provider || 'custom',
                  apiFormat: m.apiFormat || 'openai',
                  modelId: m.modelId,
                  apiUrl: m.apiUrl,
                  apiKey: '',
                  enabled: !isEnabled,
                }),
              });
              const data = await res.json();
              if (!res.ok) {
                showModelFeedback(data.error || 'Failed to update model', true);
                return;
              }
              await loadKitModels();
            } catch (err) {
              showModelFeedback('Update failed: ' + err.message, true);
            } finally {
              toggleBtn.disabled = false;
            }
          });

          const editBtn = document.createElement('button');
          editBtn.type = 'button';
          editBtn.className = 'secondary';
          editBtn.style.cssText = 'padding:3px 7px;font-size:11px;';
          editBtn.textContent = 'Edit';
          editBtn.addEventListener('click', () => {
            if (kitModelIdInput) kitModelIdInput.value = m.id;
            if (kitModelNameInput) kitModelNameInput.value = m.name;
            if (kitModelProviderInput) kitModelProviderInput.value = m.provider || 'custom';
            if (kitModelFormatInput) kitModelFormatInput.value = m.apiFormat || 'openai';
            if (kitModelModelIdInput) kitModelModelIdInput.value = m.modelId;
            if (kitModelUrlInput) kitModelUrlInput.value = m.apiUrl;
            if (kitModelKeyInput) kitModelKeyInput.value = '';
            if (kitModelForm) kitModelForm.dataset.enabled = String(isEnabled);
            if (kitModelFormTitle) kitModelFormTitle.textContent = 'Edit Custom Model';
            if (kitModelCancelBtn) kitModelCancelBtn.hidden = false;
            showModelFeedback('', false);
          });

          const testBtn = document.createElement('button');
          testBtn.type = 'button';
          testBtn.className = 'secondary';
          testBtn.style.cssText = 'padding:3px 7px;font-size:11px;';
          testBtn.textContent = 'Test';
          testBtn.addEventListener('click', async () => {
            showModelFeedback('Testing ' + m.name + '…', false);
            try {
              const res = await fetch(authUrl('/api/kit/models/test'), {
                method: 'POST',
                headers: authHeaders(true),
                body: JSON.stringify({ id: m.id }),
              });
              const data = await res.json();
              showModelFeedback(m.name + ': ' + (data.message || (data.ok ? 'OK' : 'Failed')) + (data.latencyMs ? (' (' + data.latencyMs + 'ms)') : ''), !data.ok);
            } catch (err) {
              showModelFeedback('Test failed: ' + err.message, true);
            }
          });

          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'secondary';
          delBtn.style.cssText = 'padding:3px 7px;font-size:11px;color:var(--kit-danger);';
          delBtn.textContent = 'Del';
          delBtn.addEventListener('click', async () => {
            try {
              await fetch(authUrl('/api/kit/models/' + encodeURIComponent(m.id)), {
                method: 'DELETE',
                headers: authHeaders(false),
              });
              await loadKitModels();
              showModelFeedback('Deleted ' + m.name, false);
            } catch (err) {
              showModelFeedback('Delete failed: ' + err.message, true);
            }
          });

          btns.appendChild(toggleBtn);
          btns.appendChild(editBtn);
          btns.appendChild(testBtn);
          btns.appendChild(delBtn);
          row.appendChild(meta);
          row.appendChild(btns);
          kitModelsList.appendChild(row);
        }
      }

      function showRoutingFeedback(msg, isError) {
        if (!kitRoutingFeedback) return;
        kitRoutingFeedback.textContent = msg;
        kitRoutingFeedback.style.color = isError ? 'var(--kit-danger)' : 'var(--kit-success)';
        kitRoutingFeedback.hidden = !msg;
      }

      function addRoutingRow(container, keyPlaceholder, valPlaceholder, keyVal = '', targetVal = '') {
        if (!container) return;
        const row = document.createElement('div');
        row.style.cssText = 'display:grid;grid-template-columns:1fr 1fr auto;gap:4px;align-items:center;';
        const k = document.createElement('input');
        k.type = 'text';
        k.placeholder = keyPlaceholder;
        k.value = keyVal;
        k.setAttribute('aria-label', keyPlaceholder);
        k.style.cssText = 'padding:4px 6px;border-radius:6px;border:1px solid var(--kit-input-border);background:var(--kit-input-bg);color:var(--kit-input-text);font-size:11px;';
        const v = document.createElement('input');
        v.type = 'text';
        v.placeholder = valPlaceholder;
        v.value = targetVal;
        v.setAttribute('list', 'kit-routing-model-options');
        v.setAttribute('aria-label', valPlaceholder);
        v.style.cssText = 'padding:4px 6px;border-radius:6px;border:1px solid var(--kit-input-border);background:var(--kit-input-bg);color:var(--kit-input-text);font-size:11px;';
        const rt = getRoutingCopy();
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'secondary';
        rm.textContent = rt.remove;
        rm.style.cssText = 'padding:4px 7px;font-size:11px;color:var(--kit-danger);';
        rm.addEventListener('click', () => row.remove());
        row.appendChild(k);
        row.appendChild(v);
        row.appendChild(rm);
        container.appendChild(row);
      }

      function collectRoutingMap(container) {
        const out = {};
        if (!container) return out;
        for (const row of container.children) {
          const inputs = row.querySelectorAll('input');
          if (inputs.length < 2) continue;
          const key = inputs[0].value.trim();
          const val = inputs[1].value.trim();
          if (key || val) out[key] = val;
        }
        return out;
      }

      async function loadAddonSettings() {
        if (!kitRoutingForm) return;
        try {
          const res = await fetch(authUrl('/api/kit/addon-settings'), { headers: authHeaders(false) });
          if (!res.ok) return;
          const data = await res.json();
          addonSettingsHash = data.hash || '';
          if (kitRoutingModelOptions) {
            kitRoutingModelOptions.innerHTML = '';
            for (const name of (data.savedModelNames || [])) {
              const opt = document.createElement('option');
              opt.value = name;
              kitRoutingModelOptions.appendChild(opt);
            }
          }
          const rt = getRoutingCopy();
          if (kitRoutingTypes) {
            kitRoutingTypes.innerHTML = '';
            for (const [k, v] of Object.entries(data.settings?.subagentTypeMap || {})) {
              addRoutingRow(kitRoutingTypes, rt.typePh, rt.targetPh, k, v);
            }
          }
          if (kitRoutingTiers) {
            const tierMap = data.settings?.subagentTierMap || {};
            for (const input of kitRoutingTiers.querySelectorAll('input[data-tier]')) {
              const tier = input.dataset.tier;
              input.value = tierMap[tier] || '';
            }
          }
          if (kitRoutingAliases) {
            kitRoutingAliases.innerHTML = '';
            for (const [k, v] of Object.entries(data.settings?.modelAliases || {})) {
              addRoutingRow(kitRoutingAliases, rt.aliasPh, rt.modelPh, k, v);
            }
          }
          if (kitRoutingHidden) {
            kitRoutingHidden.value = Array.isArray(data.settings?.hiddenNativeModels)
              ? data.settings.hiddenNativeModels.join('\\n')
              : '';
          }
          if (kitRoutingOverflow) {
            kitRoutingOverflow.value = data.settings?.nativeOverflowModel || '';
          }
          if (Array.isArray(data.warnings) && data.warnings.length) {
            showRoutingFeedback('Warnings: ' + data.warnings.join('; '), true);
          } else {
            showRoutingFeedback('', false);
          }
        } catch (err) {
          showRoutingFeedback(getRoutingCopy().loadFail + err.message, true);
        }
      }

      kitRoutingAddType?.addEventListener('click', () => { const rt = getRoutingCopy(); addRoutingRow(kitRoutingTypes, rt.typePh, rt.targetPh); });
      kitRoutingAddAlias?.addEventListener('click', () => { const rt = getRoutingCopy(); addRoutingRow(kitRoutingAliases, rt.aliasPh, rt.modelPh); });
      kitRoutingReloadBtn?.addEventListener('click', () => { void loadAddonSettings(); });
      kitRoutingForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const tierMap = {};
        if (kitRoutingTiers) {
          for (const input of kitRoutingTiers.querySelectorAll('input[data-tier]')) {
            const val = input.value.trim();
            if (val) tierMap[input.dataset.tier] = val;
          }
        }
        const hiddenRaw = kitRoutingHidden?.value || '';
        const hiddenNativeModels = [...new Set(
          hiddenRaw
            .split(/[\\r\\n,]+/)
            .map((s) => s.trim().replace(/^models\\//, ''))
            .filter(Boolean),
        )];
        const patch = {
          subagentTypeMap: collectRoutingMap(kitRoutingTypes),
          subagentTierMap: tierMap,
          modelAliases: collectRoutingMap(kitRoutingAliases),
          hiddenNativeModels,
          nativeOverflowModel: kitRoutingOverflow?.value.trim() || '',
        };
        try {
          const res = await fetch(authUrl('/api/kit/addon-settings'), {
            method: 'POST',
            headers: authHeaders(true),
            body: JSON.stringify({ patch, expectedHash: addonSettingsHash }),
          });
          const data = await res.json();
          if (!res.ok || !data.ok) {
            const msg = Array.isArray(data.errors) && data.errors.length
              ? data.errors.map((er) => er.message).join(' | ')
              : (data.error || getRoutingCopy().saveFail);
            showRoutingFeedback(msg, true);
            return;
          }
          addonSettingsHash = data.hash || '';
          showRoutingFeedback(getRoutingCopy().saved, false);
        } catch (err) {
          showRoutingFeedback(getRoutingCopy().saveFail + err.message, true);
        }
      });

      async function loadKitModels() {
        try {
          const res = await fetch(authUrl('/api/kit/models'), { headers: authHeaders(false) });
          if (!res.ok) return;
          const data = await res.json();
          renderKitModels(data.models || []);
        } catch {}
      }

      if (kitModelCancelBtn) {
        kitModelCancelBtn.addEventListener('click', () => {
          resetModelForm();
          showModelFeedback('', false);
        });
      }

      if (kitModelForm) {
        kitModelForm.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const payload = {
            id: kitModelIdInput ? kitModelIdInput.value : '',
            name: kitModelNameInput ? kitModelNameInput.value : '',
            provider: kitModelProviderInput ? kitModelProviderInput.value : 'custom',
            apiFormat: kitModelFormatInput ? kitModelFormatInput.value : 'openai',
            modelId: kitModelModelIdInput ? kitModelModelIdInput.value : '',
            apiUrl: kitModelUrlInput ? kitModelUrlInput.value : '',
            apiKey: kitModelKeyInput ? kitModelKeyInput.value : '',
            enabled: kitModelForm ? kitModelForm.dataset.enabled !== 'false' : true,
          };
          try {
            const res = await fetch(authUrl('/api/kit/models'), {
              method: 'POST',
              headers: authHeaders(true),
              body: JSON.stringify(payload),
            });
            const data = await res.json();
            if (!res.ok) {
              showModelFeedback(data.error || 'Failed to save model', true);
              return;
            }
            resetModelForm();
            await loadKitModels();
            showModelFeedback('Saved ' + (data.model?.name || 'model'), false);
          } catch (err) {
            showModelFeedback('Save failed: ' + err.message, true);
          }
        });
      }

      if (kitModelTestBtn) {
        kitModelTestBtn.addEventListener('click', async () => {
          const payload = {
            id: kitModelIdInput ? kitModelIdInput.value : '',
            apiFormat: kitModelFormatInput ? kitModelFormatInput.value : 'openai',
            modelId: kitModelModelIdInput ? kitModelModelIdInput.value : '',
            apiUrl: kitModelUrlInput ? kitModelUrlInput.value : '',
            apiKey: kitModelKeyInput ? kitModelKeyInput.value : '',
          };
          showModelFeedback('Testing connection…', false);
          try {
            const res = await fetch(authUrl('/api/kit/models/test'), {
              method: 'POST',
              headers: authHeaders(true),
              body: JSON.stringify(payload),
            });
            const data = await res.json();
            showModelFeedback((data.message || (data.ok ? 'OK' : 'Failed')) + (data.latencyMs ? (' (' + data.latencyMs + 'ms)') : ''), !data.ok);
          } catch (err) {
            showModelFeedback('Test failed: ' + err.message, true);
          }
        });
      }

      function renderKitAccounts(data) {
        if (!kitAccountsList) return;
        kitAccountsList.textContent = '';
        const accounts = Array.isArray(data?.accounts) ? data.accounts : [];
        if (accounts.length === 0) {
          const empty = document.createElement('div');
          empty.style.cssText = 'padding:8px 10px;border-radius:8px;background:var(--kit-surface);color:var(--kit-muted);';
          empty.textContent = 'No connected accounts or quota snapshots detected.';
          kitAccountsList.appendChild(empty);
          return;
        }
        for (const acc of accounts) {
          const card = document.createElement('div');
          card.style.cssText = 'padding:8px 10px;border-radius:8px;background:var(--kit-surface);border:1px solid var(--kit-surface-border);';
          const top = document.createElement('div');
          top.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:5px;';
          const label = document.createElement('span');
          label.style.cssText = 'font-weight:600;color:var(--kit-strong);';
          label.textContent = acc.label;
          const badge = document.createElement('span');
          badge.style.cssText = 'font-size:11px;color:' + (acc.quotaPct >= 90 ? 'var(--kit-danger)' : acc.quotaPct >= 70 ? 'var(--kit-warn)' : 'var(--kit-success)') + ';';
          badge.textContent = acc.quotaPct + '% used';
          top.appendChild(label);
          top.appendChild(badge);

          const track = document.createElement('div');
          track.style.cssText = 'height:5px;border-radius:999px;background:var(--kit-track);overflow:hidden;';
          const fill = document.createElement('div');
          fill.style.cssText = 'height:100%;width:' + acc.quotaPct + '%;background:linear-gradient(90deg,var(--kit-accent),var(--kit-gold));';
          track.appendChild(fill);

          const sub = document.createElement('div');
          sub.style.cssText = 'margin-top:4px;font-size:11px;color:var(--kit-muted);display:flex;justify-content:space-between;';
          sub.textContent = acc.provider + ' | ' + acc.status + (acc.quotaLimit ? (' (' + acc.quotaUsed + '/' + acc.quotaLimit + ')') : '');

          card.appendChild(top);
          card.appendChild(track);
          card.appendChild(sub);
          kitAccountsList.appendChild(card);
        }
      }

      async function loadKitAccounts() {
        try {
          const res = await fetch(authUrl('/api/kit/accounts'), { headers: authHeaders(false) });
          if (!res.ok) return;
          const data = await res.json();
          renderKitAccounts(data);
        } catch {}
      }

      async function pollKitStatus() {
        if (!kitGatewayStatus || !kitProxyStatus) return;
        try {
          const res = await fetch(authUrl('/api/kit-status'), { headers: authHeaders(false) });
          if (!res.ok) return;
          const info = await res.json();
          const gw = info.gateway || {};
          const px = info.proxy || {};
          kitGatewayStatus.textContent = gw.online ? ('Online :' + (gw.port || 51000)) : ('Offline :' + (gw.port || 51000));
          kitGatewayStatus.style.color = gw.online ? 'var(--kit-success)' : 'var(--kit-muted)';
          kitProxyStatus.textContent = px.online ? ('Online :' + (px.port || 50999)) : (info.patchLockActive ? 'Patching…' : ('Standby :' + (px.port || 50999)));
          kitProxyStatus.style.color = px.online ? 'var(--kit-accent)' : (info.patchLockActive ? 'var(--kit-warn)' : 'var(--kit-muted)');
          if (kitGatewayLink && gw.url) kitGatewayLink.href = gw.url;
        } catch {}
      }
      function showServiceFeedback(msg, isError) {
        if (!kitServiceFeedback) return;
        kitServiceFeedback.textContent = msg;
        kitServiceFeedback.style.color = isError ? 'var(--kit-danger)' : 'var(--kit-success)';
        kitServiceFeedback.hidden = !msg;
      }

      function setLogSource(svc) {
        activeLogService = svc === 'proxy' ? 'proxy' : 'gateway';
        const pairs = [
          ['gateway', kitLogSrcGateway],
          ['proxy', kitLogSrcProxy],
        ];
        for (const [key, el] of pairs) {
          if (!el) continue;
          const active = key === activeLogService;
          el.style.borderColor = active ? 'var(--kit-accent-border)' : '';
          el.style.color = active ? 'var(--kit-accent)' : '';
        }
        void loadKitLogs(activeLogService);
      }

      async function loadKitLogs(service = activeLogService) {
        if (!kitLogsOutput) return;
        try {
          const res = await fetch(authUrl('/api/kit/logs?service=' + encodeURIComponent(service) + '&lines=40'), {
            headers: authHeaders(false),
          });
          if (!res.ok) {
            kitLogsOutput.textContent = 'Unable to load ' + service + ' logs (HTTP ' + res.status + ').';
            return;
          }
          const data = await res.json();
          if (!data.exists || !Array.isArray(data.lines) || data.lines.length === 0) {
            kitLogsOutput.textContent = 'No ' + service + ' logs yet.';
          } else {
            kitLogsOutput.textContent = data.lines.join('\\n');
            kitLogsOutput.scrollTop = kitLogsOutput.scrollHeight;
          }
        } catch {
          kitLogsOutput.textContent = 'Failed to fetch ' + service + ' logs.';
        }
      }

      async function runKitServiceAction(service, action) {
        if (serviceActionBusy) return;
        serviceActionBusy = true;
        for (const [, , b] of kitServiceButtons) b.disabled = true;
        showServiceFeedback('Running ' + action + ' on ' + service + '…', false);
        try {
          const res = await fetch(authUrl('/api/kit/service'), {
            method: 'POST',
            headers: authHeaders(true),
            body: JSON.stringify({ service, action }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok) {
            showServiceFeedback(data.error || ('Failed to ' + action + ' ' + service), true);
          } else {
            const detail = data.output ? (' — ' + String(data.output).split('\\n')[0]) : '';
            showServiceFeedback(service + ' ' + action + ' succeeded' + detail, false);
          }
        } catch (err) {
          showServiceFeedback((err && err.message) || ('Failed to ' + action + ' ' + service), true);
        } finally {
          serviceActionBusy = false;
          for (const [, , b] of kitServiceButtons) b.disabled = false;
          void pollKitStatus();
          setLogSource(service);
        }
      }

      for (const [svc, act, b] of kitServiceButtons) {
        b.addEventListener('click', () => {
          void runKitServiceAction(svc, act);
        });
      }
      if (kitLogSrcGateway) kitLogSrcGateway.addEventListener('click', () => setLogSource('gateway'));
      if (kitLogSrcProxy) kitLogSrcProxy.addEventListener('click', () => setLogSource('proxy'));
      if (kitLogsRefresh) kitLogsRefresh.addEventListener('click', () => void loadKitLogs(activeLogService));

      if (kitRefreshBtn) kitRefreshBtn.addEventListener('click', () => {
        void pollKitStatus();
        if (activeKitTab === 'status') void loadKitLogs(activeLogService);
        if (activeKitTab === 'models') void loadKitModels();
        if (activeKitTab === 'accounts') void loadKitAccounts();
      });

      applyStatus({ healthy: false, enabled: true, language: currentLang });
      void poll();
      void pollKitStatus();
      void loadKitLogs(activeLogService);
      setInterval(poll, 3000);
      setInterval(pollKitStatus, 10000);
    })();
  </script>
</body>
</html>`;
}

async function probeLocalEndpoint(url, timeoutMs = 600) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return res.ok || res.status < 500;
  } catch {
    return false;
  }
}

export async function defaultGetKitStatus({ env = process.env } = {}) {
  const gatewayPort = Number(env.API_PORT || env.AG_GATEWAY_PORT || 51000);
  const proxyPort = Number(env.ANTIGRAVITY_PROXY_PORT || 50999);
  const gatewayUrl = `http://127.0.0.1:${gatewayPort}`;
  const proxyUrl = `http://127.0.0.1:${proxyPort}`;
  const [gatewayOnline, proxyOnline] = await Promise.all([
    probeLocalEndpoint(`${gatewayUrl}/health`),
    probeLocalEndpoint(`${proxyUrl}/health`),
  ]);
  return {
    gateway: { online: gatewayOnline, port: gatewayPort, url: gatewayUrl },
    proxy: { online: proxyOnline, port: proxyPort, url: proxyUrl },
    patchLockActive: false,
  };
}

export function startSidecarWebUi({
  port = Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || 0),
  token = process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || '',
  version = '',
  getStatus,
  getKitStatus = defaultGetKitStatus,
  kitDataDir = '',
  appDataDir = '',
  listKitModels = null,
  saveKitModel = null,
  deleteKitModel = null,
  testKitModel = null,
  getKitAccounts = null,
  readKitAddonSettings = null,
  saveKitAddonSettings = null,
  onControlKitService = null,
  getKitLogs = null,
  onRelaunch,
  onSetSettings,
  onCheckUpdate,
  onInstallUpdate,
  onUpdateStatus,
  env = process.env
} = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return Promise.resolve(async () => {});
  }
  const preloadJs = findPreloadJs(env);
  const cleanToken = typeof token === 'string' ? token.trim() : '';
  const authorized = (req, url) => {
    if (url.pathname === '/preload.js') return true;
    if (!cleanToken) return false;
    const rawHeader = req.headers['x-sidecar-token'];
    const provided = String((Array.isArray(rawHeader) ? rawHeader[0] : rawHeader) || url.searchParams.get('token') || '');
    const providedBuf = Buffer.from(provided, 'utf8');
    const expectedBuf = Buffer.from(cleanToken, 'utf8');
    if (providedBuf.length !== expectedBuf.length) return false;
    return timingSafeEqual(providedBuf, expectedBuf);
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    if (req.method !== 'GET' && !authorized(req, url)) {
      res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/preload.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(preloadJs);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/') {
      const current = (await getStatus?.()) || {};
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderAuxPaneHtml({ version, language: current.language || 'zh-CN' }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/status') {
      if (!authorized(req, url)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      const current = (await getStatus?.()) || { healthy: false, enabled: true, language: 'zh-CN' };
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ version, ...current }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/kit-status') {
      if (!authorized(req, url)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      const kit = (await getKitStatus?.()) || { gateway: { online: false, port: 51000 }, proxy: { online: false, port: 50999 }, patchLockActive: false };
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(kit));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/kit/models') {
      if (!authorized(req, url)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      if (listKitModels) {
        const models = await listKitModels();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, models }));
      } else {
        const payload = listCustomModelsWithUsage({ dataDir: kitDataDir, appDataDir, env });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, models: payload.models, ledgerPresent: payload.ledgerPresent }));
      }
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/kit/models') {
      try {
        const body = await readJsonBody(req, 16384);
        const model = saveKitModel ? await saveKitModel(body) : upsertCustomModel(body, { dataDir: kitDataDir, env });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, model }));
      } catch (error) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: error.message }));
      }
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/kit/models/test') {
      try {
        const body = await readJsonBody(req, 16384);
        const result = testKitModel ? await testKitModel(body) : await testCustomModel(body, { dataDir: kitDataDir, env });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(result));
      } catch (error) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: error.message }));
      }
      return;
    }
    if (req.method === 'DELETE' && url.pathname.startsWith('/api/kit/models/')) {
      const modelId = decodeURIComponent(url.pathname.slice('/api/kit/models/'.length));
      const result = deleteKitModel ? await deleteKitModel(modelId) : deleteCustomModel(modelId, { dataDir: kitDataDir, env });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(result));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/kit/addon-settings') {
      if (!authorized(req, url)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      const data = readKitAddonSettings ? await readKitAddonSettings() : readAddonSettingsState({ env });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/kit/addon-settings') {
      try {
        const body = await readJsonBody(req, 32768);
        const result = saveKitAddonSettings ? await saveKitAddonSettings(body) : saveAddonSettings(body, { env });
        const status = result?.status || (result?.ok ? 200 : 400);
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(result));
      } catch (error) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: error.message }));
      }
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/kit/accounts') {
      if (!authorized(req, url)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      const data = getKitAccounts ? await getKitAccounts() : await getKitAccountsQuota({ dataDir: kitDataDir, env });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/kit/service') {
      try {
        const body = await readJsonBody(req, 4096);
        const service = validateServiceName(body?.service);
        const action = validateServiceAction(body?.action);
        const result = onControlKitService
          ? await onControlKitService({ service, action })
          : await controlKitService({ service, action, env });
        res.writeHead(result?.ok === false ? 500 : 200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ service, action, ...result }));
      } catch (error) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: error.message }));
      }
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/kit/logs') {
      if (!authorized(req, url)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      try {
        const service = validateServiceName(url.searchParams.get('service') || 'gateway');
        const lines = Math.min(200, Math.max(1, Number.parseInt(url.searchParams.get('lines') || '40', 10) || 40));
        const result = getKitLogs
          ? await getKitLogs({ service, lines })
          : readServiceLogTail(service, { lines, env });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(result));
      } catch (error) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: error.message }));
      }
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/update/status') {
      if (!authorized(req, url)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      try {
        const status = (await onUpdateStatus?.()) || { status: 'idle' };
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(status));
      } catch (error) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: error.message }));
      }
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/update/check') {
      try {
        const result = (await onCheckUpdate?.()) || { status: 'error' };
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(result));
      } catch (error) {
        if (error?.code === 'RATE_LIMITED') {
          res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, status: 'rate-limited', code: 'RATE_LIMITED', error: error.message }));
          return;
        }
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: error.message }));
      }
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/update/install') {
      try {
        const body = await readJsonBody(req);
        const result = await onInstallUpdate?.({ version: body?.version });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(result || { status: 'preparing' }));
      } catch (error) {
        if (error?.code === 'VERSION_CHANGED' && error.latestRelease) {
          res.writeHead(409, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, status: 'failed', code: 'VERSION_CHANGED', latest: error.latestRelease, error: error.message }));
          return;
        }
        if (error?.code === 'RATE_LIMITED') {
          res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, status: 'rate-limited', code: 'RATE_LIMITED', error: error.message }));
          return;
        }
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: error.message }));
      }
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/settings') {
      try {
        const body = await readJsonBody(req);
        const entries = body && typeof body === 'object' && !Array.isArray(body) ? Object.entries(body) : [];
        if (!entries.length || entries.some(([key, value]) =>
          (key !== 'enabled' && key !== 'macAutoRelaunch') || typeof value !== 'boolean')) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'invalid settings patch' }));
          return;
        }
        const saved = await onSetSettings?.(body);
        const applied = Object.fromEntries(entries.map(([key, value]) => [key, saved?.[key] ?? value]));
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, ...applied }));
      } catch (error) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: error.message }));
      }
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/relaunch') {
      try {
        const result = await onRelaunch?.();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, ...result }));
      } catch (error) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: error.message }));
      }
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      resolve(() => new Promise(done => server.close(() => done())));
    });
  });
}
