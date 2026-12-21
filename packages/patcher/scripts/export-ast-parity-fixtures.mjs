#!/usr/bin/env node
// Offline AST fixture exporter for ADR-006 (rust/research/ast-spike.md).
// Captures deterministic golden inputs and planRuntimePatch() outputs under
// rust/research/ast-fixtures/ with a SHA-256 manifest so a future oxc_parser
// port can be verified byte-for-byte without touching runtime-patch.mjs (S3).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { planRuntimePatch } from './runtime-patch.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DEFAULT_OUT = path.join(REPO_ROOT, 'rust', 'research', 'ast-fixtures');

const sha256 = (value) => crypto.createHash('sha256').update(value, 'utf8').digest('hex');

const PRELOAD_VENDOR =
  "const electron_1 = require('electron');\nelectron_1.contextBridge.exposeInMainWorld('wsl', { getState: () => electron_1.ipcRenderer.invoke('wsl:get-state') });\n";
const MAIN_VENDOR =
  "const electron_1 = require('electron');\nelectron_1.app.whenReady().then(async () => { /* vendor boot */ });\n";

const CASES = [
  {
    id: '2.17-inline-endpoints',
    files: {
      'dist/main.js': MAIN_VENDOR,
      'dist/preload.js': PRELOAD_VENDOR,
      'dist/languageServer.js':
        "function startLanguageServer(port, csrf, options = {}) {\n const { headless, wsl } = options;\n return new Promise((resolve, reject) => {\n const args = ['--https_server_port', String(port), '--api_server_url', 'https://generativelanguage.googleapis.com', '--cloud_code_endpoint', 'https://daily-cloudcode-pa.googleapis.com', '--enable_sidecars'];\n resolve({ port, args });\n });\n}\n",
    },
    expectOk: true,
  },
  {
    id: '2.35-shared-ls-defaults-csrf',
    files: {
      'dist/main.js': MAIN_VENDOR,
      'dist/preload.js': PRELOAD_VENDOR,
      'dist/languageServer.js':
        "const lsDefaults_1 = require('./lsDefaults');\nfunction startLanguageServer(port, csrf, options = {}) {\n const { headless, wsl } = options;\n return new Promise((resolve, reject) => {\n const args = lsDefaults_1.baseLsArgs({ ideVersion: '2.35.2', httpsServerPort: port, csrfToken: csrf });\n resolve({ port, args });\n });\n}\n",
      'dist/lsDefaults.js':
        "exports.API_SERVER_URL = 'https://generativelanguage.googleapis.com';\nexports.CLOUD_CODE_ENDPOINT = 'https://daily-cloudcode-pa.googleapis.com';\nfunction baseLsArgs(opts) {\n return ['--https_server_port', String(opts.httpsServerPort), ...(opts.csrfToken ? ['--csrf_token', opts.csrfToken] : []), '--api_server_url', exports.API_SERVER_URL, '--cloud_code_endpoint', exports.CLOUD_CODE_ENDPOINT];\n}\nexports.baseLsArgs = baseLsArgs;\n",
    },
    expectOk: true,
  },
  {
    id: 'broken-anchors-refused',
    files: {
      'dist/main.js': MAIN_VENDOR,
      'dist/preload.js': PRELOAD_VENDOR,
      'dist/languageServer.js': '// unrecognized upstream startup layout\n',
    },
    expectOk: false,
  },
];

export function exportAstFixtures(outDir = DEFAULT_OUT) {
  fs.mkdirSync(outDir, { recursive: true });
  const readAddon = (name) => Buffer.from(`// stub ${name}\n`, 'utf8');
  const manifest = [];
  for (const item of CASES) {
    const readVendor = (name) => {
      if (!(name in item.files)) throw new Error(`ENOENT: ${name}`);
      return Buffer.from(item.files[name], 'utf8');
    };
    let result;
    try {
      const plan = planRuntimePatch(readVendor, readAddon);
      const patched = {};
      for (const [k, v] of Object.entries(plan.patches || {})) {
        patched[k] = { sha256: sha256(String(v)), bytes: Buffer.byteLength(String(v), 'utf8') };
      }
      result = { ok: true, mode: plan.layout || 'recognized', patched };
    } catch (error) {
      result = { ok: false, code: error.code || 'ERROR', message: error.message };
    }
    const fixture = { id: item.id, inputs: item.files, expected: result };
    const serialized = `${JSON.stringify(fixture, null, 2)}\n`;
    const file = path.join(outDir, `${item.id}.json`);
    fs.writeFileSync(file, serialized, 'utf8');
    manifest.push({ id: item.id, file: path.basename(file), sha256: sha256(serialized), ok: result.ok });
  }
  fs.writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify({ schema: 1, fixtures: manifest }, null, 2)}\n`, 'utf8');
  return { outDir, count: manifest.length, manifest };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const res = exportAstFixtures();
  console.log(`Exported ${res.count} AST parity fixture(s) to ${res.outDir}`);
}
