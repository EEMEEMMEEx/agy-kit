#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const candidateClis = [
  path.join(root, 'gateway', 'dist', 'cli.js'),
  path.resolve(root, '..', 'gateway', 'dist', 'cli.js'),
];
const cli = candidateClis.find((candidate) => fs.existsSync(candidate)) || candidateClis[1];
const rustBinName = process.platform === 'win32' ? 'agy-gateway.exe' : 'agy-gateway';
const candidateRustBins = [
  path.resolve(root, '..', '..', '..', 'native', 'gateway', 'target', 'release', rustBinName),
  path.resolve(root, 'gateway', 'bin', rustBinName),
];
const rustBin = process.env.AGY_USE_NODE_GATEWAY === '1'
  ? null
  : candidateRustBins.find((candidate) => fs.existsSync(candidate)) || null;
const [major, minor] = process.versions.node.split('.').map(Number);
if (rustBin) {
  const child = spawn(rustBin, process.argv.slice(2), {
    cwd: root,
    stdio: 'inherit',
    windowsHide: true,
    env: { ...process.env, AG_GATEWAY_NODE_CLI: cli },
  });
  child.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
  child.on('exit', (code) => { process.exitCode = code ?? 1; });
  process.on('SIGINT', () => child.kill('SIGINT'));
  process.on('SIGTERM', () => child.kill('SIGTERM'));
} else if (major < 22 || (major === 22 && minor < 13)) {
  console.error('The gateway requires Node.js 22.13 or later (native SQLite).');
  process.exitCode = 1;
} else if (!fs.existsSync(cli)) {
  console.error('Build the optional gateway first:\n  npm run gateway:install\n  npm run gateway:build');
  process.exitCode = 1;
} else {
  const child = spawn(process.execPath, [cli, ...process.argv.slice(2)], { cwd: root, stdio: 'inherit', windowsHide: true });
  child.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
  child.on('exit', (code) => { process.exitCode = code ?? 1; });
  process.on('SIGINT', () => child.kill('SIGINT'));
  process.on('SIGTERM', () => child.kill('SIGTERM'));
}
