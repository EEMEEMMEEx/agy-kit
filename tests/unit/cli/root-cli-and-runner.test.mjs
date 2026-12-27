import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { getKitVersion } from '../../../src/core/version.mjs';
import { runUnifiedCli } from '../../../src/cli/main.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../../..');

test('root bin/agy-kit.mjs resolves version and runs unified dry-runs cleanly', () => {
  const versionOut = execFileSync(process.execPath, [path.join(ROOT, 'bin', 'agy-kit.mjs'), '--version'], {
    cwd: ROOT,
    encoding: 'utf8',
  }).trim();
  assert.equal(versionOut, `agy-kit v${getKitVersion()}`);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-rootcli-'));
  try {
    const home = path.join(tmp, 'home');
    const state = path.join(tmp, 'state');
    const resources = path.join(tmp, 'resources');
    fs.mkdirSync(home, { recursive: true });
    fs.mkdirSync(resources, { recursive: true });

    const mig = JSON.parse(execFileSync(
      process.execPath,
      [path.join(ROOT, 'bin', 'agy-kit.mjs'), 'migrate', '--dry-run', '--home', home, '--state-dir', state, '--json'],
      { cwd: ROOT, encoding: 'utf8' },
    ));
    assert.equal(mig.ok, true);
    assert.equal(mig.nothingToMigrate, true);

    const ins = JSON.parse(execFileSync(
      process.execPath,
      [path.join(ROOT, 'bin', 'agy-kit.mjs'), 'install', '--all', '--dry-run', '--home', home, '--state-dir', state, '--resources', resources, '--json'],
      { cwd: ROOT, encoding: 'utf8' },
    ));
    assert.equal(ins.ok, true);
    assert.equal(ins.dryRun, true);
    assert.equal(ins.mode, 'install');
    assert.equal(fs.existsSync(state), false);

    const un = JSON.parse(execFileSync(
      process.execPath,
      [path.join(ROOT, 'bin', 'agy-kit.mjs'), 'uninstall', '--all', '--dry-run', '--home', home, '--state-dir', state, '--resources', resources, '--json'],
      { cwd: ROOT, encoding: 'utf8' },
    ));
    assert.equal(un.ok, true);
    assert.equal(un.dryRun, true);
    assert.equal(un.mode, 'uninstall');
    assert.equal(un.preservesNativeChatHistory, true);
    assert.equal(fs.existsSync(state), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('runUnifiedCli reports missing receipt cleanly for rollback-v1 dry-run and forwards legacy help', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kit-rbcli-'));
  try {
    const out = [];
    const code = await runUnifiedCli(
      ['migrate', '--rollback-v1', '--dry-run', '--home', tmp, '--state-dir', path.join(tmp, 'state'), '--json'],
      { stdout: (m) => out.push(m), stderr: () => {} },
    );
    assert.equal(code, 1);
    assert.equal(JSON.parse(out[0]).code, 'MIGRATION_RECEIPT_MISSING');

    const helpOut = [];
    const helpCode = await runUnifiedCli(['--help'], { stdout: (m) => helpOut.push(m), stderr: () => {} });
    assert.equal(helpCode, 0);
    assert.match(helpOut.join('\n'), /Usage: agy-kit/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('root test manifest and verify-legacy-names v2 scope pass cleanly', () => {
  const listed = JSON.parse(execFileSync(process.execPath, [path.join(ROOT, 'tests', 'run.mjs'), '--list'], {
    cwd: ROOT,
    encoding: 'utf8',
  }));
  assert.ok(listed.groups.v2.includes('safety'));
  assert.ok(listed.groups.all.includes('plugin'));

  const scanOut = execFileSync(process.execPath, [path.join(ROOT, 'tools', 'verify-legacy-names.mjs'), '--scope', 'v2'], {
    cwd: ROOT,
    encoding: 'utf8',
  }).trim();
  assert.match(scanOut, /CLEAN/);
});
