import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { AGY_KIT_TOKENS } from '../src/shared/src/design-tokens.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sharedSrc = join(root, 'src', 'shared', 'src');

function syncPreloadTokens() {
  const preloadPath = join(root, 'src', 'features', 'patcher', 'src', 'customPreload.ts');
  const current = readFileSync(preloadPath, 'utf8');
  const startMarker = '// @agy-kit/shared/tokens:start (synced from AGY_KIT_TOKENS by scripts/vendor-shared.mjs)';
  const endMarker = '// @agy-kit/shared/tokens:end';
  const startIdx = current.indexOf(startMarker);
  const endIdx = current.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) return;
  const d = AGY_KIT_TOKENS.dark;
  const keys = [
    ['bg', d.bg],
    ['surface', d.surface],
    ['surface2', d.surface2],
    ['border', d.border],
    ['borderStrong', d.borderStrong],
    ['text', d.text],
    ['textMuted', d.textMuted],
    ['accent', d.accent],
    ['accentText', d.accentText],
    ['accentSolid', d.accentSolid],
    ['accentDim', d.accentDim],
    ['focusRingSoft', d.focusRingSoft],
    ['onAccent', d.onAccent],
    ['success', d.success],
    ['warning', d.warning],
    ['warningDim', d.warningDim],
    ['danger', d.danger],
    ['selectBg', d.selectBg],
    ['selectHoverBg', d.selectHoverBg],
    ['selectOptgroupBg', d.selectOptgroupBg],
    ['selectOptionHoverBg', d.selectOptionHoverBg],
    ['selectActiveBg', d.selectActiveBg],
    ['selectText', d.selectText],
    ['fontSans', AGY_KIT_TOKENS.shared.fontSans],
  ];
  const eol = current.includes('\r\n') ? '\r\n' : '\n';
  const body = [
    startMarker,
    'const KIT_DARK_TOKENS = {',
    ...keys.map(([k, v]) => `  ${k}: ${JSON.stringify(v)},`),
    '} as const;',
    endMarker,
  ].join(eol);
  const next = current.slice(0, startIdx) + body + current.slice(endIdx + endMarker.length);
  if (next !== current) {
    writeFileSync(preloadPath, next, 'utf8');
  }
}

syncPreloadTokens();

async function bundle(entry, outfile, platform, format) {
  mkdirSync(dirname(outfile), { recursive: true });
  await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform,
    format,
    target: 'es2022',
    external: platform === 'node' ? ['node:*'] : [],
    define: format === 'cjs' ? { 'import.meta.url': '__filename' } : {},
    logLevel: 'warning',
  });

  const depth = relative(root, dirname(outfile)).split(/[\\/]+/).filter(Boolean).length;
  const ups = '../'.repeat(depth);
  const text = readFileSync(outfile, 'utf8');
  let fixed = text.replace(/(?:\.\.\/)+(?:rust|native)\/([a-z0-9-]+-rs\/index\.cjs|load-native\.cjs)/g, `${ups}native/$1`);
  if (format === 'cjs') {
    fixed = fixed.replace(/\bimport_meta\d*\.dirname\b/g, '__dirname');
  }
  if (fixed !== text) {
    writeFileSync(outfile, fixed, 'utf8');
  }
}

await bundle(join(sharedSrc, 'index.mjs'), join(root, 'src', 'features', 'patcher', 'dist', 'shared.js'), 'node', 'cjs');
await bundle(join(sharedSrc, 'pure.mjs'), join(root, 'src', 'features', 'plugin', 'lib', '_shared', 'pure.mjs'), 'neutral', 'esm');
await bundle(join(sharedSrc, 'index.mjs'), join(root, 'src', 'features', 'plugin', 'lib', '_shared', 'node.mjs'), 'node', 'esm');
console.log('Vendored @agy-kit/shared into patcher/dist and plugin/lib/_shared');
