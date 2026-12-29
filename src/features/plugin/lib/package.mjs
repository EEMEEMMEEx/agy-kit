import { readFileSync, readdirSync, lstatSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve, relative, dirname, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';

export const PACKAGE_ID='agy-kit';
export const PACKAGE_ITEMS=['ui','assets','rules','skills','sidecars','lib','scripts','bin','docs','package.json','plugin.json','hooks.json','mcp_config.json','project.json','README.md','README_EN.md','LICENSE'];
const BLOOD_PLUGIN_BIN_RE=/^bin\/blood\/(linux|darwin|win32)-(x64|arm64)\/agy-plugin(?:\.exe)?$/;
export function isBloodPluginBinary(name){return typeof name==='string'&&BLOOD_PLUGIN_BIN_RE.test(name);}
const optionalComponents = [
  ['mcp_config.json', 'externalSubagents'],
  ['skills/external-subagent/', 'externalSubagents'],
  ['skills/branch-session/', 'responseBranch'],
  ['rules/agents.md', 'bundledRules']
];
export function optionalComponentSetting(path) {
  const name = path.toLowerCase();
  return optionalComponents.find(([component]) => component.endsWith('/')
    ? name.startsWith(component) : name === component)?.[1];
}
export const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
export const releaseName=version=>`agy-kit-v${version}.bundle.gz`;
const versionPattern=/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const coreRequired=['package.json','plugin.json','sidecars/inspector/sidecar.json'];
const required=['package.json','plugin.json','hooks.json','mcp_config.json','project.json','lib/atomic-fs.mjs','lib/native-host.mjs','lib/native-ui.js','lib/lifecycle.mjs','lib/proxy-detect.mjs','lib/usage-sync.mjs','lib/ai-provider.mjs','lib/ai-providers-store.mjs','lib/codex-bridge.mjs','lib/external-agent.mjs','lib/worker-process.mjs','lib/model-context.mjs','lib/external-compaction.mjs','lib/relaunch-worker.mjs','lib/mac-switch-worker.mjs','lib/translator.mjs','lib/conversation-title-translator.mjs','lib/intent-predictor.mjs','lib/native-beta-ai.js','lib/native-auto-allow.mjs','lib/ssh-account.mjs','lib/ssh-accounts-store.mjs','lib/locales/vi.mjs','lib/locales/pt-BR.mjs','lib/locales/tr.mjs','lib/locales/th.mjs','scripts/update-worker.mjs','scripts/relaunch-worker.mjs','scripts/launch-macos.mjs','scripts/launch-windows.mjs','scripts/sync.mjs','scripts/external-agent-mcp.mjs','sidecars/inspector/sidecar.json','sidecars/inspector/main.mjs'];
const runtimeScripts=new Set(['install.mjs','uninstall.mjs','update-worker.mjs','relaunch-worker.mjs','relaunch-antigravity.cmd','launch-macos.mjs','launch-windows.mjs','telemetry-hook.mjs','external-agent-mcp.mjs','fork-session.mjs','build-release.mjs','sync.mjs']);

export function safePackagePath(name){
  if(typeof name!=='string'||name.length>=240||name.includes('\\')||name.includes(':')||name.startsWith('/'))return false;
  const parts=name.split('/');
  if(!parts[0]||parts[0].startsWith('.'))return false;
  return parts.every(part=>part&&part!=='.'&&part!=='..'&&!/[ .]$/.test(part)&&!/[\x00-\x1f<>"|?*]/.test(part)&&!/^(con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])(?:\.|$)/i.test(part));
}

export function sanitizePluginReadme(content, version) {
  const summary = `<p><code>v${version} | MIT License</code> &nbsp; <code>Antigravity 2.33+</code> &nbsp; <code>Node.js &gt;= 22.13</code> &nbsp; <code>Windows / macOS / Linux / WSL2</code></p>`;
  return content
    .replace(/<!--\s*plugin-badges:start\s*-->[\s\S]*?<!--\s*plugin-badges:end\s*-->/g, summary)
    .replace(/<p>\s*(?:(?:<strong>[^<]*<\/strong>)|(?:<a href="[^"]*">[^<]*<\/a>))(?:\s*\|\s*(?:(?:<strong>[^<]*<\/strong>)|(?:<a href="[^"]*">[^<]*<\/a>)))*\s*<\/p>/g, paragraph => {
      const legacyLanguageLink = /docs\/README_(?:ZH_TW|FR|JA|KO|DE|ES|RU|VI|PT_BR|TR)\.md|README_(?:ZH_TW|FR|JA|KO|DE|ES|RU|VI|PT_BR|TR)\.md|简体中文|繁體中文|Français|日本語|한국어|Deutsch|Español|Русский|Tiếng Việt|Português \(BR\)|Türkçe/;
      return legacyLanguageLink.test(paragraph) ? '' : paragraph;
    });
}

export function sourceVersion(source) {
  const pluginPkg = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'));
  try {
    const rootPkg = JSON.parse(readFileSync(join(source, '..', '..', '..', 'package.json'), 'utf8'));
    if (rootPkg?.name === 'agy-kit' && typeof rootPkg.version === 'string' && rootPkg.version) return rootPkg.version;
  } catch {}
  return pluginPkg.version;
}

export function collectPackage(source){
  const version=sourceVersion(source);
  const files=[];
  function visit(path){
    const stat=lstatSync(path);if(stat.isSymbolicLink())throw Error('Installation package must not contain symbolic links');
    if(stat.isDirectory()){for(const name of readdirSync(path).sort())visit(join(path,name));return;}
    if(!stat.isFile())throw Error('Installation package contains an unsupported file');
    const name=relative(source,path).replaceAll('\\','/');if(name.startsWith('scripts/')&&!runtimeScripts.has(name.slice(8)))return;if(name.startsWith('bin/')&&!isBloodPluginBinary(name))return;if(/^docs\/README_[A-Z_]+\.md$/.test(name))return;if(name.startsWith('docs/images/')||name.startsWith('docs/local-font/'))return;if(!safePackagePath(name))throw Error('Invalid path in installation package');
    let bytes=readFileSync(path);
    if(name==='README.md'||name==='README_EN.md')bytes=Buffer.from(sanitizePluginReadme(bytes.toString('utf8'),version),'utf8');
    files.push({path:name,sha256:sha256(bytes),data:bytes.toString('base64')});
  }
  for(const item of PACKAGE_ITEMS){try{lstatSync(join(source,item));}catch(error){if(error.code==='ENOENT')continue;throw error;}visit(join(source,item));}
  return validatePackage({format:1,id:PACKAGE_ID,version,files:files.sort((a,b)=>a.path.localeCompare(b.path))});
}

export function validatePackage(bundle,expectedVersion,{crossVersion=false}={}){
  if(bundle?.format!==1||bundle.id!==PACKAGE_ID||!versionPattern.test(bundle.version)||expectedVersion&&bundle.version!==expectedVersion||!Array.isArray(bundle.files)||bundle.files.length>2000)throw Error('Invalid installation package metadata');
  const names=new Set(),directories=new Set();let size=0;
  for(const file of bundle.files){
    if(!safePackagePath(file.path)||!/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(file.data||''))throw Error('Installation package contains an invalid path or file data');
    const name=file.path.normalize('NFC').toLowerCase();
    if(names.has(name))throw Error('Installation package contains duplicate paths');
    if(directories.has(name))throw Error('Installation package contains conflicting file and directory paths');
    for(let slash=name.indexOf('/');slash!==-1;slash=name.indexOf('/',slash+1)){
      const prefix=name.slice(0,slash);
      if(names.has(prefix))throw Error('Installation package contains conflicting file and directory paths');
      directories.add(prefix);
    }
    names.add(name);const bytes=Buffer.from(file.data,'base64');size+=bytes.length;
    if(size>48*1024*1024||sha256(bytes)!==file.sha256)throw Error('Installation package verification failed');
  }
  for(const name of (crossVersion?coreRequired:required))if(!names.has(name.toLowerCase()))throw Error('Installation package is missing required file: '+name);
  const json=name=>{const entry=bundle.files.find(file=>file.path===name);if(!entry)throw Error('Installation package is missing required file: '+name);return JSON.parse(Buffer.from(entry.data,'base64').toString('utf8'));};
  for(const name of ['package.json','plugin.json']){const value=json(name);if(value.name!==PACKAGE_ID||value.version!==bundle.version)throw Error('Installation package version mismatch');}
  if(json('sidecars/inspector/sidecar.json').env?.AGY_KIT_VERSION!==bundle.version)throw Error('Sidecar process version mismatch');
  return bundle;
}

export function encodePackage(bundle){return gzipSync(Buffer.from(JSON.stringify(validatePackage(bundle))),{level:9});}
export function decodePackage(bytes,version,options){return validatePackage(JSON.parse(gunzipSync(bytes,{maxOutputLength:72*1024*1024}).toString('utf8')),version,options);}
function assertPackageTarget(root,parts){
  let current=root;
  for(let i=0;i<parts.length;i++){
    current=join(current,parts[i]);
    const stat=lstatSync(current,{throwIfNoEntry:false});
    if(!stat)continue;
    if(stat.isSymbolicLink())throw Error('Installation package target path contains a symbolic link');
    if(i<parts.length-1&&!stat.isDirectory())throw Error('Installation package target path is not a directory');
    if(i===parts.length-1&&stat.isDirectory())throw Error('Installation package target path is not a file');
  }
}
export function writePackage(bundle,destination,options){
  validatePackage(bundle,undefined,options);
  const root=resolve(destination);
  let probe=root,probeStat=lstatSync(probe,{throwIfNoEntry:false});
  while(!probeStat&&dirname(probe)!==probe){probe=dirname(probe);probeStat=lstatSync(probe,{throwIfNoEntry:false});}
  if(probeStat?.isSymbolicLink())throw Error('Installation package target path contains a symbolic link');
  if(probeStat&&!probeStat.isDirectory())throw Error('Installation package target path is not a directory');
  const targets=bundle.files.map(file=>{
    const parts=file.path.split('/'),path=resolve(root,...parts),rel=relative(root,path);
    if(rel.startsWith('..')||isAbsolute(rel))throw Error('Installation package path escapes the allowed root');
    assertPackageTarget(root,parts);
    return {file,path};
  });
  mkdirSync(root,{recursive:true});
  for(const {file,path} of targets){mkdirSync(dirname(path),{recursive:true});writeFileSync(path,Buffer.from(file.data,'base64'),{mode:file.path.endsWith('.sh')||(isBloodPluginBinary(file.path)&&!file.path.endsWith('.exe'))?0o755:0o644});}
  return {id:PACKAGE_ID,version:bundle.version,files:bundle.files.map(({path,sha256})=>({path,sha256}))};
}
