#!/usr/bin/env node
// Patch a recognized standalone app without executing vendor code.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Script } from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as asar from '@electron/asar';
import { planRuntimePatch } from './runtime-patch.mjs';
import { compatibilityFor, formatCompatibility } from './compatibility.mjs';
import { readLedger, recordVerdict, summarizeSelfTest } from './compatibility-ledger.mjs';
import { planLanguageServerBinary } from './language-server-binary-patch.mjs';
import { acquireFileLock, renameWithRetry } from './lib/fs-resilience.mjs';
import { assertNodeVersion, expandArgv, resolveAbsoluteEnvPath } from './lib/cli-utils.mjs';
import { LEGACY_MARKERS } from '../../../core/migration/legacy-vocabulary.mjs';

const PROJECT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Where 2.0.x and earlier kept restore data: inside the installation. Still read, and moved out.
const LEGACY_STATE_DIR = LEGACY_MARKERS.inAppStateDir;
const STATE_HOME_ENV = 'AGY_KIT_STATE_DIR';
const RUNTIME_MARKER = '/* agy-kit: vendor-runtime-v2 */';
export const SIDEBAR_REQUIRED_FLAGS = ['enable-plugins', 'enable-sidebar-redesign', 'enable-sidecars'];
const ISSUE = 'https://github.com/vahapogut/antigravity-add-model/issues/2';
const HASH = /^[a-f0-9]{64}$/;
export const REQUIRED_BUILD_FILES = [
  'shared.js',
  'sharedLoader.js',
  'desktop.js',
  'customPreload.js',
  'contextUsagePreload.js',
  'customIpc.js',
  'modelStore.js',
  'addonSettings.js',
  'modelManagement.js',
  'modelActions.js',
  'chatContext.js',
  'modelIdentity.js',
  'diagnostics.js',
  'generationProbe.js',
  'googleAccounts.js',
  'googlePoolPolicy.js',
  'googleOAuth.js',
  'googleNativeClient.js',
  'googleOnboarding.js',
  'googleAccessErrors.js',
  'providers.js',
  'proxy.js',
  'cryptoStore.js',
  'schemaValidator.js',
  'proxy/registry.js',
  'proxy/shared.js',
  'proxy/customRequest.js',
  'proxy/reasoningReplay.js',
  'proxy/artifactMetadata.js',
  'proxy/googlePoolFailover.js',
  'proxy/subagentRouting.js',
  'proxy/subagentModels.js',
  'proxy/nativeSubagentResponse.js',
  'proxy/requestOptions.js',
  'proxy/circuitBreaker.js',
  'proxy/translators/openai.js',
  'proxy/translators/anthropic.js',
  'proxy/translators/google.js',
  'proxy/translators/ollama.js',
  'proxy/listen.js',
  'proxy/loopbackSecurity.js',
  'proxy/modelUtils.js',
  'proxy/modelCatalog.js',
  'proxy/cloudCodeRouting.js',
  'proxy/translators/utils.js',
  'proxy/translators/images.js',
];

function fail(code, message) {
  const error = new Error(`${code}: ${message}`);
  error.code = code;
  throw error;
}
function exists(target) {
  try {
    fs.lstatSync(target);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}
function extractFile(archive, name) {
  return asar.extractFile(archive, path.normalize(name));
}
function assertInside(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    fail('UNSAFE_PATH', `Path is outside the expected directory: ${target}`);
  }
}
// Do not traverse links/junctions while writing or recursively removing files.
function assertNoLinks(root, target) {
  assertInside(root, target);
  let current = path.resolve(root);
  for (const part of path.relative(root, target).split(path.sep)) {
    current = path.join(current, part);
    if (exists(current) && fs.lstatSync(current).isSymbolicLink()) {
      fail('UNSAFE_PATH', `Refusing a symlink in an installation path: ${current}`);
    }
  }
}
function removeOwned(root, target) {
  assertNoLinks(root, target);
  fs.rmSync(target, { recursive: true, force: true });
}
function hashFile(filename) {
  const hash = createHash('sha256');
  const fd = fs.openSync(filename, 'r');
  const buffer = Buffer.alloc(1024 * 1024);
  try {
    let count;
    while ((count = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, count));
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}
export function walk(root, relative = '') {
  const result = [];
  for (const name of fs.readdirSync(path.join(root, relative)).sort()) {
    const item = relative ? `${relative}/${name}` : name;
    const stat = fs.lstatSync(path.join(root, item));
    result.push({ name: item, stat });
    if (stat.isDirectory()) result.push(...walk(root, item));
  }
  return result;
}
function hashDirectory(directory) {
  if (!exists(directory)) return null;
  // macOS may expose /private/var through /var, and user-supplied parent paths
  // may have aliases too. Compare resolved link targets to a resolved root.
  const canonicalDirectory = fs.realpathSync(directory);
  const hash = createHash('sha256');
  for (const { name, stat } of walk(directory)) {
    const filename = path.join(directory, name);
    const kind = stat.isDirectory() ? 'directory' : stat.isSymbolicLink() ? 'link' : 'file';
    if (kind === 'link') {
      const link = fs.readlinkSync(filename);
      if (path.isAbsolute(link)) fail('UNSAFE_PATH', `Unpacked absolute links cannot be relocated safely: ${filename}`);
      assertInside(directory, path.resolve(path.dirname(filename), link));
      try {
        assertInside(canonicalDirectory, fs.realpathSync(filename));
      } catch {
        fail('UNSAFE_PATH', `Unpacked link must resolve inside its own directory: ${filename}`);
      }
      hash.update(JSON.stringify([name, kind, link]));
    } else if (kind === 'file') {
      if (!stat.isFile()) fail('UNSUPPORTED_FILE', `Unsupported file: ${filename}`);
      hash.update(JSON.stringify([name, kind, stat.mode & 0o777, hashFile(filename)]));
    } else hash.update(JSON.stringify([name, kind, stat.mode & 0o777]));
  }
  return hash.digest('hex');
}
function locations(resources) {
  return {
    archive: path.join(resources, 'app.asar'),
    unpacked: path.join(resources, 'app.asar.unpacked'),
    binary: path.join(resources, 'bin', 'language_server.exe'),
  };
}
export function fingerprint(resources) {
  const files = locations(resources);
  for (const filename of Object.values(files)) assertNoLinks(resources, filename);
  return {
    archive: hashFile(files.archive),
    unpacked: hashDirectory(files.unpacked),
    binary: exists(files.binary) ? hashFile(files.binary) : null,
  };
}
function equal(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}
// Schema 1 (inside the installation) used the full hash; schema 2 keeps the backup path short.
function backupId(version, original, schema = 2) {
  const slug =
    String(version)
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(0, 50) || 'unknown';
  const hash = createHash('sha256').update(JSON.stringify(original)).digest('hex');
  return `v-${slug}-${schema === 1 ? hash : hash.slice(0, 16)}`;
}
export function stateHome(options = {}) {
  if (options.stateHome) return path.resolve(options.stateHome);
  if (process.env[STATE_HOME_ENV] && process.env[STATE_HOME_ENV].trim()) {
    return path.resolve(process.env[STATE_HOME_ENV].trim());
  }
  const home = os.homedir();
  if (process.platform === 'win32')
    return path.join(resolveAbsoluteEnvPath(process.env.LOCALAPPDATA, path.join(home, 'AppData', 'Local')), 'agy-kit');
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'agy-kit');
  return path.join(resolveAbsoluteEnvPath(process.env.XDG_STATE_HOME, path.join(home, '.local', 'state')), 'agy-kit');
}
/**
 * Restore data (state and the original backup) of one installation. It lives outside the
 * installation: a full copy inside it made the vendor updater fail on paths longer than the
 * Windows limit, and the updater replaces that directory anyway (#66).
 */
export function stateDirectory(resources, options = {}) {
  // One directory per installation, however it is reached: macOS exposes /private/var as /var,
  // and an app path may lead through a link. The installer itself works on the resolved path.
  const canonical = exists(resources) ? fs.realpathSync(resources) : path.resolve(resources);
  const key = createHash('sha256').update(canonical).digest('hex').slice(0, 16);
  const root = stateHome(options);
  const legacyDir = path.join(root, 'deployments', key);
  const v2Dir = path.join(root, 'state', 'patch', key);
  if (!exists(legacyDir) && exists(v2Dir)) return v2Dir;
  return legacyDir;
}
/** Removes the restore data of an installation, wherever this or an earlier version kept it. */
export function removeRestoreData(resources, options = {}) {
  removeOwned(stateHome(options), stateDirectory(resources, options));
  removeOwned(resources, path.join(resources, LEGACY_STATE_DIR));
}
export function resolveResources(input, platform = process.platform, env = process.env) {
  const candidates = input
    ? [path.resolve(input), path.resolve(input, 'Contents', 'Resources'), path.resolve(input, 'resources')]
    : platform === 'darwin'
      ? [
          '/Applications/Antigravity.app/Contents/Resources',
          path.join(os.homedir(), 'Applications/Antigravity.app/Contents/Resources'),
          '/Applications/Antigravity IDE.app/Contents/Resources',
        ]
      : platform === 'win32'
        ? [
            path.join(env.LOCALAPPDATA || os.homedir(), 'Programs/antigravity/resources'),
            path.join(env.LOCALAPPDATA || os.homedir(), 'Programs/Antigravity IDE/resources'),
          ]
        : [
            path.join(os.homedir(), '.local/share/Programs/antigravity/resources'),
            '/opt/antigravity/resources',
            '/usr/lib/antigravity/resources',
            '/usr/local/lib/antigravity/resources',
          ];
  for (const candidate of candidates) {
    if (exists(path.join(candidate, 'app.asar')) || exists(path.join(candidate, 'app', 'out')))
      return fs.realpathSync(candidate);
  }
  fail('APP_NOT_FOUND', `No Antigravity app.asar found. Pass --resources PATH. Checked: ${candidates.join(', ')}`);
}
function unsupported() {
  fail(
    'NOT_SUPPORTED',
    `The VS Code-based Antigravity IDE (app/out) needs a separate adapter. This patch supports the standalone Electron app only. Copying dist into the IDE does not activate it. ${ISSUE}`,
  );
}
function archiveEntries(archive) {
  asar.uncache(archive);
  return asar.listPackage(archive).map((item) => {
    const name = item.replaceAll('\\', '/').replace(/^\//, '');
    if (!name || name.split('/').some((part) => !part || part === '..' || part === '.') || /[:\0]/.test(name)) {
      fail('UNSAFE_ARCHIVE', `Invalid archive member: ${name}`);
    }
    const entry = asar.statFile(archive, path.normalize(name), false);
    if ('link' in entry) {
      if (path.posix.isAbsolute(entry.link) || entry.link.split(/[\\/]/).includes('..'))
        fail('UNSAFE_ARCHIVE', `Archive link escapes the package: ${name}`);
      if (name === 'dist' || name.startsWith('dist/'))
        fail('UNSUPPORTED_LAYOUT', `Patch destination is a link: ${name}`);
    }
    return { name, entry };
  });
}
function inspectArchive(archive) {
  const entries = archiveEntries(archive);
  let pkg;
  try {
    pkg = JSON.parse(extractFile(archive, 'package.json').toString());
  } catch {
    fail('UNSUPPORTED_LAYOUT', 'The installed archive has no readable package.json.');
  }
  const main = String(pkg.main || '')
    .replaceAll('\\', '/')
    .replace(/^\.\//, '');
  if (main.startsWith('out/') || entries.some(({ name }) => name === 'out/vs/workbench/workbench.desktop.main.js'))
    unsupported();
  if (
    main !== 'dist/main.js' ||
    !entries.some(({ name, entry }) => name === 'dist/preload.js' && !('files' in entry))
  ) {
    fail('UNSUPPORTED_LAYOUT', 'Expected standalone package main=dist/main.js and dist/preload.js. No files changed.');
  }
  extractFile(archive, 'dist/main.js');
  return { version: String(pkg.version || 'unknown'), entries };
}
function readStateFile(root, directory, schema) {
  const filename = path.join(directory, 'state.json');
  assertNoLinks(root, filename);
  if (!exists(filename)) return null;
  let state;
  try {
    state = JSON.parse(fs.readFileSync(filename, 'utf8'));
  } catch {
    fail('INVALID_STATE', `Cannot read ${filename}; the app was not changed.`);
  }
  const validSnapshot = (value) =>
    value &&
    HASH.test(value.archive) &&
    (value.unpacked === null || HASH.test(value.unpacked)) &&
    (value.binary === null || HASH.test(value.binary));
  if (
    state.schema !== schema ||
    typeof state.version !== 'string' ||
    !validSnapshot(state.original) ||
    !validSnapshot(state.patched) ||
    state.backupId !== backupId(state.version, state.original, schema)
  ) {
    fail('INVALID_STATE', 'Patch state failed validation. Refusing to use a backup path from invalid state.');
  }
  return { ...state, location: { root, directory } };
}
/** The last deployment's state, from the per-user directory or, as written by 2.0.x, inside the installation. */
function readState(resources, options = {}) {
  const current = readStateFile(stateHome(options), stateDirectory(resources, options), 2);
  return current || readStateFile(resources, path.join(resources, LEGACY_STATE_DIR), 1);
}
/**
 * True when the app was updated after it was patched: its restore data belongs to the version
 * the updater replaced. A change to the same version is not an update and stays an error.
 */
function obsolete(state, current, version) {
  return Boolean(state) && !equal(state.patched, current) && state.version !== version;
}
function binaryPlan(resources, requested) {
  const binary = locations(resources).binary;
  return planLanguageServerBinary(exists(binary) ? fs.readFileSync(binary) : null, requested);
}
export function preflight(options = {}) {
  const resources = resolveResources(options.resources, options.platform, options.env);
  if (exists(path.join(resources, 'app', 'out'))) unsupported();
  const files = locations(resources);
  for (const filename of Object.values(files)) assertNoLinks(resources, filename);
  let info = inspectArchive(files.archive);
  const state = readState(resources, options);
  const current = fingerprint(resources);
  const dist = path.resolve(options.dist || path.join(PROJECT, 'dist'));
  let vendorFiles = files;
  let runtimePatch;
  if (!options.restore) {
    for (const item of REQUIRED_BUILD_FILES) {
      const filename = path.join(dist, item);
      if (!exists(filename) || !fs.statSync(filename).isFile() || fs.statSync(filename).size === 0)
        fail('BUILD_MISSING', `Missing compiled patch ${filename}. Run npm ci and npm run build first.`);
    }
    if (walk(dist).some(({ stat }) => stat.isSymbolicLink()))
      fail('UNSAFE_BUILD', 'Compiled dist must not contain symlinks.');
    // A repeated installation (including upgrades from the old overlay installer)
    // must start from the verified original for THIS exact installed version.
    // Never compose hooks on already patched files or reuse a stale legacy backup.
    if (state && equal(state.patched, current)) {
      vendorFiles = locations(verifyBackup(state));
      info = inspectArchive(vendorFiles.archive);
    }
    runtimePatch = planRuntimePatch(
      (name) => extractFile(vendorFiles.archive, name),
      (name) => fs.readFileSync(path.join(dist, name)),
      options.userDataDir,
    );
  }
  const plan = options.restore ? null : binaryPlan(resources, options.patchLanguageServer);
  if (options.restore && (!state || !equal(state.patched, current))) {
    fail(
      'RESTORE_REFUSED',
      'The current app does not match this installer’s last patched archive, unpacked files, and binary. An app update or external change must not be overwritten.',
    );
  }
  const home = stateHome(options);
  const { ledger } = readLedger(home);
  const vendorArchiveSha256 = state && equal(state.patched, current) ? state.original?.archive : current.archive;
  return {
    resources,
    files,
    ...info,
    compatibility: compatibilityFor(info.version, { ledger, archiveHash: vendorArchiveSha256 }),
    originalArchiveSha256: vendorArchiveSha256,
    state,
    current,
    dist,
    plan,
    vendorFiles,
    runtimePatch,
  };
}
function copyIfPresent(source, destination) {
  if (exists(source))
    fs.cpSync(source, destination, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
}
function copyInstallation(source, destination) {
  fs.mkdirSync(destination, { recursive: true });
  const from = locations(source);
  const to = locations(destination);
  for (const key of Object.keys(from)) copyIfPresent(from[key], to[key]);
}
function verifyBackup(state) {
  const backup = path.join(state.location.directory, 'backups', state.backupId);
  assertNoLinks(state.location.root, backup);
  if (!exists(locations(backup).archive) || !equal(fingerprint(backup), state.original))
    fail('BACKUP_INVALID', `The saved original backup failed its SHA-256 check: ${backup}`);
  return backup;
}
/** Read-only update recovery inspection; does not require a compiled addon. */
export function inspectForUpdate(options = {}) {
  const resources = resolveResources(options.resources, options.platform, options.env);
  if (exists(path.join(resources, 'app', 'out'))) unsupported();
  for (const filename of Object.values(locations(resources))) assertNoLinks(resources, filename);
  const info = inspectArchive(locations(resources).archive);
  const state = readState(resources, options);
  const current = fingerprint(resources);
  if (obsolete(state, current, info.version)) return { resources, version: info.version, status: 'unmanaged' };
  if (state && !equal(state.patched, current)) {
    fail('RESTORE_REFUSED', 'This installation changed after patching, possibly during an update. Do not restore an older backup over it.');
  }
  if (state) verifyBackup(state);
  return { resources, version: info.version, status: state ? 'managed' : 'unmanaged' };
}
export async function packPreservingUnpacked(source, candidate, originalEntries) {
  const original = new Map(originalEntries.map(({ name, entry }) => [name, entry]));
  const streams = walk(source).map(({ name, stat }) => {
    const before = original.get(name);
    let unpacked = Boolean(before?.unpacked);
    for (
      let ancestor = path.posix.dirname(name);
      !unpacked && ancestor !== '.';
      ancestor = path.posix.dirname(ancestor)
    ) {
      unpacked = Boolean(original.get(ancestor)?.unpacked);
    }
    if (stat.isDirectory()) return { type: 'directory', path: name, unpacked };
    const streamGenerator = () => fs.createReadStream(path.join(source, name));
    if (before && 'link' in before)
      return {
        type: 'link',
        path: name,
        unpacked,
        stat,
        streamGenerator,
        symlink: path.posix.relative(path.posix.dirname(name), before.link.replaceAll('\\', '/')),
      };
    if (stat.isSymbolicLink())
      return {
        type: 'link',
        path: name,
        unpacked,
        stat,
        streamGenerator,
        symlink: fs.readlinkSync(path.join(source, name)),
      };
    return { type: 'file', path: name, unpacked, stat, streamGenerator };
  });
  await asar.createPackageFromStreams(candidate, streams);
}
function copyMissingUnpacked(source, destination) {
  if (!exists(source)) return;
  fs.mkdirSync(destination, { recursive: true });
  for (const { name, stat } of walk(source)) {
    const target = path.join(destination, name);
    if (exists(target)) continue;
    assertNoLinks(destination, target);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (stat.isDirectory()) fs.mkdirSync(target, { mode: stat.mode & 0o777 });
    else if (stat.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(path.join(source, name)), target);
    else {
      fs.copyFileSync(path.join(source, name), target);
      fs.chmodSync(target, stat.mode & 0o777);
    }
  }
}
async function packCandidate(source, candidate, entries) {
  const plan = path.join(path.dirname(source), 'unpacked-plan.json');
  fs.writeFileSync(plan, JSON.stringify(entries));
  // ASAR 4.3's stream packer hashes relative paths from cwd. Isolate packing in
  // a child with cwd=source so its integrity hashes match the bytes it writes.
  // Only our installer and pinned packaging library run; vendor JS is never loaded.
  const script = `import fs from 'node:fs'; import {packPreservingUnpacked} from ${JSON.stringify(import.meta.url)}; await packPreservingUnpacked(process.argv[1], process.argv[2], JSON.parse(fs.readFileSync(process.argv[3], 'utf8')));`;
  await promisify(execFile)(process.execPath, ['--input-type=module', '--eval', script, source, candidate, plan], {
    cwd: source,
    windowsHide: true,
    maxBuffer: 1024 * 1024,
  });
}
function verifyArchiveIntegrity(archive) {
  for (const { name, entry } of archiveEntries(archive)) {
    if ('files' in entry || 'link' in entry) continue;
    const bytes = extractFile(archive, name);
    if (bytes.length !== entry.size || entry.integrity?.hash !== createHash('sha256').update(bytes).digest('hex')) {
      fail('PACK_INVALID', `Archive integrity validation failed: ${name}`);
    }
  }
}
// Current archive, unpacked files, binary, and state participate in one reversible swap.
// A replacement outside the installation (the state file) names its own root and a rollback path
// next to it, because a rename cannot cross volumes.
function rollbackSwap(steps) {
  for (const step of [...steps].reverse()) {
    if (step.installed) removeOwned(step.root, step.target);
    if (step.moved) renameWithRetry(step.previous, step.target);
  }
}

function swapTransaction(resources, staging, replacements, rename = fs.renameSync) {
  const steps = [];
  const move = (from, to) => renameWithRetry(from, to, { rename });
  try {
    for (let index = 0; index < replacements.length; index++) {
      const { target, candidate, root = resources } = replacements[index];
      assertNoLinks(root, target);
      const previous = replacements[index].previous || path.join(staging, `rollback-${index}`);
      const step = { target, previous, root, moved: false, installed: false };
      steps.push(step);
      if (exists(target)) {
        move(target, previous);
        step.moved = true;
      }
      if (candidate && exists(candidate)) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        move(candidate, target);
        step.installed = true;
      }
    }
  } catch (error) {
    try {
      rollbackSwap(steps);
    } catch (rollbackError) {
      const failure = new Error(
        `ROLLBACK_REQUIRED: ${rollbackError.message}. Original files are retained in ${staging}. Initial error: ${error.message}`,
      );
      failure.keepStaging = true;
      throw failure;
    }
    throw error;
  }
  return steps;
}
function isPathInside(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function modelDataDirectory(options = {}) {
  const env = options.env || process.env;
  const home = options.home || os.homedir();
  const configured = typeof env.AGY_KIT_APP_DATA_DIR === 'string' ? env.AGY_KIT_APP_DATA_DIR.trim() : '';
  if (configured && path.isAbsolute(configured)) return path.resolve(configured);
  return path.join(home, '.gemini', 'antigravity');
}

function runtimeMarkers(archive) {
  const sources = {};
  for (const name of ['dist/main.js', 'dist/languageServer.js', 'dist/preload.js']) {
    try {
      sources[name] = extractFile(archive, name).toString('utf8');
    } catch {
      sources[name] = null;
    }
  }
  return sources;
}

function syntaxProblem(source, filename) {
  try {
    new Script(source, { filename });
    return null;
  } catch (error) {
    return error.message;
  }
}

/**
 * Read-only post-patch verification. It checks the installed archive and restore data,
 * the three anchored runtime hooks, the packaged addon modules and their relative
 * dependencies, the optional fixed-port marker, the compatibility table, and that
 * user models/settings live outside the application directory.
 */
export function selfTest(options = {}) {
  const resources = resolveResources(options.resources, options.platform, options.env);
  if (exists(path.join(resources, 'app', 'out'))) unsupported();
  const files = locations(resources);
  for (const filename of Object.values(files)) assertNoLinks(resources, filename);
  const info = inspectArchive(files.archive);
  const stateRoot = stateHome(options);
  const { ledger } = readLedger(stateRoot);
  let compatibility = compatibilityFor(info.version, { ledger });
  const checks = [];
  const add = (id, ok, detail, level = 'fail') => {
    checks.push({ id, status: ok ? 'pass' : level, detail });
  };
  const dataDirectory = modelDataDirectory(options);
  const appRoot = path.dirname(resources);
  const checkUserData = () => {
    const insideApp = isPathInside(appRoot, dataDirectory);
    add(
      'user-data-outside-app',
      !insideApp,
      insideApp
        ? `User models/settings directory is inside the installation directory (${appRoot}): ${dataDirectory}`
        : `User models/settings stay outside the installation directory (${appRoot}): ${dataDirectory}`,
    );
    const restoreInsideApp = isPathInside(appRoot, stateRoot);
    add(
      'restore-data-outside-app',
      !restoreInsideApp,
      restoreInsideApp
        ? `Restore data directory is inside the installation directory (${appRoot}): ${stateRoot}`
        : `Restore data stays outside the installation directory (${appRoot}): ${stateRoot}`,
    );
  };
  const compatibilityCheck = () => {
    if (
      compatibility.status === 'verified' ||
      compatibility.status === 'verified-local' ||
      compatibility.status === 'recognized'
    ) {
      add('compatibility', true, formatCompatibility(compatibility));
    } else {
      add(
        'compatibility',
        false,
        `${formatCompatibility(compatibility)}; anchored preflight must validate this runtime`,
        'warn',
      );
    }
  };
  const baseResult = (status, extra = {}) => ({
    ok: false,
    status,
    resources,
    version: info.version,
    compatibility,
    dataDirectory,
    checks,
    ...extra,
  });

  let state;
  let stateError = null;
  try {
    state = readState(resources, options);
  } catch (error) {
    stateError = error;
  }
  if (stateError) {
    add('patch-state', false, stateError.message);
    compatibilityCheck();
    checkUserData();
    return baseResult('invalid', { error: stateError.message });
  }

  const current = fingerprint(resources);
  const vendorArchiveSha256 = state && equal(current, state.patched) ? state.original?.archive : current.archive;
  compatibility = compatibilityFor(info.version, { ledger, archiveHash: vendorArchiveSha256 });
  const markers = state ? null : runtimeMarkers(files.archive);
  let status;
  if (!state) {
    const patchedWithoutState = Object.values(markers || {}).some((source) => source?.includes(RUNTIME_MARKER));
    status = patchedWithoutState ? 'unmanaged' : 'unpatched';
  } else if (equal(current, state.patched)) {
    status = 'patched';
  } else if (equal(current, state.original) && state.version === info.version) {
    status = 'restored';
  } else if (state.version !== info.version) {
    status = 'updated';
  } else {
    status = 'drifted';
  }

  compatibilityCheck();
  checkUserData();
  if (status === 'unpatched') {
    add('patch-state', false, `No verified patch state exists at ${stateDirectory(resources, options)}; patch is not applied`);
    return baseResult(status);
  }
  if (status === 'unmanaged') {
    add('patch-state', false, 'Runtime hooks are present but no verified restore state exists; refusing to guess how this install was patched');
    return baseResult(status);
  }
  if (status === 'updated') {
    add('patch-state', false, `Antigravity updated from ${state.version} to ${info.version}; reapply is required`);
  } else if (status === 'restored') {
    add('patch-state', false, 'Vendor files match the saved original; the patch is not active and reapply is required');
  } else if (status === 'drifted') {
    add(
      'patch-state',
      false,
      `Antigravity ${info.version} changed outside the installer (same version, different bytes); refusing to overwrite it`,
    );
  } else {
    add('patch-state', true, `Patch state matches the installed ${info.version} archive, unpacked files and binary`);
  }

  let backupOk = false;
  let backupError = '';
  try {
    verifyBackup(state);
    backupOk = true;
  } catch (error) {
    backupError = error.message;
  }
  add(
    'original-backup',
    backupOk,
    backupOk ? `Verified original backup: ${path.join(state.location.directory, 'backups', state.backupId)}` : backupError,
    status === 'patched' ? 'fail' : 'warn',
  );

  if (status !== 'patched') return baseResult(status, { backupId: state.backupId, stateVersion: state.version });

  add(
    'state-version',
    state.version === info.version,
    state.version === info.version
      ? `Patch state version matches installed version ${info.version}`
      : `Patch state version ${state.version} does not match installed version ${info.version}`,
  );

  try {
    verifyArchiveIntegrity(files.archive);
    add('archive-integrity', true, 'Every app.asar member matches its recorded integrity hash and size');
  } catch (error) {
    add('archive-integrity', false, error.message);
  }

  const sources = runtimeMarkers(files.archive);
  for (const [name, expected] of [
    ['dist/main.js', "require('./modelPatch/desktop').install("],
    ['dist/languageServer.js', "require('./modelPatch/proxy').startProxy()"],
    ['dist/preload.js', RUNTIME_MARKER],
  ]) {
    const source = sources[name];
    if (source == null) {
      add(`runtime-hook:${name}`, false, `Missing ${name}`);
      continue;
    }
    const markerCount = source.split(RUNTIME_MARKER).length - 1;
    const syntax = syntaxProblem(source, name);
    const valid = markerCount === 1 && !syntax && source.includes(expected);
    add(
      `runtime-hook:${name}`,
      valid,
      valid
        ? `One anchored runtime marker; valid JavaScript; expected hook present`
        : `markerCount=${markerCount}, expectedHook=${source.includes(expected)}, syntax=${syntax || 'ok'}`,
    );
  }

  const preloadSource = sources['dist/preload.js'] || '';
  const sidebarGuardPresent =
    preloadSource.includes('__agyKitMendelFlagRetry') && preloadSource.includes('GetMendelFlags');
  const missingSidebarFlags = SIDEBAR_REQUIRED_FLAGS.filter((flag) => !preloadSource.includes(flag));
  add(
    'sidebar-menu-guard',
    sidebarGuardPresent && missingSidebarFlags.length === 0,
    sidebarGuardPresent && missingSidebarFlags.length === 0
      ? `Sidebar guard keeps New Conversation, Automations and Plugins visible (${SIDEBAR_REQUIRED_FLAGS.join(', ')})`
      : `Missing sidebar guard in dist/preload.js (${[
          !sidebarGuardPresent ? 'guard hook' : '',
          missingSidebarFlags.length ? `missing flags: ${missingSidebarFlags.join(', ')}` : '',
        ]
          .filter(Boolean)
          .join('; ')}). Rebuild with npm run build and reapply.`,
  );

  const available = new Set(REQUIRED_BUILD_FILES);
  const moduleProblems = [];
  for (const file of REQUIRED_BUILD_FILES) {
    let source;
    try {
      source = extractFile(files.archive, `dist/modelPatch/${file}`).toString('utf8');
    } catch {
      moduleProblems.push(`${file} is missing`);
      continue;
    }
    if (!source.trim()) {
      moduleProblems.push(`${file} is empty`);
      continue;
    }
    const syntax = syntaxProblem(source, `dist/modelPatch/${file}`);
    if (syntax) {
      moduleProblems.push(`${file} does not parse: ${syntax}`);
      continue;
    }
    for (const match of source.matchAll(/require\(["'](\.[^"']+)["']\)/g)) {
      let dependency = path.posix.normalize(path.posix.join(path.posix.dirname(file), match[1]));
      if (!dependency.endsWith('.js')) dependency += '.js';
      if (!available.has(dependency)) moduleProblems.push(`${file} requires missing addon module ${dependency}`);
    }
  }
  add(
    'runtime-modules',
    moduleProblems.length === 0,
    moduleProblems.length === 0
      ? `${REQUIRED_BUILD_FILES.length} packaged addon modules are present, parse, and resolve their relative dependencies`
      : moduleProblems.join('; '),
  );

  if (archiveEntries(files.archive).some(({ name }) => name === 'agy-kit-proxy.json')) {
    try {
      const proxyMarker = extractFile(files.archive, 'agy-kit-proxy.json').toString('utf8');
      const parsed = JSON.parse(proxyMarker);
      add(
        'binary-endpoint-marker',
        parsed?.requiredPort === 50999,
        parsed?.requiredPort === 50999
          ? 'Fixed language-server endpoint marker requires local port 50999'
          : `Unexpected proxy marker: ${proxyMarker.trim()}`,
      );
    } catch (error) {
      add('binary-endpoint-marker', false, `Invalid agy-kit-proxy.json: ${error.message}`);
    }
  }

  const ok = checks.every((check) => check.status !== 'fail');
  return {
    ok,
    status,
    resources,
    version: info.version,
    compatibility,
    dataDirectory,
    backupId: state.backupId,
    backupPath: path.join(state.location.directory, 'backups', state.backupId),
    stateVersion: state.version,
    originalArchiveSha256: vendorArchiveSha256,
    patchedArchiveSha256: current.archive,
    checks,
  };
}

export async function deploy(options = {}, operations = {}) {
  const info = preflight(options);
  if (options.check)
    return {
      action: 'check',
      resources: info.resources,
      version: info.version,
      binaryMode: info.plan?.mode,
      compatibility: info.compatibility,
    };
  const { resources, files, state, current } = info;
  const home = stateHome(options);
  const meta = stateDirectory(resources, options);
  const legacyMeta = path.join(resources, LEGACY_STATE_DIR);
  fs.mkdirSync(home, { recursive: true });
  assertNoLinks(home, meta);
  fs.mkdirSync(meta, { recursive: true });
  const lock = path.join(meta, 'deploy.lock');
  assertNoLinks(home, lock);
  const lockHandle = acquireFileLock(lock, {
    onSymlink: () => fail('UNSAFE_PATH', `Refusing a symlink in an installation path: ${lock}`),
    onBusy: () => fail('DEPLOY_LOCKED', `Another deployment or an interrupted run owns ${lock}. Inspect it before retrying.`),
  });
  const sharedPatchLockPath =
    options.patchLockFile ||
    (!options.stateHome
      ? path.join(
          resolveAbsoluteEnvPath(process.env.AGY_KIT_APP_DATA_DIR, path.join(os.homedir(), '.gemini', 'antigravity')),
          'agy-kit-patch.lock',
        )
      : null);
  let sharedPatchLock = null;
  if (sharedPatchLockPath) {
    try {
      fs.mkdirSync(path.dirname(sharedPatchLockPath), { recursive: true });
      sharedPatchLock = acquireFileLock(sharedPatchLockPath, {
        onSymlink: () => {},
        onBusy: () => {},
      });
    } catch {
      sharedPatchLock = null;
    }
  }
  let staging;
  let keepStaging = false;
  let originalBackup;
  let createdBackup = null;
  let postSelfTest = null;
  let succeeded = false;
  let nextState = null;
  const previousState = path.join(meta, 'previous-state.json');
  const stateCandidate = path.join(meta, 'next-state.json');
  const discardCreatedBackup = () => {
    if (!createdBackup) return;
    const backup = createdBackup;
    createdBackup = null;
    try {
      removeOwned(home, backup);
      const backupsDir = path.dirname(backup);
      if (exists(backupsDir) && fs.readdirSync(backupsDir).length === 0) fs.rmdirSync(backupsDir);
    } catch {}
  };
  try {
    if (!equal(fingerprint(resources), current))
      fail('APP_CHANGED', 'The app changed during preflight. Close Antigravity and retry.');
    staging = fs.mkdtempSync(path.join(resources, '.antigravity-patch-'));
    const candidateRoot = path.join(staging, 'candidate');
    const candidate = locations(candidateRoot);
    fs.mkdirSync(candidateRoot);
    if (options.restore) {
      originalBackup = verifyBackup(state);
      copyInstallation(originalBackup, candidateRoot);
      if (!equal(fingerprint(candidateRoot), state.original))
        fail('BACKUP_INVALID', 'The prepared restore does not match the original backup.');
    } else {
      const source = path.join(staging, 'source');
      // Preserve the installed vendor runtime. Our modules live in their own
      // directory; only three validated integration hooks change vendor files.
      asar.extractAll(info.vendorFiles.archive, source);
      for (const file of REQUIRED_BUILD_FILES) {
        const target = path.join(source, 'dist', 'modelPatch', file);
        assertNoLinks(source, target);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(path.join(info.dist, file), target);
      }
      for (const [name, contents] of info.runtimePatch) {
        const target = path.join(source, name);
        assertNoLinks(source, target);
        fs.writeFileSync(target, contents);
      }
      const marker = path.join(source, 'agy-kit-proxy.json');
      if (info.plan.mode === 'fixed') fs.writeFileSync(marker, JSON.stringify({ requiredPort: 50999 }) + '\n');
      if (info.plan.mode === 'dynamic' && exists(marker)) removeOwned(source, marker);
      // Rebuild referenced unpacked entries cleanly; then preserve unlisted vendor
      // extras without overwriting newly generated files or following live links.
      await (operations.pack || packCandidate)(source, candidate.archive, info.entries);
      copyMissingUnpacked(info.vendorFiles.unpacked, candidate.unpacked);
      fs.chmodSync(candidate.archive, fs.statSync(files.archive).mode & 0o777);
      inspectArchive(candidate.archive);
      verifyArchiveIntegrity(candidate.archive);
      for (const file of REQUIRED_BUILD_FILES) {
        if (
          !extractFile(candidate.archive, `dist/modelPatch/${file}`).equals(fs.readFileSync(path.join(info.dist, file)))
        )
          fail('PACK_INVALID', `Packaged patch does not match the build: ${file}`);
      }
      for (const [name, contents] of info.runtimePatch) {
        if (!extractFile(candidate.archive, name).equals(contents))
          fail('PACK_INVALID', `Packaged runtime hook does not match preflight: ${name}`);
      }
      copyIfPresent(files.binary, candidate.binary);
      if (info.plan.bytes) {
        fs.writeFileSync(candidate.binary, info.plan.bytes);
        fs.chmodSync(candidate.binary, fs.statSync(files.binary).mode & 0o777);
      }
      const repeated = state && equal(state.patched, current);
      const original = repeated ? state.original : current;
      const version = repeated ? state.version : info.version;
      nextState = {
        schema: 2,
        version,
        backupId: backupId(version, original),
        original,
        patched: fingerprint(candidateRoot),
      };
      originalBackup = path.join(meta, 'backups', nextState.backupId);
      assertNoLinks(home, originalBackup);
      if (exists(originalBackup)) verifyBackup({ ...nextState, location: { root: home, directory: meta } });
      else {
        // The original comes from the verified backup of a repeated patch (possibly one an
        // earlier version kept inside the installation), otherwise from the app as installed.
        const from = repeated ? verifyBackup(state) : resources;
        const backupCandidate = fs.mkdtempSync(path.join(meta, 'incoming-'));
        try {
          copyInstallation(from, backupCandidate);
          if (!equal(fingerprint(backupCandidate), original))
            fail('APP_CHANGED', 'The app changed while its original backup was being prepared.');
          fs.mkdirSync(path.dirname(originalBackup), { recursive: true });
          renameWithRetry(backupCandidate, originalBackup);
          createdBackup = originalBackup;
        } finally {
          removeOwned(home, backupCandidate);
        }
      }
    }
    if (!equal(fingerprint(resources), current))
      fail('APP_CHANGED', 'The installed app changed during packaging. No candidate was installed.');
    const stateTarget = path.join(meta, 'state.json');
    removeOwned(home, stateCandidate);
    removeOwned(home, previousState);
    if (nextState) fs.writeFileSync(stateCandidate, JSON.stringify(nextState, null, 2) + '\n');
    const replacements = [
      { target: files.archive, candidate: candidate.archive },
      { target: files.unpacked, candidate: candidate.unpacked },
    ];
    // Fingerprint/backup the binary always; replace it only for an explicit patch or restore.
    if (options.restore || info.plan?.bytes) replacements.push({ target: files.binary, candidate: candidate.binary });
    replacements.push({
      target: stateTarget,
      candidate: nextState ? stateCandidate : null,
      root: home,
      previous: previousState,
    });
    let swapSteps;
    try {
      swapSteps = swapTransaction(resources, staging, replacements, operations.rename);
    } catch (error) {
      if (['EBUSY', 'EPERM', 'EACCES'].includes(error?.code)) {
        fail(
          'APP_RUNNING_OR_LOCKED',
          `Antigravity is still running or a file under ${resources} is locked (${error.code}). Close Antigravity completely, including tray/background processes, then rerun install.ps1 --patch or --reapply. No patch files were changed; the verified original backup was preserved. (${error.message})`,
        );
      }
      throw error;
    }
    if (!options.restore) {
      let report;
      try {
        report = (operations.selfTest || selfTest)({ ...options, resources });
      } catch (error) {
        report = {
          ok: false,
          status: 'invalid',
          checks: [{ id: 'self-test', status: 'fail', detail: error.message }],
        };
      }
      if (!report?.ok) {
        try {
          rollbackSwap(swapSteps);
        } catch (rollbackError) {
          const failure = new Error(
            `ROLLBACK_REQUIRED: ${rollbackError.message}. Original files are retained in ${staging}. Post-patch self-test failed.`,
          );
          failure.keepStaging = true;
          throw failure;
        }
        discardCreatedBackup();
        const problems = (report?.checks || [])
          .filter((check) => check.status === 'fail')
          .map((check) => `${check.id}: ${check.detail}`);
        fail(
          'SELF_TEST_FAILED',
          `Post-patch self-test failed (${problems.join('; ') || 'unknown failure'}). Automatic rollback restored the previous installation; no new patch is active.`,
        );
      }
      postSelfTest = report;
    }
    asar.uncache(files.archive);
    succeeded = true;
    const originalArchiveSha256 = nextState?.original?.archive || info.originalArchiveSha256 || info.current?.archive || null;
    const patchedArchiveSha256 = nextState?.patched?.archive || postSelfTest?.patchedArchiveSha256 || null;
    if (!options.restore && !options.skipLedger && postSelfTest) {
      const guardOk = postSelfTest.checks.some((c) => c.id === 'sidebar-menu-guard' && c.status === 'pass');
      recordVerdict(home, {
        version: info.version,
        layoutId: info.compatibility?.layoutId || null,
        archiveSha256: originalArchiveSha256,
        patchedArchiveSha256,
        agyKitVersion: readKitVersionSafe(),
        verdict: postSelfTest.ok ? 'verified-local' : 'failed-local',
        source: 'apply',
        anchors: 'ok',
        selfTest: summarizeSelfTest(postSelfTest),
        sidebarStatic: {
          passed: guardOk ? 3 : 0,
          total: 4,
          missing: guardOk ? [] : ['New Conversation', 'Automations', 'Plugins'],
          archiveOk: guardOk,
          pluginOk: false,
        },
      });
    }
    return {
      action: options.restore ? 'restore' : 'apply',
      resources,
      version: info.version,
      binaryMode: info.plan?.mode,
      backup: originalBackup,
      compatibility: info.compatibility,
      originalArchiveSha256,
      patchedArchiveSha256,
      selfTest: postSelfTest,
    };
  } catch (error) {
    keepStaging = Boolean(error.keepStaging);
    throw error;
  } finally {
    lockHandle.close();
    if (sharedPatchLock) {
      sharedPatchLock.close();
      sharedPatchLock.release();
    }
    if (staging && !keepStaging) removeOwned(resources, staging);
    if (!keepStaging) lockHandle.release();
    if (succeeded) tidyRestoreData(resources, home, meta, legacyMeta, nextState, previousState);
    else if (!keepStaging) {
      discardCreatedBackup();
      removeOwned(home, stateCandidate);
      if (exists(meta) && fs.readdirSync(meta).length === 0) fs.rmdirSync(meta);
    }
  }
}
function readKitVersionSafe() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(PROJECT, '..', '..', 'package.json'), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : null;
  } catch {
    return null;
  }
}

/**
 * After a successful run: a restore leaves nothing behind, and a patch keeps every existing
 * backup (including backups of earlier Antigravity versions) while dropping only the old state
 * file. Restore data that 2.0.x kept inside the installation is removed in both cases; its backup
 * was copied out before the swap when it was still needed.
 */
function tidyRestoreData(resources, home, meta, legacyMeta, nextState, previousState) {
  if (!nextState) removeOwned(home, meta);
  else {
    removeOwned(home, previousState);
  }
  removeOwned(resources, legacyMeta);
}
export function parseArgs(argv) {
  const expanded = expandArgv(argv);
  const options = {};
  for (let index = 0; index < expanded.length; index++) {
    const arg = expanded[index];
    if (arg === '--resources') {
      if (!expanded[index + 1] || expanded[index + 1].startsWith('--')) fail('USAGE', '--resources requires a path.');
      options.resources = expanded[++index];
    } else if (arg === '--check') options.check = true;
    else if (arg === '--restore') options.restore = true;
    else if (arg === '--self-test') options.selfTest = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--patch-language-server') options.patchLanguageServer = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else fail('USAGE', `Unknown argument: ${arg}`);
  }
  if (
    (options.check && options.restore) ||
    (options.restore && options.patchLanguageServer) ||
    (options.selfTest && (options.check || options.restore || options.patchLanguageServer))
  )
    fail('USAGE', '--check/--restore, --restore/--patch-language-server and --self-test/--check cannot be combined.');
  return options;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    assertNodeVersion({ minMajor: 22, minMinor: 12, label: 'agy-kit installer' });
    const options = parseArgs(process.argv.slice(2));
    if (options.help)
      console.log(
        'Usage: node scripts/deploy.mjs [--resources PATH] [--check|--restore|--self-test] [--patch-language-server] [--json]\nClose Antigravity before applying/restoring; reopen it manually afterward.',
      );
    else if (options.selfTest) {
      const report = selfTest(options);
      if (options.json) console.log(JSON.stringify(report, null, 2));
      else {
        const label = report.ok ? 'SELF-TEST PASSED' : 'SELF-TEST FAILED';
        console.log(`${label}: ${report.status} — standalone ${report.version} at ${report.resources}`);
        console.log(`Compatibility: ${formatCompatibility(report.compatibility)}`);
        console.log(`User data: ${report.dataDirectory}`);
        for (const check of report.checks) {
          console.log(`  [${check.status.toUpperCase()}] ${check.id}: ${check.detail}`);
        }
      }
      process.exitCode = report.ok ? 0 : 1;
    }
    else {
      if (!options.check)
        console.log('Close Antigravity before deploying. This installer does not stop or launch applications.');
      if (
        !options.check &&
        !options.restore &&
        /\.app[\\/]Contents[\\/]Resources$/.test(resolveResources(options.resources))
      )
        console.warn(
          'WARNING: patching a macOS .app in place invalidates its code signature, so macOS may report the app as damaged. To leave the official app untouched, run "npm run mac:clone" to patch a separate, re-signed copy instead.',
        );
      const result = await deploy(options);
      if (options.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(
          `${result.action === 'check' ? 'CHECK PASSED (no files changed)' : result.action === 'restore' ? 'RESTORED' : 'PATCH INSTALLED'}: standalone ${result.version} at ${result.resources}`,
        );
        if (result.compatibility) console.log(`Compatibility: ${formatCompatibility(result.compatibility)}`);
        if (result.compatibility && result.compatibility.status === 'untested')
          console.warn('WARNING: this Antigravity version is outside the compatibility table; review anchored preflight output before relying on the patch.');
        if (result.backup) console.log(`Original backup: ${result.backup}`);
        if (result.selfTest?.ok)
          console.log(`Post-patch self-test: PASSED (${result.selfTest.checks.length} checks).`);
        if (result.binaryMode === 'fixed')
          console.log('The recognized language-server endpoint requires local proxy port 50999.');
        if (!options.check)
          console.log('Reopen Antigravity manually. Runtime behavior still needs verification in the app.');
      }
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
