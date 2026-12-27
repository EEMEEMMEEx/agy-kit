import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { COMMANDS, formatHelp, runCli } from '../../../src/cli/cli.mjs';
import { createDefaultHandlers } from '../../../src/cli/handlers.mjs';
import { acquireFileLock, getKitVersion } from '../../../src/shared/src/index.mjs';
import { isPatchLockActive, maybeAutoRelaunchProxy, scheduleRelaunchWithDebugPort } from '../../../src/features/plugin/lib/launcher.mjs';

test('runCli prints help and version with exit code 0', async () => {
  const out = [];
  const codeHelp = await runCli(['--help'], { stdout: (m) => out.push(m), stderr: () => {} });
  assert.equal(codeHelp, 0);
  assert.match(out[0], /agy-kit v/);
  for (const cmd of Object.keys(COMMANDS)) {
    assert.ok(formatHelp().includes(cmd), `help should include ${cmd}`);
  }

  const verOut = [];
  const codeVer = await runCli(['--version'], { stdout: (m) => verOut.push(m), stderr: () => {} });
  assert.equal(codeVer, 0);
  assert.equal(verOut[0], `agy-kit v${getKitVersion()}`);
});

test('runCli rejects unknown commands and dispatches real workspace handlers', async () => {
  const errs = [];
  const badCode = await runCli(['nope'], { stdout: () => {}, stderr: (m) => errs.push(m) });
  assert.equal(badCode, 1);
  assert.match(errs[0], /Unknown command: nope/);

  const calls = [];
  const handlers = createDefaultHandlers({
    spawnNode: async (scriptPath, args) => {
      calls.push({ script: path.basename(scriptPath), args });
      return 0;
    },
  });

  assert.equal(await runCli(['plugin', 'install', '--json'], { stdout: () => {}, stderr: () => {}, handlers }), 0);
  assert.equal(await runCli(['patch', 'check'], { stdout: () => {}, stderr: () => {}, handlers }), 0);
  assert.equal(await runCli(['patch', 'restore'], { stdout: () => {}, stderr: () => {}, handlers }), 0);
  assert.equal(await runCli(['gateway', 'status'], { stdout: () => {}, stderr: () => {}, handlers }), 0);
  assert.equal(await runCli(['proxy', 'start'], { stdout: () => {}, stderr: () => {}, handlers }), 0);
  assert.equal(await runCli(['ide', 'mcp'], { stdout: () => {}, stderr: () => {}, handlers }), 0);
  assert.equal(await runCli(['mcp', 'external-agent'], { stdout: () => {}, stderr: () => {}, handlers }), 0);
  assert.equal(await runCli(['install', '--all'], { stdout: () => {}, stderr: () => {}, handlers }), 0);
  assert.equal(await runCli(['install', '--check', '--json'], { stdout: () => {}, stderr: () => {}, handlers }), 0);
  assert.equal(await runCli(['doctor', '--repair', '--dry-run'], { stdout: () => {}, stderr: () => {}, handlers }), 0);

  assert.deepEqual(
    calls.map((c) => [c.script, c.args]),
    [
      ['install.mjs', ['--json']],
      ['deploy.mjs', ['--check']],
      ['deploy.mjs', ['--restore']],
      ['gateway.mjs', ['status']],
      ['desktop-service.mjs', ['start']],
      ['ide-mcp.mjs', []],
      ['external-agent-mcp.mjs', []],
      ['install.mjs', ['--quiet']],
      ['deploy.mjs', []],
      ['reapply.mjs', ['--check', '--json']],
      ['repair.mjs', ['--dry-run']],
    ],
  );
});

test('install --all prints success only after every component succeeds', async () => {
  const order = [];
  const successOut = [];
  const successHandlers = createDefaultHandlers({
    spawnNode: async (scriptPath) => {
      order.push(path.basename(scriptPath));
      return 0;
    },
  });
  const successCode = await runCli(['install', '--all'], {
    stdout: (line) => {
      order.push(`stdout:${line}`);
      successOut.push(line);
    },
    stderr: () => {},
    handlers: successHandlers,
  });
  assert.equal(successCode, 0);
  assert.deepEqual(order.slice(0, 2), ['install.mjs', 'deploy.mjs']);
  assert.match(successOut[0], /^Installed Agy Kit /);
  assert.match(successOut[1], /^Reopen Antigravity to finish\./);

  const failOut = [];
  const failCalls = [];
  const failHandlers = createDefaultHandlers({
    spawnNode: async (scriptPath) => {
      const name = path.basename(scriptPath);
      failCalls.push(name);
      return name === 'deploy.mjs' ? 1 : 0;
    },
  });
  const failCode = await runCli(['install', '--all'], {
    stdout: (line) => failOut.push(line),
    stderr: () => {},
    handlers: failHandlers,
  });
  assert.equal(failCode, 1);
  assert.deepEqual(failCalls, ['install.mjs', 'deploy.mjs']);
  assert.deepEqual(failOut, []);
});

test('shared agy-kit-patch.lock suppresses plugin auto-relaunch while active', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-lock-'));
  try {
    const env = { ANTIGRAVITY_APP_DATA_DIR: tmp };
    const lockPath = path.join(tmp, 'agy-kit-patch.lock');
    assert.equal(isPatchLockActive({ home: tmp, env }), false);

    const lock = acquireFileLock(lockPath, { purpose: 'test-patch' });
    assert.equal(isPatchLockActive({ home: tmp, env }), true);

    const scheduled = scheduleRelaunchWithDebugPort({ home: tmp, env, dataDir: tmp });
    assert.deepEqual(scheduled, { scheduled: false, reason: 'patch-in-progress' });

    const proxyRes = await maybeAutoRelaunchProxy({ home: tmp, env, dataDir: tmp, proxyEnabled: true, proxyUrl: 'http://127.0.0.1:7890' });
    assert.deepEqual(proxyRes, { relaunched: false, reason: 'patch-in-progress' });

    lock.release();
    assert.equal(isPatchLockActive({ home: tmp, env }), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('patch compat show and export read compatibility ledger', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-compat-'));
  try {
    fs.writeFileSync(
      path.join(tmp, 'compatibility-ledger.json'),
      JSON.stringify({
        schema: 1,
        entries: {
          '2.43.0': {
            version: '2.43.0',
            verdict: 'verified-local',
            archiveSha256: 'a'.repeat(64),
            anchors: 'ok',
            lastChecked: '2026-12-21T00:00:00.000Z',
            firstSeen: '2026-12-21T00:00:00.000Z',
            source: 'reapply-auto',
          },
        },
      }),
    );
    const out = [];
    const showCode = await runCli(['patch', 'compat', 'show', '--state-home', tmp], {
      stdout: (m) => out.push(m),
      stderr: () => {},
    });
    assert.equal(showCode, 0);
    assert.match(out.join('\n'), /2\.43\.0 \[verified-local\]/);

    const exp = [];
    const expCode = await runCli(['patch', 'compat', 'export', '--version', '2.43.0', '--state-home', tmp], {
      stdout: (m) => exp.push(m),
      stderr: () => {},
    });
    assert.equal(expCode, 0);
    const parsed = JSON.parse(exp.join('\n'));
    assert.equal(parsed.entries['2.43.0'].verdict, 'verified-local');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
