import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { renderDesignTokensCss } from '../src/design-tokens.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'src');
const dist = join(root, 'dist');

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const entries = {
  index: 'index.mjs',
  pure: 'pure.mjs',
  version: 'version.mjs',
  tokens: 'tokens.mjs',
  schema: 'schema.mjs',
  providers: 'providers.mjs',
  'model-store': 'model-store.mjs',
  'addon-settings': 'addon-settings.mjs',
  'node/version': 'node/version.mjs',
  'node/paths': 'node/paths.mjs',
  'node/fs': 'node/fs.mjs',
  'node/model-store': 'node/model-store.mjs',
  'node/config-sync': 'node/config-sync.mjs',
};

for (const [out, file] of Object.entries(entries)) {
  const isNode = out === 'index' || out.startsWith('node/');
  await build({
    entryPoints: [join(src, file)],
    outfile: join(dist, 'esm', `${out}.mjs`),
    bundle: true,
    format: 'esm',
    platform: isNode ? 'node' : 'neutral',
    target: 'es2022',
    external: isNode ? ['node:*'] : [],
    logLevel: 'warning',
  });
  const cjsOut = join(dist, 'cjs', `${out}.cjs`);
  await build({
    entryPoints: [join(src, file)],
    outfile: cjsOut,
    bundle: true,
    format: 'cjs',
    platform: 'node',
    target: 'es2022',
    external: ['node:*'],
    define: { 'import.meta.url': '__filename' },
    logLevel: 'warning',
  });

  // The bridge blocks use a path relative to their source file. Bundling moves them
  // deeper (and turns `import.meta.dirname` into an empty CJS shim), so repoint every
  // Rust module path at the repository root and restore a real dirname in CJS.
  const ups = '../'.repeat(4 + (out.startsWith('node/') ? 1 : 0));
  for (const target of [join(dist, 'esm', `${out}.mjs`), cjsOut]) {
    const text = readFileSync(target, 'utf8');
    const fixed = text
      .replace(/(?:\.\.\/)+(?:rust|native)\//g, `${ups}native/`)
      .replace(/\bimport_meta\d*\.dirname\b/g, '__dirname');
    if (fixed !== text) writeFileSync(target, fixed);
  }
}

cpSync(join(root, 'types'), join(dist, 'types'), { recursive: true });
writeFileSync(join(dist, 'tokens.css'), `${renderDesignTokensCss()}\n`);
console.log(`Built @agy-kit/shared: ${Object.keys(entries).length} entries (ESM + CJS), types, tokens.css`);
