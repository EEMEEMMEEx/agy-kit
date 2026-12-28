#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function collectTests(relDir) {
  const fullDir = path.join(ROOT, relDir);
  if (!fs.existsSync(fullDir)) return [];
  const results = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, entry);
      const stat = fs.lstatSync(full);
      if (stat.isDirectory()) walk(full);
      else if (stat.isFile() && /\.test\.mjs$/.test(entry)) results.push(path.relative(ROOT, full));
    }
  };
  walk(fullDir);
  return results;
}

const SUITES = {
  characterization: () => ({ cmd: process.execPath, args: ['--test', ...collectTests('tests/characterization')] }),
  core: () => ({ cmd: process.execPath, args: ['--test', ...collectTests('tests/unit/core')] }),
  features: () => ({ cmd: process.execPath, args: ['--test', ...collectTests('tests/unit/features')] }),
  cliUnit: () => ({ cmd: process.execPath, args: ['--test', ...collectTests('tests/unit/cli')] }),
  safety: () => ({ cmd: process.execPath, args: ['--test', ...collectTests('tests/safety')] }),
  integration: () => ({ cmd: process.execPath, args: ['--test', ...collectTests('tests/integration')] }),
  shared: () => ({ cmd: process.execPath, args: ['--test', ...collectTests('src/shared/tests')] }),
  cli: () => ({ cmd: process.execPath, args: ['--test', ...collectTests('tests/unit/cli')] }),
  plugin: () => ({ cmd: process.execPath, args: ['--test', ...collectTests('src/features/plugin/tests')] }),
  patcher: () => ({ cmd: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: ['run', 'test:patcher'] }),
  gateway: () => ({ cmd: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: ['run', 'test:gateway'] }),
  ui: () => ({
    cmd: process.execPath,
    args: [
      '--test',
      'tests/e2e/dashboard.playwright.test.mjs',
      'tests/e2e/sidecar.playwright.test.mjs',
      'tests/e2e/settings.playwright.test.mjs',
      'tests/e2e/panels.playwright.test.mjs',
    ],
  }),
  a11y: () => ({ cmd: process.execPath, args: ['--test', 'tests/e2e/a11y.playwright.test.mjs'] }),
};

const GROUPS = {
  v2: ['characterization', 'core', 'features', 'cliUnit', 'safety', 'integration'],
  default: ['characterization', 'core', 'features', 'cliUnit', 'safety', 'integration', 'shared', 'cli'],
  all: ['characterization', 'core', 'features', 'cliUnit', 'safety', 'integration', 'shared', 'cli', 'plugin', 'patcher', 'gateway', 'ui', 'a11y'],
  ui: ['ui', 'a11y'],
};

const argv = process.argv.slice(2);
if (argv.includes('--list')) {
  console.log(JSON.stringify({ suites: Object.keys(SUITES), groups: GROUPS }, null, 2));
  process.exit(0);
}

let suiteName = 'default';
const suiteIdx = argv.indexOf('--suite');
if (suiteIdx >= 0 && argv[suiteIdx + 1]) suiteName = argv[suiteIdx + 1];

const names = GROUPS[suiteName] || (SUITES[suiteName] ? [suiteName] : null);
if (!names) {
  console.error(`Unknown suite "${suiteName}". Use --list to inspect available suites.`);
  process.exit(1);
}

for (const name of names) {
  const { cmd, args } = SUITES[name]();
  if (args[0] === '--test' && args.length === 1) continue;
  console.log(`[tests/run] ${name}`);
  const res = spawnSync(cmd, args, {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32' && cmd.endsWith('.cmd'),
  });
  if (res.status !== 0) {
    process.exit(res.status || 1);
  }
}
