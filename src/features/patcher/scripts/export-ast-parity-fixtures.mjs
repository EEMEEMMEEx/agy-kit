#!/usr/bin/env node
// Offline AST fixture exporter for ADR-006 (rust/research/ast-spike.md).
// Captures deterministic golden inputs and planRuntimePatch() outputs under
// rust/research/ast-fixtures/ with a SHA-256 manifest so Rust ast-check
// (default and --features ast-oxc) can be verified without touching
// runtime-patch.mjs (S3).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { planRuntimePatch } from './runtime-patch.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const DEFAULT_OUT = path.join(REPO_ROOT, 'native', 'research', 'ast-fixtures');
const SHARED_FIXTURE_TS = path.join(
  REPO_ROOT,
  'src',
  'features',
  'patcher',
  'src',
  '__tests__',
  'fixtures',
  'shared-ls-runtime.ts',
);

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

function loadSharedLsFixtures() {
  const source = fs.readFileSync(SHARED_FIXTURE_TS, 'utf8');
  const tree = ts.createSourceFile(SHARED_FIXTURE_TS, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const out = {};
  for (const stmt of tree.statements) {
    if (
      ts.isVariableStatement(stmt) &&
      stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.initializer && ts.isNoSubstitutionTemplateLiteral(decl.initializer)) {
          out[decl.name.text] = decl.initializer.text;
        }
      }
    }
  }
  for (const key of [
    'sharedLsDefaults',
    'sharedLsServer',
    'httpPortSharedLsDefaults',
    'httpPortSharedLsServer',
    'legacySharedLsDefaults',
    'legacySharedLsServer',
  ]) {
    if (typeof out[key] !== 'string') {
      throw new Error(`Missing exported template fixture '${key}' in ${SHARED_FIXTURE_TS}`);
    }
  }
  return out;
}

const PRELOAD_VENDOR =
  "const electron_1 = require('electron');\n" +
  "const storageAPI = { getItems: () => electron_1.ipcRenderer.invoke('storage:get-items') };\n" +
  "electron_1.contextBridge.exposeInMainWorld('nativeStorage', storageAPI);\n" +
  "electron_1.contextBridge.exposeInMainWorld('wsl', { getState: () => electron_1.ipcRenderer.invoke('wsl:get-state') });\n";

const MAIN_VENDOR =
  "const electron_1 = require('electron');\n" +
  "const hostBridge = require('./hostBridgeServer');\n" +
  "electron_1.app.whenReady().then(async () => { await hostBridge.start(); });\n";

const INLINE_SERVER =
  "exports.startLanguageServer = startLanguageServer;\n" +
  "function startLanguageServer(port, csrf, options = {}) {\n" +
  "  const { headless, hostBridgeUrl, hostBridgeToken, wsl } = options;\n" +
  "  return new Promise((resolve) => {\n" +
  "    record('vendor-start');\n" +
  "    const args = ['--standalone', '--https_server_port', String(port), '--csrf_token', csrf,\n" +
  "      '--api_server_url', 'https://generativelanguage.googleapis.com',\n" +
  "      '--cloud_code_endpoint', 'https://daily-cloudcode-pa.googleapis.com', '--enable_sidecars'];\n" +
  "    if (hostBridgeUrl && hostBridgeToken) args.push('--host_bridge_url=' + hostBridgeUrl, '--host_bridge_token=' + hostBridgeToken);\n" +
  "    if (headless) args.push('--headless');\n" +
  "    if (wsl) args.push('--wsl-distro=' + wsl.distro, '--exit_on_stdin_close');\n" +
  "    resolve({ args, wsl });\n" +
  "  });\n" +
  "}\n" +
  "exports.setupLocalCertTrust = () => 'vendor certificate policy';\n";

const CUSTOM_PRELOAD_STUB =
  "\"use strict\";\n" +
  "const electron_1 = require('electron');\n" +
  "window.addEventListener('DOMContentLoaded', () => electron_1.ipcRenderer.invoke('models:get-custom-models'));\n";

const CONTEXT_PRELOAD_STUB = '// context preload fixture\n';

function buildCases() {
  const {
    sharedLsDefaults,
    sharedLsServer,
    httpPortSharedLsDefaults,
    httpPortSharedLsServer,
    legacySharedLsDefaults,
    legacySharedLsServer,
  } = loadSharedLsFixtures();

  const base = (overrides = {}) => ({
    'dist/main.js': MAIN_VENDOR,
    'dist/preload.js': PRELOAD_VENDOR,
    'dist/languageServer.js': INLINE_SERVER,
    ...overrides,
  });

  // Generate an authentic already-patched runtime snapshot from planRuntimePatch()
  const cleanInline = base();
  const patchedInlinePlan = planRuntimePatch(
    (name) => {
      if (!(name in cleanInline)) throw new Error(`ENOENT: ${name}`);
      return Buffer.from(cleanInline[name], 'utf8');
    },
    (name) => Buffer.from(name === 'customPreload.js' ? CUSTOM_PRELOAD_STUB : CONTEXT_PRELOAD_STUB, 'utf8'),
  );
  const alreadyPatchedFiles = Object.fromEntries(
    [...patchedInlinePlan.entries()].map(([k, v]) => [k, v.toString('utf8')]),
  );

  const inlineAnchors = {
    startLanguageServerCount: 1,
    literalArgsArray: true,
    baseLsArgs: false,
    httpServerPort: false,
    httpsServerPort: true,
    csrfToken: true,
    apiServerUrl: true,
    cloudCodeEndpoint: true,
    hasLsDefaultsFile: false,
  };
  const legacySharedAnchors = {
    startLanguageServerCount: 1,
    literalArgsArray: true,
    baseLsArgs: true,
    httpServerPort: false,
    httpsServerPort: true,
    csrfToken: true,
    apiServerUrl: true,
    cloudCodeEndpoint: true,
    hasLsDefaultsFile: true,
  };
  const httpPortSharedAnchors = {
    ...legacySharedAnchors,
    httpServerPort: true,
  };

  return [
    // --- Accepted layouts ---
    {
      id: '2.17-inline-endpoints',
      files: base(),
      expectOk: true,
      mode: 'inline-endpoints',
      anchors: inlineAnchors,
    },
    {
      id: '2.17-inline-with-inference',
      files: base({
        'dist/languageServer.js': INLINE_SERVER.replace(
          "'--standalone'",
          "'--inference_api_server_url', 'https://inference.vendor.example'",
        ),
      }),
      expectOk: true,
      mode: 'inline-endpoints',
      anchors: inlineAnchors,
    },
    {
      id: '2.17-legacy-headless',
      files: base({
        'dist/languageServer.js': INLINE_SERVER.replace('options = {}', 'headless').replace(
          'const { headless, hostBridgeUrl, hostBridgeToken, wsl } = options;',
          'const hostBridgeUrl = undefined, hostBridgeToken = undefined, wsl = undefined;',
        ),
      }),
      expectOk: true,
      mode: 'inline-endpoints',
      anchors: inlineAnchors,
    },
    {
      id: '2.17-comment-mentions-allowed',
      files: base({
        'dist/main.js':
          "// Historical note: require('./proxy') and webRequest.onBeforeRequest() are disallowed in code.\n" +
          "/* antigravity-model-patch comment without exact marker */\n" +
          MAIN_VENDOR,
      }),
      expectOk: true,
      mode: 'inline-endpoints',
      anchors: inlineAnchors,
    },
    {
      id: '2.32-shared-ls-defaults-legacy',
      files: base({
        'dist/languageServer.js': legacySharedLsServer,
        'dist/lsDefaults.js': legacySharedLsDefaults,
      }),
      expectOk: true,
      mode: 'shared-ls-defaults-legacy',
      anchors: legacySharedAnchors,
    },
    {
      id: '2.35-shared-ls-defaults-csrf',
      files: base({
        'dist/languageServer.js': sharedLsServer,
        'dist/lsDefaults.js': sharedLsDefaults,
      }),
      expectOk: true,
      mode: 'shared-ls-defaults-csrf',
      anchors: legacySharedAnchors,
    },
    {
      id: '2.40-shared-ls-defaults-http-port',
      files: base({
        'dist/languageServer.js': httpPortSharedLsServer,
        'dist/lsDefaults.js': httpPortSharedLsDefaults,
      }),
      expectOk: true,
      mode: 'shared-ls-defaults-http-port',
      anchors: httpPortSharedAnchors,
    },

    // --- Refused: already patched & conflicts ---
    { id: 'already-patched-refused', files: alreadyPatchedFiles, expectOk: false },
    {
      id: 'broken-anchors-refused',
      files: base({ 'dist/languageServer.js': '// unrecognized upstream startup layout\n' }),
      expectOk: false,
    },
    {
      id: 'conflict-require-proxy-refused',
      files: base({ 'dist/main.js': "require('./proxy');\n" + MAIN_VENDOR }),
      expectOk: false,
    },
    {
      id: 'conflict-require-model-patch-refused',
      files: base({ 'dist/main.js': "require('./modelPatch/desktop').install();\n" + MAIN_VENDOR }),
      expectOk: false,
    },
    {
      id: 'conflict-on-before-request-refused',
      files: base({
        'dist/main.js': 'session.defaultSession.webRequest.onBeforeRequest(() => {});\n' + MAIN_VENDOR,
      }),
      expectOk: false,
    },
    {
      id: 'conflict-on-before-request-bracket-refused',
      files: base({
        'dist/main.js': "session.defaultSession.webRequest['onBeforeRequest'](() => {});\n" + MAIN_VENDOR,
      }),
      expectOk: false,
    },

    // --- Refused: syntax & dist/main.js ---
    {
      id: 'invalid-js-preload-refused',
      files: base({ 'dist/preload.js': 'const = ;\n' }),
      expectOk: false,
    },
    {
      id: 'main-missing-when-ready-refused',
      files: base({ 'dist/main.js': "require('electron');\n" }),
      expectOk: false,
    },
    {
      id: 'main-duplicate-when-ready-refused',
      files: base({ 'dist/main.js': MAIN_VENDOR + '\nelectron_1.app.whenReady();\n' }),
      expectOk: false,
    },
    {
      id: 'main-nested-when-ready-refused',
      files: base({ 'dist/main.js': "const e = require('electron'); (() => e.app.whenReady())();\n" }),
      expectOk: false,
    },

    // --- Refused: inline languageServer.js ---
    {
      id: 'server-missing-fn-refused',
      files: base({ 'dist/languageServer.js': 'exports.start = () => {};\n' }),
      expectOk: false,
    },
    {
      id: 'server-duplicate-fn-refused',
      files: base({ 'dist/languageServer.js': INLINE_SERVER + '\nfunction startLanguageServer() {}\n' }),
      expectOk: false,
    },
    {
      id: 'server-unknown-signature-refused',
      files: base({ 'dist/languageServer.js': INLINE_SERVER.replace('options = {}', 'config = {}') }),
      expectOk: false,
    },
    {
      id: 'server-missing-endpoint-refused',
      files: base({ 'dist/languageServer.js': INLINE_SERVER.replace('--api_server_url', '--renamed_url') }),
      expectOk: false,
    },
    {
      id: 'server-duplicate-endpoint-refused',
      files: base({
        'dist/languageServer.js': INLINE_SERVER.replace(
          "'--standalone'",
          "'--api_server_url', 'https://duplicate.example'",
        ),
      }),
      expectOk: false,
    },
    {
      id: 'server-later-endpoint-override-refused',
      files: base({
        'dist/languageServer.js': INLINE_SERVER.replace(
          'resolve({ args, wsl });',
          "args.push('--api_server_url', 'https://later.example'); resolve({ args, wsl });",
        ),
      }),
      expectOk: false,
    },
    {
      id: 'server-spread-in-inline-refused',
      files: base({ 'dist/languageServer.js': INLINE_SERVER.replace("'--standalone'", '...otherArgs') }),
      expectOk: false,
    },
    {
      id: 'server-nonliteral-endpoint-refused',
      files: base({
        'dist/languageServer.js': INLINE_SERVER.replace(
          "'https://generativelanguage.googleapis.com'",
          'getEndpoint()',
        ),
      }),
      expectOk: false,
    },
    {
      id: 'server-args-outside-promise-refused',
      files: base({
        'dist/languageServer.js': INLINE_SERVER.replace(
          "  return new Promise((resolve) => {\n    record('vendor-start');\n    const args = ['--standalone', '--https_server_port', String(port), '--csrf_token', csrf,\n      '--api_server_url', 'https://generativelanguage.googleapis.com',\n      '--cloud_code_endpoint', 'https://daily-cloudcode-pa.googleapis.com', '--enable_sidecars'];",
          "  const args = ['--standalone', '--https_server_port', String(port), '--csrf_token', csrf,\n    '--api_server_url', 'https://generativelanguage.googleapis.com',\n    '--cloud_code_endpoint', 'https://daily-cloudcode-pa.googleapis.com', '--enable_sidecars'];\n  return new Promise((resolve) => {\n    record('vendor-start');",
        ),
      }),
      expectOk: false,
    },

    // --- Refused: 2.40.1 shared-ls-defaults-http-port ---
    {
      id: '2.40-http-port-wrong-flag-refused',
      files: base({
        'dist/languageServer.js': httpPortSharedLsServer,
        'dist/lsDefaults.js': httpPortSharedLsDefaults.replace("'--http_server_port'", "'--api_server_url'"),
      }),
      expectOk: false,
    },
    {
      id: '2.40-http-port-no-string-refused',
      files: base({
        'dist/languageServer.js': httpPortSharedLsServer,
        'dist/lsDefaults.js': httpPortSharedLsDefaults.replace('String(opts.httpServerPort)', 'opts.httpServerPort'),
      }),
      expectOk: false,
    },
    {
      id: '2.40-http-port-wrong-opt-refused',
      files: base({
        'dist/languageServer.js': httpPortSharedLsServer,
        'dist/lsDefaults.js': httpPortSharedLsDefaults.replace(
          'String(opts.httpServerPort)',
          'String(opts.httpsServerPort)',
        ),
      }),
      expectOk: false,
    },
    {
      id: '2.40-http-port-nonempty-false-refused',
      files: base({
        'dist/languageServer.js': httpPortSharedLsServer,
        'dist/lsDefaults.js': httpPortSharedLsDefaults.replace(
          ': []),\n    ...(opts.csrfToken',
          ": ['--unexpected']),\n    ...(opts.csrfToken",
        ),
      }),
      expectOk: false,
    },
    {
      id: '2.40-http-port-duplicate-spread-refused',
      files: base({
        'dist/languageServer.js': httpPortSharedLsServer,
        'dist/lsDefaults.js': httpPortSharedLsDefaults.replace(
          "'--standalone'",
          "...(opts.httpServerPort !== undefined ? ['--http_server_port', String(opts.httpServerPort)] : []), '--standalone'",
        ),
      }),
      expectOk: false,
    },

    // --- Refused: 2.35 shared-ls-defaults-csrf ---
    {
      id: '2.35-wrong-helper-export-refused',
      files: base({
        'dist/languageServer.js': sharedLsServer,
        'dist/lsDefaults.js': sharedLsDefaults.replace('exports.baseLsArgs = baseLsArgs', 'exports.baseLsArgs = otherHelper'),
      }),
      expectOk: false,
    },
    {
      id: '2.35-async-helper-refused',
      files: base({
        'dist/languageServer.js': sharedLsServer,
        'dist/lsDefaults.js': sharedLsDefaults.replace('function baseLsArgs', 'async function baseLsArgs'),
      }),
      expectOk: false,
    },
    {
      id: '2.35-reassigned-endpoint-refused',
      files: base({
        'dist/languageServer.js': sharedLsServer,
        'dist/lsDefaults.js': sharedLsDefaults + '\nexports.LS_API_SERVER_URL = getEndpoint();\n',
      }),
      expectOk: false,
    },
    {
      id: '2.35-void-init-after-literal-refused',
      files: base({
        'dist/languageServer.js': sharedLsServer,
        'dist/lsDefaults.js': sharedLsDefaults + '\nexports.LS_API_SERVER_URL = void 0;\n',
      }),
      expectOk: false,
    },
    {
      id: '2.35-wrong-import-refused',
      files: base({
        'dist/languageServer.js': sharedLsServer.replace("require('./lsDefaults')", "require('./other')"),
        'dist/lsDefaults.js': sharedLsDefaults,
      }),
      expectOk: false,
    },
    {
      id: '2.35-missing-ls-defaults-refused',
      files: base({
        'dist/languageServer.js': sharedLsServer,
      }),
      expectOk: false,
    },
    {
      id: '2.35-later-endpoint-override-refused',
      files: base({
        'dist/languageServer.js': sharedLsServer.replace(
          "'--enable_sidecars'",
          "'--api_server_url', 'https://other.example'",
        ),
        'dist/lsDefaults.js': sharedLsDefaults,
      }),
      expectOk: false,
    },
    {
      id: '2.35-unknown-helper-spread-refused',
      files: base({
        'dist/languageServer.js': sharedLsServer,
        'dist/lsDefaults.js': sharedLsDefaults.replace("'--standalone'", '...otherArgs'),
      }),
      expectOk: false,
    },
    {
      id: '2.35-http-endpoint-refused',
      files: base({
        'dist/languageServer.js': sharedLsServer,
        'dist/lsDefaults.js': sharedLsDefaults.replace(
          'https://generativelanguage.googleapis.com',
          'http://other.example',
        ),
      }),
      expectOk: false,
    },
    {
      id: '2.35-unknown-inference-default-refused',
      files: base({
        'dist/languageServer.js': sharedLsServer,
        'dist/lsDefaults.js': sharedLsDefaults.replace(
          "'--standalone'",
          "'--inference_api_server_url', 'https://other.example'",
        ),
      }),
      expectOk: false,
    },

    // --- Refused: 2.32/2.33 shared-ls-defaults-legacy ---
    {
      id: '2.32-duplicate-csrf-flag-refused',
      files: base({
        'dist/languageServer.js': legacySharedLsServer,
        'dist/lsDefaults.js': legacySharedLsDefaults.replace("'--csrf_token'", "'--api_server_url'"),
      }),
      expectOk: false,
    },

    // --- Refused: sandboxed custom preload additions ---
    {
      id: 'custom-preload-fs-refused',
      files: base(),
      buildFiles: {
        'customPreload.js': "require('node:fs');\n",
        'contextUsagePreload.js': CONTEXT_PRELOAD_STUB,
      },
      expectOk: false,
    },
    {
      id: 'context-preload-expose-refused',
      files: base(),
      buildFiles: {
        'customPreload.js': CUSTOM_PRELOAD_STUB,
        'contextUsagePreload.js': "require('electron').contextBridge.exposeInMainWorld('nativeStorage', {});\n",
      },
      expectOk: false,
    },
    {
      id: 'context-preload-dynamic-import-refused',
      files: base(),
      buildFiles: {
        'customPreload.js': CUSTOM_PRELOAD_STUB,
        'contextUsagePreload.js': "import('./unvalidated.js');\n",
      },
      expectOk: false,
    },
  ];
}

export function exportAstFixtures(outDir = DEFAULT_OUT) {
  fs.mkdirSync(outDir, { recursive: true });
  const cases = buildCases();
  const manifest = [];
  const writtenFiles = new Set(['manifest.json']);
  for (const item of cases) {
    const readVendor = (name) => {
      if (!(name in item.files)) throw new Error(`ENOENT: ${name}`);
      return Buffer.from(item.files[name], 'utf8');
    };
    const buildFiles = item.buildFiles || {
      'customPreload.js': CUSTOM_PRELOAD_STUB,
      'contextUsagePreload.js': CONTEXT_PRELOAD_STUB,
    };
    const readAddon = (name) => {
      if (!(name in buildFiles)) throw new Error(`ENOENT: ${name}`);
      return Buffer.from(buildFiles[name], 'utf8');
    };
    let result;
    try {
      const plan = planRuntimePatch(readVendor, readAddon);
      const patched = {};
      for (const [k, v] of plan.entries()) {
        const buf = Buffer.isBuffer(v) ? v : Buffer.from(String(v), 'utf8');
        patched[k] = { sha256: sha256(buf), bytes: buf.length };
      }
      result = {
        ok: true,
        mode: item.mode,
        anchors: item.anchors,
        patched,
      };
    } catch (error) {
      result = {
        ok: false,
        code: error.code || 'ERROR',
        message: error.message,
      };
    }
    if (result.ok !== item.expectOk) {
      throw new Error(
        `Fixture '${item.id}' expectation mismatch: expected ok=${item.expectOk}, got ok=${result.ok} (${result.message || result.mode || ''})`,
      );
    }
    const inputs = item.buildFiles ? { ...item.files, ...item.buildFiles } : item.files;
    const fixture = { id: item.id, inputs, expected: result };
    const serialized = `${JSON.stringify(fixture, null, 2)}\n`;
    const file = path.join(outDir, `${item.id}.json`);
    fs.writeFileSync(file, serialized, 'utf8');
    writtenFiles.add(path.basename(file));
    manifest.push({
      id: item.id,
      file: path.basename(file),
      sha256: sha256(Buffer.from(serialized, 'utf8')),
      ok: result.ok,
      mode: result.mode ?? null,
    });
  }
  for (const existing of fs.readdirSync(outDir)) {
    if (existing.endsWith('.json') && !writtenFiles.has(existing)) {
      fs.unlinkSync(path.join(outDir, existing));
    }
  }
  fs.writeFileSync(
    path.join(outDir, 'manifest.json'),
    `${JSON.stringify({ schema: 1, fixtures: manifest }, null, 2)}\n`,
    'utf8',
  );
  return { outDir, count: manifest.length, manifest };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const res = exportAstFixtures();
  console.log(`Exported ${res.count} AST parity fixture(s) to ${res.outDir}`);
}
