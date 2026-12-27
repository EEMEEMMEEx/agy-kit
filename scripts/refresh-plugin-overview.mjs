import { existsSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizePluginReadme, sha256, sourceVersion } from '../src/features/plugin/lib/package.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(repoRoot, 'packages', 'plugin');
const args = process.argv.slice(2);
const homeIndex = args.indexOf('--home');
const home = homeIndex >= 0 && args[homeIndex + 1] ? resolve(args[homeIndex + 1]) : homedir();
const installed = join(home, '.gemini', 'config', 'plugins', 'agy-powertools');
const installedJson = join(installed, 'plugin.json');
if (!existsSync(installedJson)) process.exit(0);
const pluginJson = JSON.parse(readFileSync(installedJson, 'utf8'));
if (pluginJson?.name !== 'agy-powertools') process.exit(0);
const version = sourceVersion(source);
if (pluginJson.version !== version) process.exit(0);

const outputs = new Map();
for (const name of ['README.md', 'README_EN.md']) {
  const template = join(source, name);
  if (!existsSync(template)) continue;
  outputs.set(name, sanitizePluginReadme(readFileSync(template, 'utf8'), version));
}
if (!outputs.size) process.exit(0);

const receiptPath = join(installed, '.agy-install.json');
if (existsSync(receiptPath)) {
  let receipt;
  try { receipt = JSON.parse(readFileSync(receiptPath, 'utf8')); } catch { receipt = null; }
  if (receipt && Array.isArray(receipt.files)) {
    let changed = false;
    for (const file of receipt.files) {
      const text = outputs.get(file.path);
      if (typeof text !== 'string') continue;
      const hash = sha256(Buffer.from(text, 'utf8'));
      if (file.sha256 !== hash) { file.sha256 = hash; changed = true; }
    }
    if (changed) outputs.set('.agy-install.json', `${JSON.stringify(receipt, null, 2)}\n`);
  }
}

const staged = [];
for (const [name, text] of outputs) {
  const target = join(installed, name);
  const tmp = `${target}.agy-overview-${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode: 0o644 });
  staged.push({ target, tmp, previous: existsSync(target) ? readFileSync(target) : null });
}
const applied = [];
try {
  for (const item of staged) {
    renameSync(item.tmp, item.target);
    applied.push(item);
  }
} catch (error) {
  for (const item of staged) { try { unlinkSync(item.tmp); } catch {} }
  for (const item of applied.reverse()) {
    if (item.previous) writeFileSync(item.target, item.previous);
    else { try { unlinkSync(item.target); } catch {} }
  }
  throw error;
}
