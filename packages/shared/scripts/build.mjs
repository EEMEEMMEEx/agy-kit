import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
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
  await build({
    entryPoints: [join(src, file)],
    outfile: join(dist, 'cjs', `${out}.cjs`),
    bundle: true,
    format: 'cjs',
    platform: 'node',
    target: 'es2022',
    external: ['node:*'],
    define: { 'import.meta.url': '__filename' },
    logLevel: 'warning',
  });
}

cpSync(join(root, 'types'), join(dist, 'types'), { recursive: true });
writeFileSync(join(dist, 'tokens.css'), `${renderDesignTokensCss()}\n`);
console.log(`Built @agy-kit/shared: ${Object.keys(entries).length} entries (ESM + CJS), types, tokens.css`);
