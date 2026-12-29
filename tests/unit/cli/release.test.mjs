import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  bloodPlatformTag,
  buildReleaseManifest,
  checkVersionSync,
  packageReleaseArchives,
  sha256File,
} from '../../../scripts/release.mjs';
import { getRootDir } from '../../../src/shared/src/index.mjs';

const GIT_SH_CANDIDATES = [
  'C:\\Program Files\\Git\\bin\\sh.exe',
  'C:\\Program Files\\Git\\usr\\bin\\sh.exe',
  'C:\\Program Files (x86)\\Git\\bin\\sh.exe',
  ...(process.env.LOCALAPPDATA ? [path.join(process.env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'sh.exe')] : []),
  ...(process.env.USERPROFILE ? [path.join(process.env.USERPROFILE, 'scoop', 'apps', 'git', 'current', 'bin', 'sh.exe')] : []),
];

// Returns a POSIX shell executable: `sh` everywhere except Windows, where PATH
// and standard Git for Windows sh.exe locations are searched.
function findShBinary() {
  if (process.platform !== 'win32') return 'sh';
  const known = GIT_SH_CANDIDATES.find((candidate) => fs.existsSync(candidate));
  if (known) return known;
  try {
    const resolved = execFileSync('where.exe', ['sh.exe'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && fs.existsSync(line));
    if (resolved) return resolved;
  } catch {
    // Fall through to null when sh.exe is not on PATH.
  }
  return null;
}

// Converts a Windows path into a form Git Bash can open from an argument.
function toPosixPath(value) {
  return value.replace(/\\/g, '/');
}

test('release version sync passes across owned workspace manifests', () => {
  const res = checkVersionSync();
  assert.equal(res.ok, true);
  assert.deepEqual(res.mismatches, []);

  const rootDir = getRootDir();
  const version = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')).version;
  const bloodManifests = fs
    .readdirSync(path.join(rootDir, 'blood'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `blood/${entry.name}/package.blood`)
    .filter((rel) => fs.existsSync(path.join(rootDir, rel)));
  assert.equal(bloodManifests.length, 7);
  for (const rel of bloodManifests) {
    const raw = fs.readFileSync(path.join(rootDir, rel), 'utf8');
    const match = raw.match(/^\s*version:\s*"([^"]+)"/m);
    assert.equal(match?.[1], version, `${rel} must match root package.json version`);
  }
  const sharedLib = fs.readFileSync(path.join(rootDir, 'blood/agy_shared/src/lib.blood'), 'utf8');
  assert.equal(sharedLib.match(/KIT_VERSION_FALLBACK: str = "([^"]+)"/)?.[1], version);
});

test('plugin About version and update endpoint resolve from the agy-kit repository', () => {
  const rootDir = getRootDir();
  const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');
  const version = JSON.parse(read('package.json')).version;
  const pluginPkg = JSON.parse(read('src/features/plugin/package.json'));
  const pluginJson = JSON.parse(read('src/features/plugin/plugin.json'));
  const project = JSON.parse(read('src/features/plugin/project.json'));
  const sidecar = JSON.parse(read('src/features/plugin/sidecars/inspector/sidecar.json'));

  assert.equal(pluginPkg.version, version);
  assert.equal(pluginJson.version, version);
  assert.equal(pluginJson.displayName, 'Agy Kit');
  assert.equal(project.name, 'Agy Kit');
  assert.equal(project.githubUrl, 'https://github.com/EEMEEMMEEx/agy-kit');
  assert.equal(sidecar.env.AGY_KIT_VERSION, version);
  assert.match(read('src/shared/src/generated-version.mjs'), new RegExp(`export const KIT_VERSION = ['"]${version}['"];`));
  assert.match(read('src/features/plugin/lib/native-host.mjs'), /globalThis\.__agyKitVersion=/);
  assert.match(read('src/features/plugin/lib/native-ui.js'), /globalThis\.__agyKitVersion/);
  assert.match(read('src/features/plugin/lib/native-client.js'), /globalThis\.__agyKitVersion/);
});

test('buildReleaseManifest writes valid checksums for installers and CLI', () => {
  const tmpOut = path.join(os.tmpdir(), `agy-kit-manifest-${process.pid}.json`);
  const { outPath, manifest } = buildReleaseManifest(undefined, tmpOut);
  try {
    assert.equal(manifest.name, 'agy-kit');
    assert.match(manifest.version, /^\d+\.\d+\.\d+/);
    assert.equal(manifest.assets.length, 3);
    for (const asset of manifest.assets) {
      assert.match(asset.sha256, /^[a-f0-9]{64}$/);
      assert.ok(asset.bytes > 0);
    }
    assert.ok(Array.isArray(manifest.nativeBlood?.binaries));
    for (const bin of manifest.nativeBlood.binaries) {
      assert.match(bin.sha256, /^[a-f0-9]{64}$/);
      assert.ok(bin.bytes > 0);
    }
    assert.equal(fs.existsSync(outPath), true);
  } finally {
    fs.rmSync(outPath, { force: true });
  }
});

test('packageReleaseArchives creates .tar.gz, .zip, and matching SHA256SUMS.txt without node_modules', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-pkg-'));
  try {
    const res = packageReleaseArchives(getRootDir(), tmpDir);
    assert.equal(res.assets.length, 4);
    assert.equal(fs.existsSync(res.checksumPath), true);
    assert.equal(fs.existsSync(res.manifestPath), true);

    const sumsText = fs.readFileSync(res.checksumPath, 'utf8').trim().split(/\r?\n/);
    assert.equal(sumsText.length, 4);
    for (const line of sumsText) {
      const m = line.match(/^([a-f0-9]{64})  (.+)$/);
      assert.ok(m, `invalid SHA256SUMS line: ${line}`);
      const [, expectedHash, fileName] = m;
      const fullPath = path.join(tmpDir, fileName);
      assert.equal(fs.existsSync(fullPath), true);
      assert.equal(sha256File(fullPath), expectedHash);
    }

    const tarName = `agy-kit-${res.tag}.tar.gz`;
    const tarEntries = execFileSync('tar', ['-tzf', path.join(tmpDir, tarName)], { encoding: 'utf8' });
    assert.match(tarEntries, /agy-kit\/bin\/agy-kit\.mjs/);
    assert.match(tarEntries, /agy-kit\/native\/load-native\.cjs/);
    assert.match(tarEntries, /agy-kit\/native\/utils-rs\/index\.cjs/);
    assert.match(tarEntries, /agy-kit\/native\/workspace-context-rs\/index\.cjs/);
    assert.match(tarEntries, /agy-kit\/workspace\.blood/);
    assert.match(tarEntries, /agy-kit\/blood\/agy_plugin\/package\.blood/);
    assert.match(tarEntries, /agy-kit\/blood\/agy_plugin\/src\/progress\.blood/);
    assert.doesNotMatch(tarEntries, /(^|\/)node_modules\//);
    assert.doesNotMatch(tarEntries, /(^|\/)(scratch|backups)\//);
    assert.doesNotMatch(tarEntries, /agy-kit\/native\/[^/]+\/(src|target)\//);
    assert.equal(res.nativePrebuilds.crates.length, 10);
    const bloodTag = bloodPlatformTag();
    assert.equal(res.nativeBlood.tag, bloodTag);
    const expectedBloodBins = ['agy-kit', 'agy-patcher', 'agy-gateway', 'agy-plugin'].map(
      (base) => `agy-kit/bin/blood/${bloodTag}/${base}${process.platform === 'win32' ? '.exe' : ''}`,
    );
    if (expectedBloodBins.every((rel) => fs.existsSync(path.join(getRootDir(), 'target', 'blood', path.basename(rel))))) {
      assert.equal(res.nativeBlood.binaries.length, 4);
      for (const rel of expectedBloodBins) {
        assert.ok(tarEntries.includes(rel), `release archive must stage ${rel}`);
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('packageReleaseArchives stages multi-platform Blood binaries and enforces requiredBloodPlatforms', () => {
  const rootDir = getRootDir();
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-blood-multi-'));
  const outDir = path.join(fixtureRoot, 'dist', 'release');
  try {
    // Copy minimal manifests and files required for checkVersionSync + packageReleaseArchives
    for (const rel of [
      'package.json',
      'install.ps1',
      'install.sh',
      'src/shared/package.json',
      'src/shared/src/generated-version.mjs',
      'src/features/plugin/package.json',
      'src/features/plugin/plugin.json',
      'src/features/plugin/sidecars/inspector/sidecar.json',
      'native/gateway/Cargo.toml',
      'native/cli/Cargo.toml',
      'native/patcher-cli/Cargo.toml',
      'blood/agy_shared/package.blood',
      'blood/agy_shared/src/lib.blood',
      'blood/agy_core/package.blood',
      'blood/agy_cli/package.blood',
      'blood/agy_asar/package.blood',
      'blood/agy_patcher/package.blood',
      'blood/agy_gateway/package.blood',
      'blood/agy_plugin/package.blood',
    ]) {
      const src = path.join(rootDir, rel);
      const dst = path.join(fixtureRoot, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
    }

    const platforms = ['linux-x64', 'linux-arm64', 'win32-x64', 'darwin-arm64'];
    for (const pTag of platforms) {
      const ext = pTag.startsWith('win32-') ? '.exe' : '';
      const dir = path.join(fixtureRoot, 'target', 'blood', pTag);
      fs.mkdirSync(dir, { recursive: true });
      for (const base of ['agy-kit', 'agy-patcher', 'agy-gateway', 'agy-plugin']) {
        fs.writeFileSync(path.join(dir, `${base}${ext}`), `stub-${pTag}-${base}`);
      }
    }

    const res = packageReleaseArchives(fixtureRoot, outDir, {
      requirePrebuilds: false,
      requireBlood: true,
      requiredBloodPlatforms: ['linux-x64', 'linux-arm64', 'win32-x64'],
    });
    assert.deepEqual(res.nativeBlood.platforms, ['darwin-arm64', 'linux-arm64', 'linux-x64', 'win32-x64']);
    assert.equal(res.nativeBlood.binaries.length, 16);

    const tarEntries = execFileSync('tar', ['-tzf', path.join(outDir, `agy-kit-${res.tag}.tar.gz`)], { encoding: 'utf8' });
    assert.match(tarEntries, /agy-kit\/bin\/blood\/win32-x64\/agy-kit\.exe/);
    assert.match(tarEntries, /agy-kit\/bin\/blood\/linux-arm64\/agy-gateway/);
    assert.match(tarEntries, /agy-kit\/bin\/blood\/darwin-arm64\/agy-plugin/);

    assert.throws(
      () =>
        packageReleaseArchives(fixtureRoot, outDir, {
          requirePrebuilds: false,
          requireBlood: true,
          requiredBloodPlatforms: ['linux-x64', 'win32-arm64'],
        }),
      /Missing required Blood release platform\(s\): win32-arm64/,
    );
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('native/load-native.cjs resolves platform candidates and throws MODULE_NOT_FOUND when missing', async () => {
  const { createRequire } = await import('node:module');
  const req = createRequire(import.meta.url);
  const loadNative = req(path.join(getRootDir(), 'native', 'load-native.cjs'));
  const candidates = loadNative.getPlatformCandidates('utils_rs');
  assert.ok(candidates.length >= 2);
  assert.equal(candidates[candidates.length - 1], 'utils_rs.node');
  assert.throws(
    () => loadNative(os.tmpdir(), 'nonexistent_test_crate_rs'),
    (err) => err && err.code === 'MODULE_NOT_FOUND',
  );
});

test('plugin shared bundle resolves rust bridge paths from the repository root', async () => {
  const rootDir = getRootDir();
  const purePath = path.join(rootDir, 'src', 'features', 'plugin', 'lib', '_shared', 'pure.mjs');
  if (!fs.existsSync(purePath)) {
    execFileSync(process.execPath, [path.join(rootDir, 'scripts', 'vendor-shared.mjs')], {
      cwd: rootDir,
      stdio: 'pipe',
    });
  }
  const pureText = fs.readFileSync(purePath, 'utf8');
  const bridgeMatch = pureText.match(/((?:\.\.\/)+native\/model-store-rs\/index\.cjs)/);

  assert.ok(bridgeMatch, 'plugin shared bundle must contain the model-store Rust bridge path');
  assert.equal(bridgeMatch[1], '../../../../../native/model-store-rs/index.cjs');
  const resolvedBridge = path.resolve(path.dirname(purePath), bridgeMatch[1]);
  assert.equal(resolvedBridge, path.join(rootDir, 'native', 'model-store-rs', 'index.cjs'));
  assert.equal(fs.existsSync(resolvedBridge), true);

  const { createRequire } = await import('node:module');
  const req = createRequire(import.meta.url);
  const loadNative = req(path.join(rootDir, 'native', 'load-native.cjs'));
  const crateDir = path.dirname(resolvedBridge);
  const hasLocalNative = loadNative
    .getPlatformCandidates('model_store_rs')
    .some((candidate) => fs.existsSync(path.join(crateDir, candidate)));

  const previousMode = process.env.RUST_ANYTHING_MODE;
  if (hasLocalNative) {
    process.env.RUST_ANYTHING_MODE = 'new';
  }
  try {
    const mod = await import(`${pathToFileURL(purePath).href}?release-test`);
    assert.equal(typeof mod.redactModelRecord, 'function');
  } finally {
    if (previousMode === undefined) delete process.env.RUST_ANYTHING_MODE;
    else process.env.RUST_ANYTHING_MODE = previousMode;
  }
});

test('one-liner installers pass syntax checks and enforce SHA-256 verification', () => {
  const rootDir = getRootDir();
  const ps1 = fs.readFileSync(path.join(rootDir, 'install.ps1'), 'utf8');
  const sh = fs.readFileSync(path.join(rootDir, 'install.sh'), 'utf8');

  assert.match(ps1, /SHA256SUMS\.txt/);
  assert.match(ps1, /Get-FileHash/);
  assert.match(sh, /SHA256SUMS\.txt/);
  assert.match(sh, /compute_sha256/);

  if (process.platform === 'win32') {
    execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        `$err = $null; [System.Management.Automation.Language.Parser]::ParseFile('${path.join(rootDir, 'install.ps1').replace(/'/g, "''")}', [ref]$null, [ref]$err) | Out-Null; if ($err.Count -gt 0) { Write-Error ($err | Out-String); exit 1 }`,
      ],
      { stdio: 'pipe' },
    );
  }

  const shBinary = findShBinary();
  assert.ok(shBinary, 'install.sh syntax check requires a POSIX sh (install Git for Windows)');
  execFileSync(shBinary, ['-n', toPosixPath(path.join(rootDir, 'install.sh'))], { stdio: 'pipe' });
});

test('patcher runtime dependencies (@electron/asar, typescript) are declared for production installs', () => {
  const rootDir = getRootDir();
  const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const lockfile = JSON.parse(fs.readFileSync(path.join(rootDir, 'package-lock.json'), 'utf8'));

  for (const dep of ['@electron/asar', 'typescript']) {
    assert.ok(rootPkg.dependencies?.[dep], `${dep} must be in root package.json dependencies`);
    assert.equal(rootPkg.devDependencies?.[dep], undefined, `${dep} must not remain in devDependencies`);
    const lockEntry = lockfile.packages?.[`node_modules/${dep}`];
    assert.ok(lockEntry, `${dep} must exist in root package-lock.json`);
    assert.notEqual(lockEntry.dev, true, `${dep} must not be marked dev-only in package-lock.json`);
  }
});

test('installers guard AGY_KIT_HOME with a marker check and atomic .new/.old swap', () => {
  const rootDir = getRootDir();
  const ps1 = fs.readFileSync(path.join(rootDir, 'install.ps1'), 'utf8');
  const sh = fs.readFileSync(path.join(rootDir, 'install.sh'), 'utf8');

  for (const [name, text] of [['install.sh', sh], ['install.ps1', ps1]]) {
    assert.match(text, /\.agy-kit-install/, `${name} must read/write the .agy-kit-install marker`);
    assert.match(text, /\.new\./, `${name} must stage payloads at <dir>.new.<id>`);
    assert.match(text, /\.old\./, `${name} must park previous installs at <dir>.old.<id>`);
    assert.match(text, /AGY_KIT_HOME/, `${name} guard errors must mention AGY_KIT_HOME`);
    assert.match(text, /packages[\\/]cli[\\/]bin[\\/]agy-kit\.mjs/, `${name} must detect a legacy payload`);
  }

  // Symlinked / reparse-point install roots are refused in both installers.
  assert.match(sh, /assert_not_symlink/);
  assert.match(sh, /\[ -L "\$agy_path" \]/);
  assert.match(ps1, /Test-ReparsePoint/);
  assert.match(ps1, /\[System\.IO\.FileAttributes\]::ReparsePoint/);

  // Nothing may be deleted or moved before the guard runs.
  assert.doesNotMatch(sh, /rm -rf "\$install_dir"/);
  assert.doesNotMatch(ps1, /Remove-Item -LiteralPath \$installDir -Recurse -Force/);
  assert.ok(
    sh.indexOf('assert_replaceable_install_dir "$install_dir"') <
      sh.indexOf('replace_install_dir "$payload_dir" "$install_dir"'),
    'install.sh must run the marker guard before the swap',
  );
  assert.ok(
    ps1.indexOf('Assert-ReplaceableInstallDir -Path $installDir') <
      ps1.indexOf('Install-PayloadAtomically -PayloadDir'),
    'install.ps1 must run the marker guard before the swap',
  );
});

// Extracts the helper functions of install.sh (everything except the final
// `main "$@"` entrypoint) and exercises them in a POSIX shell.
const SH_SWAP_HARNESS = String.raw`set -eu
install_path=$1
work=$2

fail() { printf 'FAIL: %s\n' "$1" >&2; exit 1; }
assert_eq() { [ "$1" = "$2" ] || fail "expected [$2], got [$1]"; }
assert_present() { if [ ! -e "$1" ]; then fail "missing path: $1"; fi; }
assert_absent() { if [ -e "$1" ]; then fail "unexpected path: $1"; fi; }

lib=$work/install.lib.sh
grep -v '^main "\$@"$' "$install_path" > "$lib"
if grep -q '^main "\$@"$' "$lib"; then fail 'entrypoint was not stripped from the library copy'; fi

agy_runtime=$(command -v node)
. "$lib"

# --- trailing separator normalization ------------------------------------
assert_eq "$(normalize_install_dir '/tmp/agy-kit///')" '/tmp/agy-kit'
assert_eq "$(normalize_install_dir '/tmp/agy-kit')" '/tmp/agy-kit'
assert_eq "$(normalize_install_dir '/')" '/'
assert_eq "$(normalize_install_dir '//')" '/'
assert_eq "$(normalize_install_dir 'C:\')" 'C:\'
assert_eq "$(normalize_install_dir 'C:\agy-kit\')" 'C:\agy-kit'
assert_eq "$(normalize_install_dir 'C:/agy-kit/')" 'C:/agy-kit'

# --- marker guard --------------------------------------------------------
foreign=$work/foreign
mkdir -p "$foreign"
printf 'precious\n' > "$foreign/keep.txt"
set +e
( assert_replaceable_install_dir "$foreign" ) 2> "$work/foreign.err"
guard_status=$?
set -e
if [ "$guard_status" -eq 0 ]; then fail 'guard must refuse a foreign directory'; fi
assert_present "$foreign/keep.txt"
grep -q 'AGY_KIT_HOME' "$work/foreign.err" || fail 'guard error must mention AGY_KIT_HOME'

marker_dir=$work/marker-dir
mkdir -p "$marker_dir"
printf 'name=agy-kit\n' > "$marker_dir/.agy-kit-install"
assert_replaceable_install_dir "$marker_dir" || fail 'marker directory must be replaceable'

legacy_dir=$work/legacy-dir
mkdir -p "$legacy_dir/packages/cli/bin"
printf '{"name":"agy-kit"}\n' > "$legacy_dir/package.json"
printf '// stub\n' > "$legacy_dir/packages/cli/bin/agy-kit.mjs"
assert_replaceable_install_dir "$legacy_dir" || fail 'legacy agy-kit payload must be replaceable'

fake_dir=$work/fake-dir
mkdir -p "$fake_dir/packages/cli/bin"
printf '{"name":"not-agy-kit"}\n' > "$fake_dir/package.json"
printf '// stub\n' > "$fake_dir/packages/cli/bin/agy-kit.mjs"
set +e
( assert_replaceable_install_dir "$fake_dir" ) 2>/dev/null
fake_status=$?
set -e
if [ "$fake_status" -eq 0 ]; then fail 'foreign package.json name must be refused'; fi

empty_dir=$work/empty-dir
mkdir -p "$empty_dir"
assert_replaceable_install_dir "$empty_dir" || fail 'empty directory must be replaceable'

# --- atomic swap over an existing installation ---------------------------
swap_root=$work/swap
mkdir -p "$swap_root"
payload=$swap_root/payload
mkdir -p "$payload"
printf 'new\n' > "$payload/new.txt"
write_install_marker "$payload" 'v9.9.9'
assert_present "$payload/.agy-kit-install"
grep -q 'name=agy-kit' "$payload/.agy-kit-install" || fail 'marker must identify agy-kit'

target=$swap_root/target
mkdir -p "$target"
printf 'old\n' > "$target/old.txt"
printf 'name=agy-kit\n' > "$target/.agy-kit-install"

replace_install_dir "$payload" "$target"
assert_present "$target/new.txt"
assert_absent "$target/old.txt"
assert_absent "$payload"
leftovers=$(ls -1 "$swap_root" | grep -E '\.(new|old)\.' || true)
if [ -n "$leftovers" ]; then fail "staging directories not cleaned: $leftovers"; fi

# --- atomic swap into a fresh directory ----------------------------------
fresh_payload=$swap_root/fresh-payload
mkdir -p "$fresh_payload"
printf 'fresh\n' > "$fresh_payload/new.txt"
replace_install_dir "$fresh_payload" "$swap_root/fresh-target"
assert_present "$swap_root/fresh-target/new.txt"
fresh_leftovers=$(ls -1 "$swap_root" | grep -E 'fresh-target\.(new|old)\.' || true)
if [ -n "$fresh_leftovers" ]; then fail "fresh install left staging paths: $fresh_leftovers"; fi

# --- rollback when activation fails --------------------------------------
rb_root=$work/rollback
mkdir -p "$rb_root"
rb_payload=$rb_root/payload
mkdir -p "$rb_payload"
printf 'new\n' > "$rb_payload/new.txt"
rb_target=$rb_root/target
mkdir -p "$rb_target"
printf 'old\n' > "$rb_target/old.txt"
printf 'name=agy-kit\n' > "$rb_target/.agy-kit-install"
fail_once=$work/activation.flag

mv() {
  if [ "$#" -eq 2 ] && [ "$2" = "$rb_target" ] && [ ! -f "$fail_once" ]; then
    : > "$fail_once"
    return 1
  fi
  command mv "$@"
}

set +e
( replace_install_dir "$rb_payload" "$rb_target" ) 2> "$work/rollback.err"
rollback_status=$?
set -e
if [ "$rollback_status" -eq 0 ]; then fail 'activation failure must abort the install'; fi
assert_present "$rb_target/old.txt"
assert_absent "$rb_target/new.txt"
grep -q 'rolling back' "$work/rollback.err" || fail 'rollback failure must be reported'
rb_leftovers=$(ls -1 "$rb_root" | grep -E 'target\.(new|old)\.' || true)
if [ -n "$rb_leftovers" ]; then fail "rollback left staging paths: $rb_leftovers"; fi

# --- symbolic link refusal (skipped where ln -s cannot create links) -----
link_root=$work/link
mkdir -p "$link_root/real"
symlink_check=skipped
ln -s "$link_root/real" "$link_root/link" 2>/dev/null || true
if [ -L "$link_root/link" ]; then
  set +e
  ( assert_not_symlink "$link_root/link" ) 2> "$work/link.err"
  link_status=$?
  set -e
  if [ "$link_status" -eq 0 ]; then fail 'a symlinked AGY_KIT_HOME must be refused'; fi
  grep -q 'AGY_KIT_HOME' "$work/link.err" || fail 'symlink error must mention AGY_KIT_HOME'
  symlink_check=ok
fi

printf 'SH_SWAP_HARNESS_OK symlink=%s\n' "$symlink_check"
`;

test(
  'install.sh refuses a foreign AGY_KIT_HOME and swaps .new/.old with rollback',
  { skip: findShBinary() ? false : 'POSIX sh not available' },
  () => {
    const shBinary = findShBinary();
    const rootDir = getRootDir();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-sh-swap-'));
    try {
      const harnessPath = path.join(tmpDir, 'harness.sh');
      fs.writeFileSync(harnessPath, SH_SWAP_HARNESS, 'utf8');
      const out = execFileSync(
        shBinary,
        [toPosixPath(harnessPath), toPosixPath(path.join(rootDir, 'install.sh')), toPosixPath(tmpDir)],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
      assert.match(out, /SH_SWAP_HARNESS_OK/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  },
);

// Evaluates only the helper functions of install.ps1 (never the entrypoint) so
// the guard and swap logic can be exercised without any network access.
const PS1_SWAP_HARNESS = String.raw`param([Parameter(Mandatory=$true)][string]$InstallScript)
$ErrorActionPreference = 'Stop'

$tokens = $null
$parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($InstallScript, [ref]$tokens, [ref]$parseErrors)
if ($parseErrors.Count -gt 0) { throw "install.ps1 has parse errors: $($parseErrors | Out-String)" }

$definitions = @($ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $true))
if ($definitions.Count -lt 6) { throw "expected installer helper functions, found $($definitions.Count)" }
$library = (($definitions | ForEach-Object { $_.Extent.Text }) -join [Environment]::NewLine)
. ([scriptblock]::Create($library))

# Piped mode turns Fail-Installer into a terminating error instead of exit 1.
$script:isPiped = $true
$script:checks = 0

function Check([bool]$Condition, [string]$Message) {
  if (-not $Condition) { throw "check failed: $Message" }
  $script:checks++
}

$work = Join-Path ([System.IO.Path]::GetTempPath()) ('agy-kit-ps1-guard-' + [System.Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work -Force | Out-Null
try {
  Check ((Normalize-InstallPath -Path 'C:\agy-kit\\') -eq 'C:\agy-kit') 'normalize collapses trailing backslashes'
  Check ((Normalize-InstallPath -Path 'C:\agy-kit\') -eq 'C:\agy-kit') 'normalize trims one trailing backslash'
  Check ((Normalize-InstallPath -Path '/tmp/agy-kit///') -eq '/tmp/agy-kit') 'normalize collapses trailing slashes'
  Check ((Normalize-InstallPath -Path '/') -eq '/') 'normalize preserves the root separator'
  Check ((Normalize-InstallPath -Path 'C:\') -eq 'C:\') 'normalize preserves a drive root'
  Check ((Normalize-InstallPath -Path 'C:') -eq 'C:\') 'normalize restores a drive root separator'

  $foreign = Join-Path $work 'foreign'
  New-Item -ItemType Directory -Path $foreign -Force | Out-Null
  Set-Content -LiteralPath (Join-Path $foreign 'keep.txt') -Value 'precious' -Encoding ASCII
  $guardMessage = ''
  $refused = $false
  try { Assert-ReplaceableInstallDir -Path $foreign } catch { $refused = $true; $guardMessage = "$_" }
  Check $refused 'guard refuses a foreign directory'
  Check ($guardMessage -match 'AGY_KIT_HOME') 'guard error mentions AGY_KIT_HOME'
  Check (Test-Path -LiteralPath (Join-Path $foreign 'keep.txt')) 'guard keeps foreign content intact'

  $markerDir = Join-Path $work 'marker-dir'
  New-Item -ItemType Directory -Path $markerDir -Force | Out-Null
  Set-Content -LiteralPath (Join-Path $markerDir '.agy-kit-install') -Value 'name=agy-kit' -Encoding ASCII
  Assert-ReplaceableInstallDir -Path $markerDir
  Check $true 'marker directory is replaceable'

  $legacyDir = Join-Path $work 'legacy-dir'
  New-Item -ItemType Directory -Path (Join-Path $legacyDir 'packages\cli\bin') -Force | Out-Null
  Set-Content -LiteralPath (Join-Path $legacyDir 'package.json') -Value '{"name":"agy-kit"}' -Encoding ASCII
  Set-Content -LiteralPath (Join-Path $legacyDir 'packages\cli\bin\agy-kit.mjs') -Value '// stub' -Encoding ASCII
  Assert-ReplaceableInstallDir -Path $legacyDir
  Check $true 'legacy agy-kit payload is replaceable'

  $fakeDir = Join-Path $work 'fake-dir'
  New-Item -ItemType Directory -Path (Join-Path $fakeDir 'packages\cli\bin') -Force | Out-Null
  Set-Content -LiteralPath (Join-Path $fakeDir 'package.json') -Value '{"name":"not-agy-kit"}' -Encoding ASCII
  Set-Content -LiteralPath (Join-Path $fakeDir 'packages\cli\bin\agy-kit.mjs') -Value '// stub' -Encoding ASCII
  $fakeRefused = $false
  try { Assert-ReplaceableInstallDir -Path $fakeDir } catch { $fakeRefused = $true }
  Check $fakeRefused 'foreign package.json name is refused'

  $emptyDir = Join-Path $work 'empty-dir'
  New-Item -ItemType Directory -Path $emptyDir -Force | Out-Null
  Assert-ReplaceableInstallDir -Path $emptyDir
  Check $true 'empty directory is replaceable'

  $payload = Join-Path $work 'payload'
  New-Item -ItemType Directory -Path $payload -Force | Out-Null
  Set-Content -LiteralPath (Join-Path $payload 'new.txt') -Value 'new' -Encoding ASCII
  Write-InstallMarker -PayloadDir $payload -Version 'v9.9.9'
  Check (Test-Path -LiteralPath (Join-Path $payload '.agy-kit-install')) 'marker file is written'
  Check ((Get-Content -LiteralPath (Join-Path $payload '.agy-kit-install') -Raw) -match 'name=agy-kit') 'marker identifies agy-kit'

  $target = Join-Path $work 'target'
  New-Item -ItemType Directory -Path $target -Force | Out-Null
  Set-Content -LiteralPath (Join-Path $target 'old.txt') -Value 'old' -Encoding ASCII
  Set-Content -LiteralPath (Join-Path $target '.agy-kit-install') -Value 'name=agy-kit' -Encoding ASCII
  Install-PayloadAtomically -PayloadDir $payload -InstallDir $target
  Check (Test-Path -LiteralPath (Join-Path $target 'new.txt')) 'new payload is active'
  Check (-not (Test-Path -LiteralPath (Join-Path $target 'old.txt'))) 'previous payload is removed'
  Check (-not (Test-Path -LiteralPath $payload)) 'payload was moved out of staging'
  $leftovers = @(Get-ChildItem -LiteralPath $work -Force | Where-Object { $_.Name -match '\.(new|old)\.' })
  Check ($leftovers.Count -eq 0) 'staging directories are cleaned up'

  $freshPayload = Join-Path $work 'fresh-payload'
  New-Item -ItemType Directory -Path $freshPayload -Force | Out-Null
  Set-Content -LiteralPath (Join-Path $freshPayload 'new.txt') -Value 'fresh' -Encoding ASCII
  $freshTarget = Join-Path $work 'fresh-target'
  Install-PayloadAtomically -PayloadDir $freshPayload -InstallDir $freshTarget
  Check (Test-Path -LiteralPath (Join-Path $freshTarget 'new.txt')) 'fresh install lands in place'

  $rbPayload = Join-Path $work 'rb-payload'
  New-Item -ItemType Directory -Path $rbPayload -Force | Out-Null
  Set-Content -LiteralPath (Join-Path $rbPayload 'new.txt') -Value 'new' -Encoding ASCII
  $rbTarget = Join-Path $work 'rb-target'
  New-Item -ItemType Directory -Path $rbTarget -Force | Out-Null
  Set-Content -LiteralPath (Join-Path $rbTarget 'old.txt') -Value 'old' -Encoding ASCII
  Set-Content -LiteralPath (Join-Path $rbTarget '.agy-kit-install') -Value 'name=agy-kit' -Encoding ASCII

  $script:failActivation = $true
  $script:failTarget = $rbTarget
  function Move-Item {
    param($LiteralPath, $Destination, $ErrorAction)
    if ($script:failActivation -and "$Destination" -eq "$script:failTarget") {
      $script:failActivation = $false
      throw 'simulated activation failure'
    }
    Microsoft.PowerShell.Management\Move-Item -LiteralPath $LiteralPath -Destination $Destination -ErrorAction Stop
  }

  $rollbackFailed = $false
  $rollbackMessage = ''
  try { Install-PayloadAtomically -PayloadDir $rbPayload -InstallDir $rbTarget } catch { $rollbackFailed = $true; $rollbackMessage = "$_" }
  Check $rollbackFailed 'activation failure aborts the install'
  Check ($rollbackMessage -match 'restored') 'rollback outcome is reported'
  Check (Test-Path -LiteralPath (Join-Path $rbTarget 'old.txt')) 'rollback restores the previous installation'
  Check (-not (Test-Path -LiteralPath (Join-Path $rbTarget 'new.txt'))) 'new payload is not active after rollback'
  $rbLeftovers = @(Get-ChildItem -LiteralPath $work -Force | Where-Object { $_.Name -match '^rb-target\.(new|old)\.' })
  Check ($rbLeftovers.Count -eq 0) 'rollback cleans staging directories'

  $realDir = Join-Path $work 'real'
  New-Item -ItemType Directory -Path $realDir -Force | Out-Null
  Set-Content -LiteralPath (Join-Path $realDir 'keep.txt') -Value 'keep' -Encoding ASCII
  $junction = Join-Path $work 'junction'
  $junctionCreated = $false
  try {
    New-Item -ItemType Junction -Path $junction -Target $realDir -ErrorAction Stop | Out-Null
    $junctionCreated = $true
  } catch {
    $junctionCreated = $false
  }
  if ($junctionCreated) {
    Check (Test-ReparsePoint -Path $junction) 'junction is detected as a reparse point'
    $junctionRefused = $false
    try { Assert-ReplaceableInstallDir -Path $junction } catch { $junctionRefused = $true }
    Check $junctionRefused 'reparse point AGY_KIT_HOME is refused'
    Check (Test-Path -LiteralPath (Join-Path $realDir 'keep.txt')) 'reparse point target is untouched'
  }

  Write-Output "PS_SWAP_HARNESS_OK $script:checks"
} finally {
  if (Test-Path -LiteralPath $work) {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
  }
}
`;

test(
  'install.ps1 refuses a foreign AGY_KIT_HOME and swaps .new/.old with rollback',
  { skip: process.platform !== 'win32' },
  () => {
    const rootDir = getRootDir();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-ps1-guard-'));
    try {
      const harnessPath = path.join(tmpDir, 'verify-installers.ps1');
      fs.writeFileSync(harnessPath, PS1_SWAP_HARNESS, 'utf8');
      const out = execFileSync(
        'powershell',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', harnessPath, '-InstallScript', path.join(rootDir, 'install.ps1')],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
      assert.match(out, /PS_SWAP_HARNESS_OK/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  },
);

test('install.ps1 handles CLI flags without colliding with Mode ValidateSet', { skip: process.platform !== 'win32' }, () => {
  const rootDir = getRootDir();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-ps1-'));
  try {
    fs.copyFileSync(path.join(rootDir, 'install.ps1'), path.join(tmpDir, 'install.ps1'));
    const stubCliDir = path.join(tmpDir, 'packages', 'cli', 'bin');
    fs.mkdirSync(stubCliDir, { recursive: true });
    fs.writeFileSync(
      path.join(stubCliDir, 'agy-kit.mjs'),
      'process.stdout.write(JSON.stringify(process.argv.slice(2)));\n',
    );

    const runPs1 = (command) =>
      JSON.parse(
        execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command], {
          cwd: tmpDir,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        }).trim(),
      );

    assert.deepEqual(runPs1('.\\install.ps1 --all'), ['install', '--all']);
    assert.deepEqual(runPs1('.\\install.ps1 --plugin --patch'), ['install', '--plugin', '--patch']);
    assert.deepEqual(runPs1('.\\install.ps1 -Mode Uninstall --all'), ['uninstall', '--all']);
    assert.deepEqual(runPs1('.\\install.ps1 Uninstall --all'), ['uninstall', '--all']);
    assert.deepEqual(runPs1('.\\install.ps1 --uninstall --all'), ['uninstall', '--all']);
    assert.deepEqual(runPs1('.\\install.ps1 --reapply'), ['patch', 'reapply']);
    assert.deepEqual(runPs1('.\\install.ps1 --auto --json'), ['patch', 'reapply', '--json']);
    assert.deepEqual(runPs1('.\\install.ps1 --check'), ['patch', 'reapply', '--check']);
    assert.deepEqual(runPs1('.\\install.ps1 --check --json'), ['patch', 'reapply', '--check', '--json']);
    assert.deepEqual(runPs1('.\\install.ps1 --autostart-status --json'), ['patch', 'reapply', '--autostart-status', '--json']);

    // Piped/non-checkout reapply must honor AGY_KIT_HOME instead of assuming ~/.agy-kit.
    const customHome = path.join(tmpDir, 'custom-kit');
    const customStubDir = path.join(customHome, 'packages', 'cli', 'bin');
    fs.mkdirSync(customStubDir, { recursive: true });
    fs.writeFileSync(path.join(customStubDir, 'agy-kit.mjs'), 'process.stdout.write(JSON.stringify(process.argv.slice(2)));\n');
    const noLocal = path.join(tmpDir, 'no-local');
    fs.mkdirSync(noLocal, { recursive: true });
    fs.copyFileSync(path.join(rootDir, 'install.ps1'), path.join(noLocal, 'install.ps1'));
    const customOut = execFileSync(
      'powershell',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', '.\\install.ps1 --reapply --json'],
      { cwd: noLocal, env: { ...process.env, AGY_KIT_HOME: customHome }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    assert.deepEqual(JSON.parse(customOut.trim()), ['patch', 'reapply', '--json']);

    for (const conflict of ['--all', '--plugin', '--gateway']) {
      assert.throws(() => {
        execFileSync(
          'powershell',
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `.\\install.ps1 --reapply ${conflict}`],
          { cwd: tmpDir, stdio: 'pipe' },
        );
      });
      assert.throws(() => {
        execFileSync(
          'powershell',
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `.\\install.ps1 --check ${conflict}`],
          { cwd: tmpDir, stdio: 'pipe' },
        );
      });
    }

    assert.throws(() => {
      execFileSync(
        'powershell',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', '.\\install.ps1 -Mode Invalid --all'],
        { cwd: tmpDir, stdio: 'pipe' },
      );
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('release workflow builds darwin-arm64 Blood best-effort and smoke-tests all four Blood binaries', () => {
  const workflowPath = path.join(getRootDir(), '.github', 'workflows', 'release.yml');
  const workflow = fs.readFileSync(workflowPath, 'utf8');
  assert.match(workflow, /--require-blood-platforms=linux-x64,linux-arm64,win32-x64(?:\r?\n|$)/);
  assert.doesNotMatch(workflow, /--require-blood-platforms=[^\r\n]*darwin-arm64/);
  assert.match(workflow, /requiredBloodPlatforms = \['linux-x64', 'linux-arm64', 'win32-x64'\]/);
  assert.match(workflow, /os:\s*macos-15\s*\r?\n\s*tag:\s*darwin-arm64[\s\S]*?continue_on_error:\s*true/);
  assert.match(workflow, /release:\s*\r?\n\s*needs:\s*\[build-rust-prebuilds,\s*build-blood-binaries\]\s*\r?\n\s*if:\s*\$\{\{\s*!cancelled\(\)\s*&&\s*needs\.build-rust-prebuilds\.result\s*==\s*'success'\s*\}\}/);
  assert.match(workflow, /"\$\{out\}\/agy-kit" --version/);
  assert.match(workflow, /"\$\{out\}\/agy-plugin" --version/);
  assert.match(workflow, /& \$binPath --version/);
  assert.match(workflow, /dry_run:\s*\r?\n\s*description:/);
  assert.match(workflow, /if:\s*\$\{\{\s*inputs\.dry_run == true\s*\}\}/);
  assert.match(workflow, /if:\s*\$\{\{\s*inputs\.dry_run != true\s*\}\}/);
  assert.match(workflow, /name:\s*release-dry-run-\$\{\{\s*env\.RELEASE_TAG\s*\}\}/);
});
