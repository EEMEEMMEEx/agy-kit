import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { acquireFileLock, renameWithRetry } from '../../scripts/lib/fs-resilience.mjs';
import {
  assertNodeVersion,
  checkNodeVersion,
  expandArgv,
  resolveAbsoluteEnvPath,
} from '../../scripts/lib/cli-utils.mjs';
import { parseArgs as parseDeployArgs } from '../../scripts/deploy.mjs';
import { parseServiceOptions } from '../../scripts/desktop-service.mjs';
import { parseIdeArgs } from '../../scripts/ide.mjs';
import { parseIdeMcpArgs } from '../../scripts/ide-mcp.mjs';
import { parseUpdateArgs, probeWindowsMutexes } from '../../scripts/update-preflight.mjs';

const tempDirs: string[] = [];
function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-resilience-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('fs-resilience: renameWithRetry', () => {
  it('retries transient Windows EPERM/EBUSY errors and succeeds', () => {
    let calls = 0;
    renameWithRetry('a', 'b', {
      platform: 'win32',
      baseDelayMs: 1,
      maxAttempts: 4,
      rename: () => {
        calls++;
        if (calls < 3) {
          const err = new Error('busy') as NodeJS.ErrnoException;
          err.code = calls === 1 ? 'EPERM' : 'EBUSY';
          throw err;
        }
      },
    });
    expect(calls).toBe(3);
  });

  it('does not retry non-retryable errors or non-Windows platforms', () => {
    let calls = 0;
    expect(() =>
      renameWithRetry('a', 'b', {
        platform: 'linux',
        baseDelayMs: 1,
        rename: () => {
          calls++;
          const err = new Error('busy') as NodeJS.ErrnoException;
          err.code = 'EBUSY';
          throw err;
        },
      }),
    ).toThrow('busy');
    expect(calls).toBe(1);
  });
});

describe('fs-resilience: acquireFileLock', () => {
  it('recovers a stale lock left by a dead PID', () => {
    const dir = makeTempDir();
    const lockPath = path.join(dir, 'deploy.lock');
    fs.writeFileSync(lockPath, 'pid=999999\n');

    const handle = acquireFileLock(lockPath, { isAlive: () => false });
    expect(fs.readFileSync(lockPath, 'utf8')).toContain(String(process.pid));
    handle.release();
    expect(fs.existsSync(lockPath)).toBe(false);
  });

  it('refuses an active PID lock', () => {
    const dir = makeTempDir();
    const lockPath = path.join(dir, 'deploy.lock');
    fs.writeFileSync(lockPath, 'pid=4242\n');

    expect(() =>
      acquireFileLock(lockPath, {
        isAlive: () => true,
        onBusy: () => {
          throw new Error('DEPLOY_LOCKED');
        },
      }),
    ).toThrow('DEPLOY_LOCKED');
  });

  it('refuses a fresh 0-byte lock within grace window, but recovers an aged 0-byte lock', () => {
    const dir = makeTempDir();
    const lockPath = path.join(dir, 'empty.lock');
    fs.writeFileSync(lockPath, '');

    expect(() =>
      acquireFileLock(lockPath, {
        staleGraceMs: 30_000,
        now: () => fs.lstatSync(lockPath).mtimeMs + 100,
        onBusy: () => {
          throw new Error('INSTALL_BUSY');
        },
      }),
    ).toThrow('INSTALL_BUSY');

    const handle = acquireFileLock(lockPath, {
      staleGraceMs: 30_000,
      now: () => fs.lstatSync(lockPath).mtimeMs + 60_000,
    });
    expect(fs.readFileSync(lockPath, 'utf8')).toContain(String(process.pid));
    handle.release();
    expect(fs.existsSync(lockPath)).toBe(false);
  });
});

describe('cli-utils and script CLI parsers', () => {
  it('validates minimum Node.js versions', () => {
    expect(checkNodeVersion('22.11.9', 22, 12).ok).toBe(false);
    expect(checkNodeVersion('22.12.0', 22, 12).ok).toBe(true);
    expect(checkNodeVersion('24.1.0', 22, 12).ok).toBe(true);
    expect(() => assertNodeVersion({ version: '20.18.0', minMajor: 22, minMinor: 12 })).toThrow('>= 22.12');
  });

  it('expands --flag=value and rejects malformed --=value', () => {
    expect(expandArgv(['--resources=/opt/app', '--', '--keep=raw'])).toEqual([
      '--resources',
      '/opt/app',
      '--',
      '--keep=raw',
    ]);
    expect(() => expandArgv(['--=bad'])).toThrow('Malformed option');
  });

  it('ignores relative env paths and preserves absolute env paths', () => {
    const abs = path.resolve('/tmp/state-root');
    expect(resolveAbsoluteEnvPath('relative/path', '/fallback')).toBe('/fallback');
    expect(resolveAbsoluteEnvPath('', '/fallback')).toBe('/fallback');
    expect(resolveAbsoluteEnvPath(abs, '/fallback')).toBe(abs);
  });

  it('supports --flag=value across deploy, desktop-service, ide-mcp, and update-preflight parsers', () => {
    expect(parseDeployArgs(['--resources=/tmp/res', '--check'])).toEqual({ resources: '/tmp/res', check: true });
    expect(parseServiceOptions(['start', '--port=51234', '--open'])).toMatchObject({
      command: 'start',
      port: 51234,
      open: true,
    });
    expect(parseIdeArgs(['status', '--resources=/tmp/ide', '--port=51234'])).toEqual({
      action: 'status',
      resources: '/tmp/ide',
      port: '51234',
    });
    expect(parseIdeMcpArgs(['status', '--config=/tmp/mcp.json'])).toEqual({
      action: 'status',
      config: '/tmp/mcp.json',
    });
    expect(parseUpdateArgs(['check', '--resources=/tmp/res', '--json'])).toEqual({
      command: 'check',
      resources: path.resolve('/tmp/res'),
      json: true,
    });
  });

  it('reports actionable ConstrainedLanguage/WDAC guidance when Add-Type is blocked', async () => {
    await expect(
      probeWindowsMutexes(['antigravity-test-mutex'], {
        platform: 'win32',
        exec: async () => {
          const err = new Error(
            'Add-Type : Cannot add type. Compilation of C# is disabled in ConstrainedLanguage mode.',
          );
          throw err;
        },
      }),
    ).rejects.toThrow(/ConstrainedLanguage\/WDAC/i);
  });
});
