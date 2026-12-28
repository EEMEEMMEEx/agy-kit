import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  acquireFileLock,
  getKitVersion,
  getRootDir,
  kitPaths,
} from '../shared/src/index.mjs';

export function compareSemver(a, b) {
  const parse = (v) =>
    String(v || '0.0.0')
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

export async function checkLatestRelease({
  repo = process.env.AGY_KIT_REPO || '',
  currentVersion = getKitVersion(),
  fetcher = globalThis.fetch,
} = {}) {
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    return { checked: false, reason: 'repo-not-configured', currentVersion };
  }
  try {
    const url = `https://api.github.com/repos/${repo}/releases/latest`;
    const res = await fetcher(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `agy-kit/${currentVersion}`,
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      return { checked: false, status: res.status, reason: res.status === 403 ? 'rate-limited' : 'http-error', currentVersion };
    }
    const data = await res.json();
    const latestVersion = String(data?.tag_name || '').replace(/^v/i, '');
    if (!latestVersion) return { checked: false, reason: 'invalid-release', currentVersion };
    return {
      checked: true,
      repo,
      currentVersion,
      latestVersion,
      updateAvailable: compareSemver(latestVersion, currentVersion) > 0,
      releaseUrl: data?.html_url || '',
    };
  } catch (error) {
    return { checked: false, reason: 'network-error', error: error?.message || String(error), currentVersion };
  }
}

export function defaultRunCommand(cmd, args = [], { cwd = getRootDir(), env = process.env } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd,
      env,
      stdio: 'inherit',
      windowsHide: true,
      shell: process.platform === 'win32' && cmd === 'npm',
    });
    child.on('error', (err) => {
      console.error(err.message);
      resolve(1);
    });
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

export function parseUpdateApplyArgs(argv = []) {
  const opts = {
    dryRun: false,
    json: false,
    skipPatch: false,
    skipPlugin: false,
    skipBuild: false,
    skipGit: false,
    remote: 'origin',
    branch: 'main',
    repo: process.env.AGY_KIT_REPO || '',
    resources: '',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--skip-patch') opts.skipPatch = true;
    else if (arg === '--skip-plugin') opts.skipPlugin = true;
    else if (arg === '--skip-build') opts.skipBuild = true;
    else if (arg === '--skip-git') opts.skipGit = true;
    else if (arg === '--remote' && argv[i + 1]) {
      opts.remote = argv[i + 1];
      i += 1;
    } else if (arg === '--branch' && argv[i + 1]) {
      opts.branch = argv[i + 1];
      i += 1;
    } else if (arg === '--repo' && argv[i + 1]) {
      opts.repo = argv[i + 1];
      i += 1;
    } else if (arg === '--resources' && argv[i + 1]) {
      opts.resources = argv[i + 1];
      i += 1;
    }
  }
  return opts;
}

export async function applyKitUpdate(
  options = {},
  {
    rootDir = getRootDir(),
    lockPath = kitPaths().patchLockFile,
    runCommand = defaultRunCommand,
    fetcher = globalThis.fetch,
  } = {},
) {
  const opts = {
    dryRun: false,
    skipPatch: false,
    skipPlugin: false,
    skipBuild: false,
    skipGit: false,
    remote: 'origin',
    branch: 'main',
    repo: process.env.AGY_KIT_REPO || '',
    resources: '',
    ...options,
  };

  const currentVersion = getKitVersion({ fresh: true });
  const release = opts.repo ? await checkLatestRelease({ repo: opts.repo, currentVersion, fetcher }) : null;
  const hasGitDir = fs.existsSync(path.join(rootDir, '.git'));
  const patchResourcesArgs = opts.resources ? ['--resources', opts.resources] : [];

  const plan = [];
  if (!opts.skipPatch) {
    plan.push({
      id: 'patch-restore',
      cmd: process.execPath,
      args: [path.join(rootDir, 'src', 'features', 'patcher', 'scripts', 'deploy.mjs'), '--restore', ...patchResourcesArgs],
      cwd: path.join(rootDir, 'src', 'features', 'patcher'),
    });
  }
  if (!opts.skipGit && hasGitDir) {
    plan.push({
      id: 'git-update',
      cmd: 'git',
      args: ['pull', '--ff-only', opts.remote, opts.branch],
      cwd: rootDir,
    });
  }
  if (!opts.skipBuild) {
    plan.push({
      id: 'build',
      cmd: 'npm',
      args: ['run', 'build'],
      cwd: rootDir,
    });
  }
  if (!opts.skipPlugin) {
    plan.push({
      id: 'plugin-install',
      cmd: process.execPath,
      args: [path.join(rootDir, 'src', 'features', 'plugin', 'scripts', 'install.mjs')],
      cwd: path.join(rootDir, 'src', 'features', 'plugin'),
    });
  }
  if (!opts.skipPatch) {
    plan.push({
      id: 'patch-apply',
      cmd: process.execPath,
      args: [path.join(rootDir, 'src', 'features', 'patcher', 'scripts', 'deploy.mjs'), ...patchResourcesArgs],
      cwd: path.join(rootDir, 'src', 'features', 'patcher'),
    });
  }

  if (opts.dryRun) {
    return {
      ok: true,
      dryRun: true,
      currentVersion,
      release,
      steps: plan.map((s) => ({ id: s.id, status: 'planned' })),
    };
  }

  const lock = acquireFileLock(lockPath, { purpose: 'agy-kit-update' });
  const results = [];
  try {
    for (const step of plan) {
      const code = await runCommand(step.cmd, step.args, { cwd: step.cwd });
      results.push({ id: step.id, status: code === 0 ? 'ok' : 'failed', exitCode: code });
      if (code !== 0) {
        return {
          ok: false,
          dryRun: false,
          currentVersion,
          release,
          failedStep: step.id,
          steps: results,
        };
      }
    }
    return {
      ok: true,
      dryRun: false,
      currentVersion,
      updatedVersion: getKitVersion({ fresh: true }),
      release,
      steps: results,
    };
  } finally {
    lock.release();
  }
}
