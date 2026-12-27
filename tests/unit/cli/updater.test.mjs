import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyKitUpdate, checkLatestRelease, compareSemver } from '../../../src/cli/updater.mjs';
import { runCli } from '../../../src/cli/cli.mjs';
import { isLockActive } from '../../../src/shared/src/index.mjs';

test('compareSemver and checkLatestRelease detect newer GitHub releases and handle errors', async () => {
  assert.equal(compareSemver('1.2.0', '1.1.2'), 1);
  assert.equal(compareSemver('1.1.2', '1.1.2'), 0);
  assert.equal(compareSemver('1.1.0', '1.2.0'), -1);

  const ok = await checkLatestRelease({
    repo: 'example/agy-kit',
    currentVersion: '1.1.2',
    fetcher: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ tag_name: 'v1.3.0', html_url: 'https://github.com/example/agy-kit/releases/tag/v1.3.0' }),
    }),
  });
  assert.equal(ok.checked, true);
  assert.equal(ok.updateAvailable, true);
  assert.equal(ok.latestVersion, '1.3.0');

  const rateLimited = await checkLatestRelease({
    repo: 'example/agy-kit',
    currentVersion: '1.1.2',
    fetcher: async () => ({ ok: false, status: 403 }),
  });
  assert.equal(rateLimited.checked, false);
  assert.equal(rateLimited.reason, 'rate-limited');
});

test('applyKitUpdate dry-run returns full ordered plan without executing commands or locking', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-upd-dry-'));
  try {
    const lockPath = path.join(tmp, 'agy-kit-patch.lock');
    let called = 0;
    const res = await applyKitUpdate(
      { dryRun: true },
      {
        lockPath,
        runCommand: async () => {
          called += 1;
          return 0;
        },
      },
    );
    assert.equal(res.ok, true);
    assert.equal(res.dryRun, true);
    assert.equal(called, 0);
    assert.equal(isLockActive(lockPath), false);
    assert.deepEqual(
      res.steps.map((s) => s.id),
      ['patch-restore', 'git-update', 'build', 'plugin-install', 'patch-apply'],
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('applyKitUpdate executes full pipeline under shared lock and aborts cleanly on failure', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-upd-run-'));
  try {
    const lockPath = path.join(tmp, 'agy-kit-patch.lock');
    const seen = [];
    let lockObservedActive = false;

    const okRes = await applyKitUpdate(
      {},
      {
        lockPath,
        runCommand: async (cmd, args) => {
          if (isLockActive(lockPath)) lockObservedActive = true;
          seen.push([path.basename(cmd), args[0]]);
          return 0;
        },
      },
    );
    assert.equal(okRes.ok, true);
    assert.equal(lockObservedActive, true);
    assert.equal(isLockActive(lockPath), false);
    assert.equal(okRes.steps.length, 5);

    // Failure during build must stop before plugin-install and patch-apply and release lock
    const failRes = await applyKitUpdate(
      {},
      {
        lockPath,
        runCommand: async (cmd) => (cmd === 'npm' ? 1 : 0),
      },
    );
    assert.equal(failRes.ok, false);
    assert.equal(failRes.failedStep, 'build');
    assert.equal(isLockActive(lockPath), false);
    assert.deepEqual(
      failRes.steps.map((s) => s.id),
      ['patch-restore', 'git-update', 'build'],
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('agy-kit update apply --dry-run --json works through CLI router', async () => {
  const out = [];
  const code = await runCli(['update', 'apply', '--dry-run', '--json', '--skip-patch'], {
    stdout: (m) => out.push(m),
    stderr: () => {},
  });
  assert.equal(code, 0);
  const parsed = JSON.parse(out[0]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.dryRun, true);
  assert.equal(parsed.steps.some((s) => s.id === 'patch-restore'), false);
  assert.equal(parsed.steps.some((s) => s.id === 'plugin-install'), true);
});
