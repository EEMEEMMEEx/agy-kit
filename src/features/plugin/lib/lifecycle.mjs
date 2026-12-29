import { chmodSync,existsSync,mkdirSync,readFileSync,writeFileSync,renameSync,rmSync,readdirSync,lstatSync,statSync,realpathSync,unlinkSync,openSync,closeSync,cpSync,rmdirSync } from 'node:fs';
import { join,resolve,relative,dirname,isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { collectPackage,validatePackage,writePackage,sha256,safePackagePath,optionalComponentSetting } from './package.mjs';
import { atomicWriteFile,atomicWriteJson } from './atomic-fs.mjs';
import { createSettingsStore } from './settings.mjs';
import { runtimeRecords,stopRuntimes } from './runtime-control.mjs';
import { configureLaunchers,restoreLaunchers } from './launcher.mjs';

function pathsAt(home,root){
  return {home,root,config:join(root,'config','config.json'),installed:join(root,'config','plugins','agy-kit'),data:join(root,'antigravity','plugin_data','agy-kit'),sidecars:join(root,'antigravity','sidecar_data','agy-kit'),brain:join(root,'antigravity','brain')};
}
export function installationPaths(home=homedir()){
  home=resolve(home);
  return pathsAt(home,join(home,'.gemini'));
}
function safeLstat(path){try{return lstatSync(path);}catch(error){if(error?.code==='ENOENT'||error?.code==='ENOTDIR')return null;throw error;}}
function resolveAllowedRootLink(resolvedRoot){
  let realRoot;
  try{realRoot=realpathSync.native(resolvedRoot);}catch{throw Error('Invalid target directory symbolic link');}
  if(!statSync(realRoot).isDirectory())throw Error('Target directory symbolic link must point to a directory');
  if(resolve(dirname(realRoot))===resolve(realRoot))throw Error('Target directory symbolic link cannot point to a filesystem root');
  return realRoot;
}
function directoryIdentity(path){
  const stat=safeLstat(path);
  return stat?`${stat.dev}:${stat.ino}`:null;
}
export function maintenancePaths(home=homedir(),{allowRootLink=process.platform==='win32'}={}){
  const requestedHome=resolve(home);
  const resolveEntry=path=>{
    if(!safeLstat(path)?.isSymbolicLink())return path;
    if(!allowRootLink)throw Error('Target directory cannot be a symbolic link');
    return resolveAllowedRootLink(path);
  };
  const resolvedHome=resolveEntry(requestedHome);
  const logical=installationPaths(resolvedHome);
  // Windows exposes a relocated home/.gemini junction as a directory link. Pin its
  // destination, but never resolve descendants: each must pass assertOwnedPath.
  const root=resolveEntry(logical.root);
  if(root!==logical.root&&(root===logical.home||root===requestedHome||!relative(root,logical.home).startsWith('..')||!relative(root,requestedHome).startsWith('..'))){
    throw Error('Target directory overlaps with home directory');
  }
  return {...pathsAt(logical.home,root),logicalHome:requestedHome,homeIdentity:directoryIdentity(logical.home),rootIdentity:directoryIdentity(root)};
}
export function assertOwnedPath(root,target,{allowRootLink=false}={}){
  const resolvedRoot=resolve(root),resolvedTarget=resolve(target);
  const rel=relative(resolvedRoot,resolvedTarget);if(!rel||rel.startsWith('..')||isAbsolute(rel))throw Error('Target path escapes the allowed root');
  let base=resolvedRoot;
  const rootStat=safeLstat(resolvedRoot);
  if(rootStat?.isSymbolicLink()){
    if(!allowRootLink)throw Error('Target directory cannot be a symbolic link');
    base=resolveAllowedRootLink(resolvedRoot);
  }
  let path=base;
  for(const part of rel.split(/[\\/]/)){path=join(path,part);if(safeLstat(path)?.isSymbolicLink())throw Error('Target path contains a symbolic link');}
  return resolvedTarget;
}
// Call at mutation boundaries, including after callbacks and Windows rename retries.
export function assertPinnedPath(paths,target,{allowRootLink=process.platform==='win32'}={}){
  const current=maintenancePaths(paths.logicalHome||paths.home,{allowRootLink});
  if(relative(paths.home,current.home)||relative(paths.root,current.root))throw Error('.gemini directory changed; recheck and retry the update');
  for(const key of ['homeIdentity','rootIdentity']){
    if(paths[key]&&paths[key]!==current[key])throw Error('Target directory identity changed');
    paths[key]??=current[key];
  }
  return assertOwnedPath(paths.root,target);
}
function assertTree(path){const stat=safeLstat(path);if(!stat)return;if(stat.isSymbolicLink())throw Error('Directory to clean contains a symbolic link');if(stat.isDirectory())for(const name of readdirSync(path))assertTree(join(path,name));}
function removeTree(root,path,options){assertOwnedPath(root,path,options);assertTree(path);rmSync(path,{recursive:true,force:true,maxRetries:8,retryDelay:100});}
function checkReplacement(paths,from,to){
  assertPinnedPath(paths,from);assertPinnedPath(paths,to);
  if(!lstatSync(from).isDirectory())throw Error('Replacement source must be a directory');
  assertTree(from);assertTree(to);
}
async function move(paths,from,to,{allowCopy=true}={}){
  for(let i=0;;i++){
    checkReplacement(paths,from,to);
    try{renameSync(from,to);return;}
    catch(error){
      if(error.code==='EXDEV'&&allowCopy){
        checkReplacement(paths,from,to);
        try{cpSync(from,to,{recursive:true,force:true});}catch(copyError){try{removeTree(paths.root,assertPinnedPath(paths,to));}catch{}throw copyError;}
        removeTree(paths.root,assertPinnedPath(paths,from));
        return;
      }
      if(i>=20||!['EPERM','EACCES','EBUSY'].includes(error.code))throw error;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
  }
}
function synchronize(paths,from,to){
  checkReplacement(paths,from,to);
  function prepare(source,target){
    const directory=lstatSync(source).isDirectory();
    if(existsSync(target)&&lstatSync(target).isDirectory()!==directory)removeTree(to,target);
    if(directory){mkdirSync(target,{recursive:true});for(const name of readdirSync(source))prepare(join(source,name),join(target,name));}
  }
  prepare(from,to);cpSync(from,to,{recursive:true,force:true});
  function prune(source,target){for(const name of readdirSync(target)){
    const path=join(target,name),original=join(source,name);
    if(existsSync(original)){if(lstatSync(path).isDirectory())prune(original,path);continue;}
    if(lstatSync(path).isDirectory()){prune(original,path);try{rmdirSync(path);}catch(error){if(!['EPERM','EACCES','EBUSY'].includes(error.code))throw error;}}
    else unlinkSync(path);
  }}prune(from,to);
}
export function atomicJson(path,value){
  mkdirSync(dirname(path),{recursive:true});const temp=join(dirname(path),'.agy-'+randomUUID()+'.tmp');
  try{writeFileSync(temp,JSON.stringify(value,null,2)+'\n',{mode:0o600});renameSync(temp,path);}finally{try{unlinkSync(temp);}catch{}}
}
function readConfig(path){if(!existsSync(path))return{};const value=JSON.parse(readFileSync(path,'utf8'));if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid client configuration format');return value;}
function changeConfig(paths,fn){assertPinnedPath(paths,paths.config);const config=readConfig(paths.config);fn(config);atomicJson(paths.config,config);}
function acquireMaintenanceLock(paths){
  const path=assertOwnedPath(paths.root,join(paths.data,'maintenance.lock')),nonce=randomUUID();mkdirSync(paths.data,{recursive:true});let handle;
  try{handle=openSync(path,'wx');}catch(error){
    if(error.code!=='EEXIST')throw error;
    const lock=JSON.parse(readFileSync(path,'utf8'));let alive=true;try{process.kill(lock.pid,0);}catch(e){if(e.code==='ESRCH')alive=false;}
    if(alive)throw Error('Another installation or update is already in progress');unlinkSync(path);handle=openSync(path,'wx');
  }
  writeFileSync(handle,JSON.stringify({pid:process.pid,nonce}));closeSync(handle);
  return ()=>{try{if(JSON.parse(readFileSync(assertOwnedPath(paths.root,path),'utf8')).nonce===nonce)unlinkSync(path);}catch{}};
}
async function withLock(paths,fn){
  const release=acquireMaintenanceLock(paths);
  try{return await fn();}finally{release();}
}

const installRecoveryPath = paths => assertPinnedPath(paths, join(paths.data, 'install-recovery.json'));

export function recoverInterruptedInstall(paths) {
  const marker = installRecoveryPath(paths);
  if (!existsSync(marker)) return false;
  let release;
  try { release = acquireMaintenanceLock(paths); }
  catch (error) {
    if (error.message === 'Another installation or update is already in progress') return false;
    throw error;
  }
  try {
    if (!existsSync(marker)) return false;
    const { id, previous, replacement, hadInstallation } = JSON.parse(readFileSync(marker, 'utf8'));
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id) || !['directory','in-place'].includes(replacement) || typeof hadInstallation !== 'boolean') {
      throw Error('Invalid installation recovery record');
    }
    const backup = assertPinnedPath(paths, join(paths.data, 'backups', id, 'plugin'));
    const stage = assertPinnedPath(paths, join(paths.data, 'staging', id));
    const installed = assertPinnedPath(paths, paths.installed);
    if (previousPlugin(paths)?.enabled === false) {
      if (existsSync(backup)) {
        if (replacement === 'in-place') synchronize(paths, backup, installed);
        else {
          checkReplacement(paths, backup, installed);
          if (existsSync(installed)) removeTree(paths.root, installed);
          renameSync(backup, installed);
        }
      } else if (!hadInstallation && existsSync(installed)) {
        removeTree(paths.root, installed);
      }
      setPlugin(paths, previous === null ? undefined : previous);
    }
    unlinkSync(marker);
    try { if (existsSync(stage)) removeTree(paths.root, stage); } catch {}
    return true;
  } finally { release(); }
}

const minimumSidecarNode = [22, 13];
const hasNonAscii = value => typeof value === 'string' && /[^\x00-\x7f]/.test(value);
const isAsciiNodePath = value => typeof value === 'string' && value.length > 0 && !/[^\x20-\x7e]/.test(value) && /(?:^|[\\/])node\.exe$/i.test(value);
function getEnvValue(env, name) {
  if (!env || typeof env !== 'object') return '';
  if (typeof env[name] === 'string') return env[name];
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() === lower && typeof value === 'string') return value;
  }
  return '';
}
function parseNodeVersion(value) {
  const match = String(value || '').match(/v?(\d+)\.(\d+)(?:\.(\d+))?/i);
  return match ? [Number(match[1]), Number(match[2])] : null;
}
function isSupportedNodeVersion(value) {
  const version = parseNodeVersion(value);
  return Boolean(version && (version[0] > minimumSidecarNode[0] || version[0] === minimumSidecarNode[0] && version[1] >= minimumSidecarNode[1]));
}
function defaultProbeNode(command) {
  if (typeof command !== 'string' || !command.trim() || /[\r\n]/.test(command)) {
    return { exit: 1, version: '' };
  }
  let result;
  if (/\.(?:cmd|bat)$/i.test(command)) {
    if (command.includes('"')) return { exit: 1, version: '' };
    result = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `""${command}" --version"`], {
      encoding: 'utf8',
      windowsHide: true,
      windowsVerbatimArguments: true,
      timeout: 5000
    });
  } else {
    result = spawnSync(command, ['--version'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000
    });
  }
  if (result.error) return { exit: 1, version: '' };
  return { exit: result.status ?? 1, version: `${result.stdout || ''}${result.stderr || ''}` };
}
function defaultFindNodeInPath(env) {
  const result = spawnSync('where.exe', ['node'], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 5000,
    ...(env ? { env } : {})
  });
  if (result.error || result.status !== 0) return [];
  return String(result.stdout || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
}
function probeSucceeded(result) {
  if (typeof result === 'boolean') return result;
  if (typeof result === 'number') return result === 0;
  if (result && typeof result === 'object') {
    if ('ok' in result) return Boolean(result.ok);
    const exit = result.exit ?? result.status ?? result.exitCode;
    return Number(exit) === 0;
  }
  return false;
}
function probeVersion(result) {
  if (typeof result === 'string') return result;
  return String(result?.version ?? result?.stdout ?? '');
}
function isElectronGuiWrapperCmd(scriptPath) {
  try {
    const content = readFileSync(scriptPath, 'utf8');
    return /(?:^|[^\w])ELECTRON_RUN_AS_NODE\b|antigravity(?:\s+ide)?\.exe/i.test(content);
  } catch {
    return false;
  }
}
export function resolveWindowsSidecarNodeCommand({
  platform = process.platform,
  env = process.env,
  home = homedir(),
  execPath = process.execPath,
  probeNode = defaultProbeNode,
  findNodeInPath = defaultFindNodeInPath
} = {}) {
  if (platform !== 'win32') return { patched: false, command: 'node', reason: 'non-windows' };
  const appData = getEnvValue(env, 'APPDATA');
  const userProfile = getEnvValue(env, 'USERPROFILE');
  const sidecarPath = appData ? join(appData, 'Antigravity', 'bin', 'agy-node.cmd') : null;
  const nonAsciiTrigger = [home, userProfile, appData].some(hasNonAscii);
  let brokenAgyNodeTrigger = false;
  let electronWrapperTrigger = false;
  if (!nonAsciiTrigger && sidecarPath && existsSync(sidecarPath)) {
    if (isElectronGuiWrapperCmd(sidecarPath)) {
      // Never execute an agy-node.cmd that wraps Antigravity.exe / ELECTRON_RUN_AS_NODE during install:
      // on desktop builds where RunAsNode falls through to GUI launch, probing spawns Antigravity.exe
      // and locks resources/app.asar (EBUSY) for the patcher step.
      electronWrapperTrigger = true;
    } else {
      try {
        const result = probeNode(sidecarPath);
        const versionText = probeVersion(result).trim();
        brokenAgyNodeTrigger = !probeSucceeded(result) || (versionText.length > 0 && !parseNodeVersion(versionText));
      } catch {
        brokenAgyNodeTrigger = true;
      }
    }
  }
  if (!nonAsciiTrigger && !brokenAgyNodeTrigger && !electronWrapperTrigger) {
    return { patched: false, command: 'node', reason: 'not-needed' };
  }
  const trigger = nonAsciiTrigger
    ? 'non-ascii-path'
    : electronWrapperTrigger
      ? 'electron-wrapper-agy-node'
      : 'broken-agy-node';
  const candidates = [];
  const trimmedExec = typeof execPath === 'string' ? execPath.trim() : '';
  if (isAsciiNodePath(trimmedExec)) candidates.push(trimmedExec);
  try {
    for (const rawCandidate of findNodeInPath(env) || []) {
      const candidate = typeof rawCandidate === 'string' ? rawCandidate.trim() : '';
      if (isAsciiNodePath(candidate)) candidates.push(candidate);
    }
  } catch {}
  const seen = new Set();
  for (const candidate of candidates) {
    const key = candidate.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      const result = probeNode(candidate);
      if (probeSucceeded(result) && isSupportedNodeVersion(probeVersion(result))) {
        return { patched: true, command: candidate, reason: 'ascii-node', trigger };
      }
    } catch {}
  }
  if (electronWrapperTrigger) {
    return { patched: false, command: 'node', reason: 'not-needed' };
  }
  return {
    patched: false,
    command: 'node',
    reason: 'node-not-found',
    trigger,
    warning: 'The Windows user directory contains non-ASCII characters or Antigravity agy-node.cmd cannot run, and no ASCII-path Node.js (>= 22.13) was found. Install Node.js 22.13 or newer to an ASCII-only path (for example C:\\Program Files\\nodejs\\), then reinstall the plugin.'
  };
}
function patchStagedSidecar(stage, receipt, command) {
  if (!command || command === 'node') return;
  const path = join(stage, 'sidecars', 'inspector', 'sidecar.json');
  const sidecar = JSON.parse(readFileSync(path, 'utf8'));
  sidecar.command = command;
  const bytes = Buffer.from(JSON.stringify(sidecar, null, 2) + '\n', 'utf8');
  writeFileSync(path, bytes);
  const entry = receipt.files.find(file => file.path === 'sidecars/inspector/sidecar.json');
  if (entry) entry.sha256 = sha256(bytes);
}
export function bloodPluginPlatformTag(platform = process.platform, arch = process.arch) {
  return `${platform}-${arch}`;
}
function stageBloodPluginBinary(source, stage, receipt, { platform = process.platform, arch = process.arch } = {}) {
  const tag = bloodPluginPlatformTag(platform, arch);
  const binName = platform === 'win32' ? 'agy-plugin.exe' : 'agy-plugin';
  const rel = `bin/blood/${tag}/${binName}`;
  const stagedPath = join(stage, 'bin', 'blood', tag, binName);
  if (existsSync(stagedPath)) {
    if (platform !== 'win32') chmodSync(stagedPath, 0o755);
    return rel;
  }
  if (!source) return null;
  const repoRoot = resolve(source, '..', '..', '..');
  const candidates = [
    join(repoRoot, 'bin', 'blood', tag, binName),
    join(repoRoot, 'target', 'blood', tag, binName),
    ...(platform === process.platform && arch === process.arch ? [join(repoRoot, 'target', 'blood', binName)] : []),
  ];
  const found = candidates.find(candidate => {
    const st = safeLstat(candidate);
    return st && st.isFile() && st.size > 0;
  });
  if (!found) return null;
  mkdirSync(dirname(stagedPath), { recursive: true });
  cpSync(found, stagedPath, { force: true });
  if (platform !== 'win32') chmodSync(stagedPath, 0o755);
  const hash = sha256(readFileSync(stagedPath));
  const existing = receipt.files.find(file => file.path === rel);
  if (existing) existing.sha256 = hash;
  else receipt.files.push({ path: rel, sha256: hash });
  return rel;
}
export function resolveTelemetryHookCommand({ stage, platform = process.platform, arch = process.arch, env = process.env } = {}) {
  if (env?.AGY_USE_NODE_HOOK === '1') return { patched: false, reason: 'env-override' };
  const tag = bloodPluginPlatformTag(platform, arch);
  const binName = platform === 'win32' ? 'agy-plugin.exe' : 'agy-plugin';
  const binPath = join(stage, 'bin', 'blood', tag, binName);
  const st = safeLstat(binPath);
  if (!st || st.isSymbolicLink() || !st.isFile() || st.size === 0) {
    return { patched: false, reason: 'binary-missing' };
  }
  const cmdPrefix = platform === 'win32'
    ? `.\\bin\\blood\\${tag}\\${binName}`
    : `./bin/blood/${tag}/${binName}`;
  return { patched: true, commandPrefix: cmdPrefix, rel: `bin/blood/${tag}/${binName}` };
}
function patchStagedHooks(stage, receipt, options = {}) {
  const resolved = resolveTelemetryHookCommand({ stage, ...options });
  if (!resolved.patched) return resolved;
  const hooksPath = join(stage, 'hooks.json');
  if (!existsSync(hooksPath)) return { patched: false, reason: 'hooks-missing' };
  const hooks = JSON.parse(readFileSync(hooksPath, 'utf8'));
  const entryCfg = hooks?.['agy-kit-telemetry'];
  if (!entryCfg || typeof entryCfg !== 'object') return { patched: false, reason: 'entry-missing' };
  let changed = false;
  for (const list of Object.values(entryCfg)) {
    if (!Array.isArray(list)) continue;
    for (const hook of list) {
      if (hook?.type !== 'command' || typeof hook.command !== 'string') continue;
      const m = hook.command.match(/^node\s+\.\/scripts\/telemetry-hook\.mjs\s+(\S+)$/);
      if (m) {
        hook.command = `${resolved.commandPrefix} telemetry-hook ${m[1]}`;
        changed = true;
      }
    }
  }
  if (!changed) return { patched: false, reason: 'no-matching-hook' };
  const bytes = Buffer.from(JSON.stringify(hooks, null, 2) + '\n', 'utf8');
  writeFileSync(hooksPath, bytes);
  const entry = receipt.files.find(file => file.path === 'hooks.json');
  if (entry) entry.sha256 = sha256(bytes);
  return { patched: true, rel: resolved.rel };
}
function previousPlugin(paths){const config=readConfig(assertOwnedPath(paths.root,paths.config));return config.plugins?.['agy-kit'];}
function setPlugin(paths,value){changeConfig(paths,config=>{config.plugins||={};if(value===undefined)delete config.plugins['agy-kit'];else config.plugins['agy-kit']=value;});}
function legacyBackups(source){
  const directory=join(source,'.backups');if(!existsSync(directory))return[];
  return readdirSync(directory).filter(name=>/^installed-\d{4}-[\dTZ.-]+$/.test(name)).flatMap(name=>{
    const path=join(directory,name);try{assertOwnedPath(source,path);const file=join(path,'plugin.json'),bytes=readFileSync(file);return JSON.parse(bytes).name==='agy-kit'?[{name,pluginHash:sha256(bytes)}]:[];}catch{return[];}
  });
}

const receiptName = '.agy-install.json';

function isSourceDestination(destination, source) {
  if (source && !relative(realpathSync(source), destination)) return true;
  for (let directory = destination; ; directory = dirname(directory)) {
    const marker = join(directory, '.git');
    const git = safeLstat(marker);
    if (git) {
      // Preserve markers we could overwrite and gitfiles used by worktrees and submodules.
      if (directory === destination || !git.isDirectory()) return true;
      // Tools such as GitLens can create an ancestor .git containing only their own metadata.
      if (['HEAD', 'config', 'objects', 'refs', 'commondir'].some(name => safeLstat(join(marker, name)))) return true;
    }
    if (directory === dirname(directory)) return false;
  }
}

function optionalCachePath(paths, hash) {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw Error('Invalid optional component hash');
  return assertPinnedPath(paths, join(paths.data, 'optional-components', hash));
}

function cacheOptionalFiles(paths, root, files) {
  for (const file of files) {
    const cachePath = optionalCachePath(paths, file.sha256);
    if (existsSync(cachePath) && sha256(readFileSync(cachePath)) === file.sha256) continue;
    const bytes = readFileSync(assertPinnedPath(paths, join(root, file.path)));
    if (sha256(bytes) !== file.sha256) throw Error('Optional component checksum mismatch');
    atomicWriteFile(cachePath, bytes, { mode: 0o600 });
  }
}

function syncOptionalFiles(paths, receipt, settings) {
  const optionalFiles = receipt.optionalFiles ?? receipt.files.filter(file => optionalComponentSetting(file.path));
  const installedFiles = receipt.files.filter(file => !optionalComponentSetting(file.path));
  for (const file of optionalFiles) {
    if (!safePackagePath(file.path) || !optionalComponentSetting(file.path)) throw Error('Invalid optional component path');
  }
  if (!receipt.optionalFiles) cacheOptionalFiles(paths, paths.installed, optionalFiles);
  const changes = [];
  for (const file of optionalFiles) {
    const enabled = settings[optionalComponentSetting(file.path)];
    const target = assertPinnedPath(paths, join(paths.installed, file.path));
    const stat = safeLstat(target);
    if (stat && !stat.isFile()) throw Error('Optional component target is not a file');
    const original = stat ? readFileSync(target) : null;
    if (enabled) {
      installedFiles.push(file);
      if (original && sha256(original) === file.sha256) continue;
      const bytes = readFileSync(optionalCachePath(paths, file.sha256));
      if (sha256(bytes) !== file.sha256) throw Error('Optional component checksum mismatch');
      changes.push({ target, original, bytes });
    } else if (original) {
      changes.push({ target, original, bytes: null });
    }
  }
  const previousPaths = new Set(receipt.files.map(file => file.path));
  if (!changes.length && receipt.optionalFiles && installedFiles.length === previousPaths.size && installedFiles.every(file => previousPaths.has(file.path))) return receipt;
  const nextReceipt = { ...receipt, optionalFiles, files: installedFiles.sort((a,b) => a.path.localeCompare(b.path)) };
  const applied = [];
  try {
    for (const change of changes) {
      const { target, bytes } = change;
      assertPinnedPath(paths, target);
      if (bytes) atomicWriteFile(target, bytes, { mode: 0o644 });
      else unlinkSync(target);
      applied.push(change);
      if (!bytes) {
        for (let parent = dirname(target); parent !== paths.installed; parent = dirname(parent)) {
          try { rmdirSync(assertPinnedPath(paths, parent)); }
          catch (error) { if (['ENOTEMPTY','EEXIST'].includes(error.code)) break; throw error; }
        }
      }
    }
    atomicWriteJson(assertPinnedPath(paths, join(paths.installed, receiptName)), nextReceipt, { mode: 0o600 });
  } catch (error) {
    for (const { target, original } of applied.reverse()) {
      assertPinnedPath(paths, target);
      if (original) atomicWriteFile(target, original, { mode: 0o644 });
      else unlinkSync(target);
    }
    throw error;
  }
  return nextReceipt;
}

export async function updateInstalledComponentSettings({ home, pluginDir, dataDir }, settings, update, { legacyOnly = false } = {}) {
  const logical = installationPaths(home);
  if (relative(logical.installed, pluginDir) && !safeLstat(logical.root)?.isSymbolicLink()) return update();
  const paths = maintenancePaths(home);
  if ((relative(paths.installed, pluginDir) && relative(logical.installed, pluginDir)) ||
      (relative(paths.data, dataDir) && relative(logical.data, dataDir))) return update();
  assertPinnedPath(paths, paths.installed);
  if (isSourceDestination(paths.installed)) return update();
  const receiptPath = assertPinnedPath(paths, join(paths.installed, receiptName));
  return withLock(paths, () => {
    if (isSourceDestination(paths.installed) || !existsSync(receiptPath)) return update();
    const receipt = JSON.parse(readFileSync(assertPinnedPath(paths, receiptPath), 'utf8'));
    const previous = settings.get();
    if (legacyOnly && receipt.optionalFiles) return previous;
    const next = update();
    try { syncOptionalFiles(paths, receipt, next); }
    catch (error) { if (!legacyOnly) settings.set(previous); throw error; }
    return next;
  });
}

export async function installPlugin({source,bundle,crossVersion=false,home=homedir(),expectedRoot,stop=stopRuntimes,verify,retainBackup=true,recoverOnInterrupt=false,platform=process.platform,env=process.env,execPath=process.execPath,probeNode,findNodeInPath}={}){
  const paths=maintenancePaths(home);
  if(expectedRoot&&relative(expectedRoot,paths.root))throw Error('.gemini directory changed; recheck and retry the update');
  const payload=bundle?validatePackage(bundle,undefined,{crossVersion}):collectPackage(resolve(source));
  assertOwnedPath(paths.root,paths.installed);
  if (isSourceDestination(paths.installed, source)) throw Error('Installation location is the source repository');
  return withLock(paths,async()=>{
    const previous=previousPlugin(paths),id=randomUUID(),stage=join(paths.data,'staging',id),backup=join(paths.data,'backups',id,'plugin');
    assertOwnedPath(paths.root,stage);assertOwnedPath(paths.root,backup);
    const runtime=assertOwnedPath(paths.root,join(paths.data,'runtime'));
    const launcherStatePath=assertOwnedPath(paths.root,join(paths.data,'launcher-state.json'));
    const marker = recoverOnInterrupt ? installRecoveryPath(paths) : null;
    if (marker && existsSync(marker)) throw Error('A pending installation recovery exists');
    const hadInstallation = existsSync(paths.installed);
    const markReplacement = replacement => {
      if (marker) atomicJson(installRecoveryPath(paths), { id, previous: previous ?? null, replacement, hadInstallation });
    };
    const clearMarker = () => {
      if (marker && existsSync(marker)) unlinkSync(installRecoveryPath(paths));
    };
    let moved=false,promoted=false,inPlace=false,disabled=false,receipt;
    try{
      if(existsSync(paths.installed)&&JSON.parse(readFileSync(join(paths.installed,'plugin.json'),'utf8')).name!=='agy-kit')throw Error('Installation location contains another project');
      receipt=writePackage(payload,stage,{crossVersion});
      if (source) {
        const repoRoot = resolve(source, '..', '..', '..');
        const loaderSrc = join(repoRoot, 'native', 'load-native.cjs');
        const hotpathsDir = join(repoRoot, 'native', 'plugin-hotpaths-rs');
        if (existsSync(loaderSrc) && existsSync(hotpathsDir)) {
          const nodeBins = readdirSync(hotpathsDir).filter(name => /^plugin_hotpaths_rs\..+\.node$/.test(name));
          if (nodeBins.length > 0) {
            const loaderRel = 'lib/load-native.cjs';
            const loaderDst = join(stage, loaderRel);
            mkdirSync(dirname(loaderDst), { recursive: true });
            cpSync(loaderSrc, loaderDst, { force: true });
            receipt.files.push({ path: loaderRel, sha256: sha256(readFileSync(loaderDst)) });
            const nativeDir = join(stage, 'lib', 'native');
            mkdirSync(nativeDir, { recursive: true });
            for (const name of nodeBins) {
              const dst = join(nativeDir, name);
              cpSync(join(hotpathsDir, name), dst, { force: true });
              receipt.files.push({ path: `lib/native/${name}`, sha256: sha256(readFileSync(dst)) });
            }
          }
        }
      }
      stageBloodPluginBinary(source, stage, receipt, { platform, arch: process.arch });
      patchStagedHooks(stage, receipt, { platform, arch: process.arch, env });
      const sidecarNode=resolveWindowsSidecarNodeCommand({platform,env,home:paths.home,execPath,...(probeNode?{probeNode}:{}),...(findNodeInPath?{findNodeInPath}:{})});
      if(sidecarNode.patched)patchStagedSidecar(stage,receipt,sidecarNode.command);
      const previousReceipt=existsSync(join(paths.installed,'.agy-install.json'))?JSON.parse(readFileSync(join(paths.installed,'.agy-install.json'),'utf8')):{};
      receipt.sourceRoot=source?resolve(source):previousReceipt.sourceRoot;
      receipt.legacyBackups=source?legacyBackups(resolve(source)):previousReceipt.legacyBackups||[];
      receipt.optionalFiles = receipt.files.filter(file => optionalComponentSetting(file.path));
      cacheOptionalFiles(paths, stage, receipt.optionalFiles);
      atomicJson(join(stage,receiptName),receipt);
      markReplacement('directory');
      disabled=true;
      setPlugin(paths,{...previous,enabled:false});await stop(runtime);
      assertPinnedPath(paths,stage);
      if (isSourceDestination(paths.installed, source)) throw Error('Installation location is the source repository');
      if(existsSync(assertPinnedPath(paths,paths.installed))){
        mkdirSync(dirname(assertPinnedPath(paths,backup)),{recursive:true});
        try{await move(paths,paths.installed,backup,{allowCopy:!marker});}catch(error){if(!['EPERM','EACCES','EBUSY','EXDEV'].includes(error.code))throw error;checkReplacement(paths,paths.installed,backup);
          // Copy to a separate path so recovery cannot mistake a partial copy for a backup.
          const copy = assertPinnedPath(paths, join(dirname(backup), 'copying'));
          cpSync(paths.installed,copy,{recursive:true,force:true});
          markReplacement('in-place');
          renameSync(copy,backup);
          inPlace=true;}moved=true;
      }
      mkdirSync(dirname(assertPinnedPath(paths,paths.installed)),{recursive:true});
      if(inPlace)synchronize(paths,stage,paths.installed);else await move(paths,stage,paths.installed);promoted=true;
      assertPinnedPath(paths, join(paths.data, 'settings.json'));
      receipt = syncOptionalFiles(paths, receipt, createSettingsStore(paths.data).get());
      for(const file of receipt.files)if(sha256(readFileSync(join(paths.installed,file.path)))!==file.sha256)throw Error('Post-install verification failed');
      if(runtimeRecords(runtime).length>0)await stop(runtime).catch(()=>{});
      setPlugin(paths,{...previous,enabled:true});
      if(verify)await verify({paths,version:payload.version});
      assertPinnedPath(paths,launcherStatePath);
      let launcherResult=null;
      let skipLauncherConfig=false;
      if(verify&&process.platform!=='darwin'&&existsSync(launcherStatePath)){
        try{
          const ls=JSON.parse(readFileSync(launcherStatePath,'utf8'));
          if((Array.isArray(ls?.shortcuts)&&ls.shortcuts.length>0)||(Array.isArray(ls?.desktopEntries)&&ls.desktopEntries.length>0))skipLauncherConfig=true;
        }catch{}
      }
      if(!skipLauncherConfig){try{launcherResult=configureLaunchers({home:paths.home,dataDir:paths.data});}catch{}}
      if(!retainBackup&&moved)removeTree(paths.root,assertPinnedPath(paths,dirname(backup)));
      try{
        const statePath=assertPinnedPath(paths,join(paths.data,'update-state.json'));
        if(existsSync(statePath)){
          const prev=JSON.parse(readFileSync(statePath,'utf8'));
          if(['completed','failed','rolled-back'].includes(prev?.status))unlinkSync(statePath);
        }
      }catch{}
      clearMarker();
      return{version:payload.version,destination:paths.installed,backup:moved&&retainBackup?backup:null,restartRequired:!verify,replacement:inPlace?'in-place':'directory',...(sidecarNode.warning?{sidecarNodeWarning:sidecarNode.warning}:{}),...(process.platform==='darwin'?{removedLegacyMacApps:launcherResult?.removedLegacyMacApps||[]}:{})};
    }catch(error){
      if(!disabled)throw error;
      setPlugin(paths,{...previous,enabled:false});await stop(assertPinnedPath(paths,runtime)).catch(()=>{});
      if(moved)checkReplacement(paths,backup,paths.installed);
      if(inPlace&&moved)synchronize(paths,backup,paths.installed);
      else{if(promoted)removeTree(paths.root,assertPinnedPath(paths,paths.installed));if(moved){mkdirSync(dirname(paths.installed),{recursive:true});await move(paths,backup,paths.installed);}}
      setPlugin(paths,previous);clearMarker();error.rolledBack=true;throw error;
    }finally{if(existsSync(assertPinnedPath(paths,stage)))removeTree(paths.root,stage);}
  });
}

function ownTelemetry(path){
  try{return readFileSync(path,'utf8').split('\n').filter(Boolean).every(line=>{
    const value=JSON.parse(line);return value.pluginId==='agy-kit'||['PreInvocation','PostInvocation'].includes(value.event)&&Number.isFinite(value.ts)&&typeof value.iso==='string'&&'invocationNum'in value&&'initialNumSteps'in value&&Object.keys(value).every(key=>['event','ts','iso','conversationId','invocationNum','initialNumSteps','modelName'].includes(key));
  });}catch{return false;}
}
function cleanBrain(paths){
  const retained=[];if(!existsSync(paths.brain))return retained;
  for(const id of readdirSync(paths.brain)){
    if(!/^[a-zA-Z0-9][a-zA-Z0-9_~-]{0,127}$/.test(id))continue;
    for(const name of ['telemetry.jsonl','powertools-telemetry.jsonl']){
      const path=join(paths.brain,id,'.system_generated','logs',name);try{assertPinnedPath(paths,path);}catch{retained.push(path);continue;}
      if(existsSync(path)){if(ownTelemetry(path))unlinkSync(path);else retained.push(path);}
    }
  }
  return retained;
}

export async function uninstallPlugin({home=homedir(),purge=true,stop=stopRuntimes}={}){
  const paths=maintenancePaths(home);assertOwnedPath(paths.root,paths.installed);
  const runtime=assertOwnedPath(paths.root,join(paths.data,'runtime'));
  assertOwnedPath(paths.root,join(paths.data,'launcher-state.json'));
  const result=await withLock(paths,async()=>{
    if(existsSync(paths.installed)&&JSON.parse(readFileSync(join(paths.installed,'plugin.json'),'utf8')).name!=='agy-kit')throw Error('Installation location contains another project');
    const receipt=existsSync(join(paths.installed,'.agy-install.json'))?JSON.parse(readFileSync(join(paths.installed,'.agy-install.json'),'utf8')):{};
    setPlugin(paths,{...previousPlugin(paths),enabled:false});await stop(runtime,{purge});
    removeTree(paths.root,assertPinnedPath(paths,paths.installed));
    changeConfig(paths,config=>{delete config.plugins?.['agy-kit'];for(const key of Object.keys(config.sidecars||{}))if(key==='agy-kit'||key.startsWith('agy-kit/'))delete config.sidecars[key];});
    const hooks=join(paths.root,'config','hooks.json');assertPinnedPath(paths,hooks);
    if(existsSync(hooks)){const config=readConfig(hooks);for(const key of Object.keys(config))if(key==='agy-kit-telemetry'||key.startsWith('agy-kit/'))delete config[key];atomicJson(hooks,config);}
    const retained=purge?cleanBrain(paths):[];
    if(purge){
      removeTree(paths.root,assertPinnedPath(paths,paths.sidecars));
      if(receipt.sourceRoot)for(const backup of receipt.legacyBackups||[]){
        const path=join(receipt.sourceRoot,'.backups',backup.name);if(!/^installed-\d{4}-[\dTZ.-]+$/.test(backup.name))continue;
        try{assertOwnedPath(join(receipt.sourceRoot,'.backups'),path);if(sha256(readFileSync(join(path,'plugin.json')))===backup.pluginHash)removeTree(join(receipt.sourceRoot,'.backups'),path);}catch{if(existsSync(path))retained.push(path);}
      }
    }
    return{removed:true,purged:purge,retained};
  });
  assertPinnedPath(paths,join(paths.data,'launcher-state.json'));
  try{restoreLaunchers({home:paths.home,dataDir:paths.data});}catch{}
  if(purge)removeTree(paths.root,assertPinnedPath(paths,paths.data));
  return result;
}
