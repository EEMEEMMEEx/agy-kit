#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

export const ACTIVE_RUST_CRATES = [
  { dir: 'fs-resilience-rs', lib: 'fs_resilience_rs' },
  { dir: 'model-store-rs', lib: 'model_store_rs' },
  { dir: 'modelstore-rs', lib: 'modelstore_rs' },
  { dir: 'node-rs', lib: 'node_rs' },
  { dir: 'node-runtime-rs', lib: 'node_runtime_rs' },
  { dir: 'patcherproviders-rs', lib: 'patcherproviders_rs' },
  { dir: 'plugin-hotpaths-rs', lib: 'plugin_hotpaths_rs' },
  { dir: 'schemavalidator-rs', lib: 'schemavalidator_rs' },
  { dir: 'utils-rs', lib: 'utils_rs' },
  { dir: 'workspace-context-rs', lib: 'workspace_context_rs' },
];

const TARGET_MAP = {
  'x86_64-pc-windows-msvc': { tag: 'win32-x64-msvc', os: 'win32' },
  'aarch64-pc-windows-msvc': { tag: 'win32-arm64-msvc', os: 'win32' },
  'aarch64-apple-darwin': { tag: 'darwin-arm64', os: 'darwin' },
  'x86_64-apple-darwin': { tag: 'darwin-x64', os: 'darwin' },
  'x86_64-unknown-linux-gnu': { tag: 'linux-x64-gnu', os: 'linux' },
  'aarch64-unknown-linux-gnu': { tag: 'linux-arm64-gnu', os: 'linux' },
  'x86_64-unknown-linux-musl': { tag: 'linux-x64-musl', os: 'linux' },
  'aarch64-unknown-linux-musl': { tag: 'linux-arm64-musl', os: 'linux' },
};

export function resolveTargetInfo(targetTriple) {
  if (targetTriple) {
    const mapped = TARGET_MAP[targetTriple];
    if (!mapped) {
      throw new Error(`Unsupported Rust target triple: ${targetTriple}`);
    }
    return { triple: targetTriple, ...mapped };
  }
  const { platform, arch } = process;
  if (platform === 'win32') {
    return { triple: null, tag: `win32-${arch}-msvc`, os: 'win32' };
  }
  if (platform === 'darwin') {
    return { triple: null, tag: `darwin-${arch}`, os: 'darwin' };
  }
  if (platform === 'linux') {
    const { isMuslLinux } = require(path.join(ROOT_DIR, 'native', 'load-native.cjs'));
    const libc = isMuslLinux() ? 'musl' : 'gnu';
    return { triple: null, tag: `linux-${arch}-${libc}`, os: 'linux' };
  }
  return { triple: null, tag: `${platform}-${arch}`, os: platform };
}

function cdylibFileName(lib, osName) {
  if (osName === 'win32') return `${lib}.dll`;
  if (osName === 'darwin') return `lib${lib}.dylib`;
  return `lib${lib}.so`;
}

export function buildRustPrebuilds({
  rootDir = ROOT_DIR,
  target = null,
  outDir = null,
  smoke = false,
} = {}) {
  const info = resolveTargetInfo(target);
  const built = [];

  for (const crate of ACTIVE_RUST_CRATES) {
    const crateDir = path.join(rootDir, 'native', crate.dir);
    if (!fs.existsSync(path.join(crateDir, 'Cargo.toml'))) {
      throw new Error(`Missing active Rust crate: ${crateDir}`);
    }

    const cargoArgs = ['build', '--release'];
    if (info.triple) {
      cargoArgs.push('--target', info.triple);
    }

    execFileSync('cargo', cargoArgs, {
      cwd: crateDir,
      stdio: 'inherit',
    });

    const targetRoot = process.env.CARGO_TARGET_DIR
      ? path.resolve(crateDir, process.env.CARGO_TARGET_DIR)
      : path.join(crateDir, 'target');
    const releaseDir = info.triple
      ? path.join(targetRoot, info.triple, 'release')
      : path.join(targetRoot, 'release');
    const srcArtifact = path.join(releaseDir, cdylibFileName(crate.lib, info.os));

    if (!fs.existsSync(srcArtifact)) {
      throw new Error(`Expected compiled cdylib not found: ${srcArtifact}`);
    }

    const nodeFileName = `${crate.lib}.${info.tag}.node`;
    const destPath = outDir
      ? path.join(path.resolve(rootDir, outDir), crate.dir, nodeFileName)
      : path.join(crateDir, nodeFileName);

    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.copyFileSync(srcArtifact, destPath);

    if (smoke && (!info.triple || info.tag === resolveTargetInfo(null).tag)) {
      const nativeMod = require(destPath);
      if (!nativeMod || typeof nativeMod !== 'object' || Object.keys(nativeMod).length === 0) {
        throw new Error(`Smoke check failed for ${crate.dir}: empty native exports in ${destPath}`);
      }
      if (!outDir) {
        const wrapperMod = require(path.join(crateDir, 'index.cjs'));
        if (!wrapperMod || typeof wrapperMod !== 'object' || Object.keys(wrapperMod).length === 0) {
          throw new Error(`Smoke check failed for ${crate.dir}: empty wrapper exports`);
        }
      }
    }

    built.push({
      crate: crate.dir,
      lib: crate.lib,
      tag: info.tag,
      file: destPath,
      bytes: fs.statSync(destPath).size,
    });
  }

  return { tag: info.tag, built };
}

function parseArgs(argv) {
  const opts = { target: null, outDir: null, smoke: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--target') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) {
        throw new Error('Missing value for --target');
      }
      opts.target = value;
    } else if (arg === '--out') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) {
        throw new Error('Missing value for --out');
      }
      opts.outDir = value;
    } else if (arg === '--smoke') {
      opts.smoke = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const opts = parseArgs(process.argv.slice(2));
  const res = buildRustPrebuilds(opts);
  console.log(`Built ${res.built.length} Rust prebuilt native module(s) for ${res.tag}`);
  for (const item of res.built) {
    console.log(`  - ${item.crate}: ${path.basename(item.file)} (${(item.bytes / 1024).toFixed(1)} KB)`);
  }
}
