// >>> rust-anything: design-tokens-rs is on. `rust-anything disable ../../../rust/design-tokens-rs` removes this block.
// @ts-ignore
const __rustAnything_design_tokens_rs = ((p) => p && p.env.RUST_ANYTHING_MODE !== 'old' && p.env.RUST_ANYTHING_UNIT_DESIGN_TOKENS !== 'original' && (() => { try { const m = p.getBuiltinModule('node:module'); const at = p.getBuiltinModule('node:path').join(import.meta.dirname, "../../../rust/design-tokens-rs/index.cjs"); return m.createRequire(at)(at) } catch (e) { if (p.env.RUST_ANYTHING_MODE === 'new') throw e } })())(globalThis.process)
// @ts-ignore
if (__rustAnything_design_tokens_rs) { renderDesignTokensCss = __rustAnything_design_tokens_rs.renderDesignTokensCss }
// <<< rust-anything: design-tokens-rs
export const AGY_KIT_TOKENS = Object.freeze({
  dark: Object.freeze({
    bg: '#07090e',
    bgElevated: '#0f1420',
    surface: 'rgba(255, 255, 255, 0.03)',
    surfaceHover: 'rgba(255, 255, 255, 0.055)',
    surface2: 'rgba(255, 255, 255, 0.07)',
    surface3: 'rgba(255, 255, 255, 0.11)',
    border: 'rgba(212, 175, 55, 0.13)',
    borderStrong: 'rgba(212, 175, 55, 0.24)',
    borderControl: 'rgba(148, 163, 184, 0.65)',
    borderFocus: 'rgba(34, 211, 238, 0.55)',
    focusRing: '#22d3ee',
    focusRingSoft: 'rgba(34, 211, 238, 0.28)',
    text: '#f1f5f9',
    textSecondary: '#b8c4d4',
    textMuted: '#94a3b8',
    accent: '#22d3ee',
    accentHover: '#67e8f9',
    accentDim: 'rgba(34, 211, 238, 0.14)',
    accentGlow: 'rgba(34, 211, 238, 0.18)',
    accentText: '#22d3ee',
    accentSolid: '#22d3ee',
    accentSolidHover: '#67e8f9',
    onAccent: '#06222a',
    submitInk: '#042f36',
    redSolidOn: '#3a1011',
    inputBg: '#111115',
    popover: '#1a1a20',
    popoverHover: '#26262e',
    selectBg: '#16161d',
    selectHoverBg: '#1d1d27',
    selectOptgroupBg: '#111119',
    selectOptionHoverBg: '#1f2937',
    selectActiveBg: '#164e63',
    selectText: '#fafafa',
    gold: '#d4af37',
    goldHover: '#fde68a',
    goldDim: 'rgba(212, 175, 55, 0.14)',
    success: '#10b981',
    successDim: 'rgba(16, 185, 129, 0.12)',
    warning: '#f59e0b',
    warningDim: 'rgba(245, 158, 11, 0.12)',
    danger: '#f87171',
    dangerDim: 'rgba(248, 113, 113, 0.12)',
    info: '#38bdf8',
    shadow: '0 1px 3px rgba(0, 0, 0, 0.5)',
    shadowLg: '0 16px 48px rgba(0, 0, 0, 0.65)',
  }),
  light: Object.freeze({
    bg: '#f6f8fb',
    bgElevated: '#ffffff',
    surface: '#ffffff',
    surfaceHover: 'rgba(15, 23, 42, 0.035)',
    surface2: 'rgba(15, 23, 42, 0.06)',
    surface3: 'rgba(15, 23, 42, 0.1)',
    border: 'rgba(15, 23, 42, 0.09)',
    borderStrong: 'rgba(15, 23, 42, 0.15)',
    borderControl: 'rgba(15, 23, 42, 0.5)',
    borderFocus: 'rgba(8, 145, 178, 0.5)',
    focusRing: '#0891b2',
    focusRingSoft: 'rgba(8, 145, 178, 0.25)',
    text: '#0f172a',
    textSecondary: '#334155',
    textMuted: '#4a586e',
    accent: '#0891b2',
    accentHover: '#0e7490',
    accentDim: 'rgba(8, 145, 178, 0.1)',
    accentGlow: 'rgba(8, 145, 178, 0.15)',
    accentText: '#0b6478',
    accentSolid: '#0e7490',
    accentSolidHover: '#0b6a84',
    onAccent: '#ffffff',
    submitInk: '#ffffff',
    redSolidOn: '#ffffff',
    inputBg: '#ffffff',
    popover: '#ffffff',
    popoverHover: '#eef2f7',
    selectBg: '#ffffff',
    selectHoverBg: '#f1f5f9',
    selectOptgroupBg: '#f8fafc',
    selectOptionHoverBg: '#e2e8f0',
    selectActiveBg: '#e0f2fe',
    selectText: '#0f172a',
    gold: '#b8902e',
    goldHover: '#927020',
    goldDim: 'rgba(184, 144, 46, 0.12)',
    success: '#047857',
    successDim: 'rgba(5, 150, 105, 0.1)',
    warning: '#a34b08',
    warningDim: 'rgba(217, 119, 6, 0.1)',
    danger: '#b91c1c',
    dangerDim: 'rgba(220, 38, 38, 0.1)',
    info: '#075985',
    shadow: '0 1px 3px rgba(15, 23, 42, 0.08)',
    shadowLg: '0 16px 40px rgba(15, 23, 42, 0.14)',
  }),
  shared: Object.freeze({
    radius: '10px',
    radiusSm: '6px',
    radiusLg: '14px',
    fontSans: "'Inter', -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif",
    fontMono: "'SF Mono', 'Cascadia Code', 'Fira Code', ui-monospace, Consolas, monospace",
    transitionFast: '150ms cubic-bezier(0.4, 0, 0.2, 1)',
    transitionBase: '200ms cubic-bezier(0.16, 1, 0.3, 1)',
    transitionDashboard: '180ms cubic-bezier(0.4, 0, 0.2, 1)',
    transitionSlow: '280ms cubic-bezier(0.16, 1, 0.3, 1)',
  }),
});

function formatTokenVars(prefix, entries) {
  return Object.entries(entries)
    .map(([k, v]) => `  --${prefix}-${k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}: ${v};`)
    .join('\n');
}

function pickPalette(source, includeSelectPopup) {
  const palette = { ...source };
  if (!includeSelectPopup) {
    delete palette.selectBg;
    delete palette.selectHoverBg;
    delete palette.selectOptgroupBg;
    delete palette.selectOptionHoverBg;
    delete palette.selectActiveBg;
    delete palette.selectText;
  }
  return palette;
}

export function renderDesignTokensCss({
  prefix = 'kit',
  selectorDark = ':root',
  selectorLight = '[data-theme="light"]',
  defaultScheme = 'dark',
  includeSelectPopup = true,
} = {}) {
  const dark = pickPalette(AGY_KIT_TOKENS.dark, includeSelectPopup);
  const light = pickPalette(AGY_KIT_TOKENS.light, includeSelectPopup);

  if (defaultScheme === 'light') {
    const blocks = [
      `${selectorLight || ':root'} {`,
      formatTokenVars(prefix, light),
      formatTokenVars(prefix, AGY_KIT_TOKENS.shared),
      '}',
    ];
    if (selectorDark) {
      if (selectorDark.startsWith('@media')) {
        blocks.push(`${selectorDark} {\n  :root {\n${formatTokenVars(prefix, dark).replace(/^/gm, '  ')}\n  }\n}`);
      } else {
        blocks.push(`${selectorDark} {`, formatTokenVars(prefix, dark), '}');
      }
    }
    return blocks.join('\n');
  }

  const blocks = [
    `${selectorDark} {`,
    formatTokenVars(prefix, dark),
    formatTokenVars(prefix, AGY_KIT_TOKENS.shared),
    '}',
  ];
  if (selectorLight) {
    blocks.push(`${selectorLight} {`, formatTokenVars(prefix, light), '}');
  }
  return blocks.join('\n');
}
