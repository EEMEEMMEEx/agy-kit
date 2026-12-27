import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { planRepair, runRepair, parseRepairArgs } from '../../scripts/repair.mjs';
import {
  autostartMarkerPath,
  autostartPath,
  checkAutostartHealth,
  installAutostart,
  removeAutostart,
} from '../../scripts/reapply.mjs';

const dirs: string[] = [];
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-repair-test-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('autostart opt-in marker and health check', () => {
  it('distinguishes not-opted-in, ok, missing, and stale autostart triggers', () => {
    const dir = tempDir();
    const resources = path.join(dir, 'app', 'resources');
    fs.mkdirSync(resources, { recursive: true });
    fs.writeFileSync(path.join(resources, 'app.asar'), 'stub');
    const stateHome = path.join(dir, 'state');
    const startupDir = path.join(dir, 'Startup');
    const nodePath = process.execPath;
    const scriptPath = path.join(dir, 'reapply.mjs');
    fs.writeFileSync(scriptPath, '// stub');

    const opts = { platform: 'win32' as const, resources, stateHome, startupDir, nodePath, scriptPath };

    expect(checkAutostartHealth(opts).status).toBe('not-opted-in');

    installAutostart(opts);
    expect(fs.existsSync(autostartMarkerPath(opts))).toBe(true);
    expect(checkAutostartHealth(opts).status).toBe('ok');

    // Delete launcher file while marker remains opted-in -> missing.
    fs.rmSync(autostartPath(opts));
    expect(checkAutostartHealth(opts).status).toBe('missing');

    // Restore file but remove script -> stale.
    installAutostart(opts);
    fs.rmSync(scriptPath);
    expect(checkAutostartHealth(opts).status).toBe('stale');

    // Explicit remove deletes both launcher and marker.
    removeAutostart(opts);
    expect(fs.existsSync(autostartMarkerPath(opts))).toBe(false);
    expect(checkAutostartHealth(opts).status).toBe('not-opted-in');
  });
});

describe('doctor --repair planner and runner', () => {
  it('parses repair flags cleanly', () => {
    expect(parseRepairArgs(['--dry-run', '--yes', '--json', '--enable-autostart'])).toMatchObject({
      dryRun: true,
      yes: true,
      json: true,
      enableAutostart: true,
    });
    expect(() => parseRepairArgs(['--bogus'])).toThrow('USAGE');
  });

  it('orders steps reapply -> plugin-install -> autostart-reinstall and marks build/drifted as manual', () => {
    const plan = planRepair({
      checks: [
        { name: 'autostart', status: 'warning', message: 'missing', fix: 'autostart-reinstall' },
        { name: 'sidebar', status: 'warning', message: 'plugin missing', fix: 'plugin-install' },
        { name: 'patch', status: 'warning', message: 'updated', fix: 'reapply' },
        { name: 'build', status: 'error', message: 'dist missing', fix: 'build' },
      ],
    });
    expect(plan.steps.map((s) => s.id)).toEqual(['reapply', 'plugin-install', 'autostart-reinstall']);
    expect(plan.manual.map((m) => m.id)).toEqual(['build']);

    const refused = planRepair({
      checks: [{ name: 'patch', status: 'error', message: 'drifted' }],
    });
    expect(refused.steps).toEqual([]);
    expect(refused.manual.map((m) => m.id)).toEqual(['patch-refused']);
  });

  it('dry-run writes nothing; non-TTY without --yes refuses', async () => {
    const diagnose = vi.fn(async () => ({
      healthy: true,
      resources: 'C:\\app\\resources',
      stateHome: 'C:\\state',
      autostart: { supported: true },
      checks: [{ name: 'sidebar', status: 'warning', message: 'guard missing', fix: 'reapply' }],
    }));
    const reapply = vi.fn();
    const dry = await runRepair({ dryRun: true }, { diagnose, reapply, isTTY: false });
    expect(dry.action).toBe('dry-run');
    expect(dry.exitCode).toBe(0);
    expect(reapply).not.toHaveBeenCalled();

    const ref = await runRepair({}, { diagnose, reapply, isTTY: false });
    expect(ref.action).toBe('confirmation-required');
    expect(ref.exitCode).toBe(2);
    expect(reapply).not.toHaveBeenCalled();
  });

  it('aborts remaining steps when Antigravity is running (exit 3)', async () => {
    const diagnose = vi.fn(async () => ({
      healthy: false,
      resources: 'C:\\app\\resources',
      stateHome: 'C:\\state',
      autostart: { supported: true },
      checks: [
        { name: 'patch', status: 'warning', message: 'updated', fix: 'reapply' },
        { name: 'sidebar', status: 'warning', message: 'plugin missing', fix: 'plugin-install' },
        { name: 'autostart', status: 'warning', message: 'missing', fix: 'autostart-reinstall' },
      ],
    }));
    const reapply = vi.fn(async () => ({ ok: false, action: 'blocked', exitCode: 3, message: 'running' }));
    const pluginInstall = vi.fn();
    const installAutostartFn = vi.fn();

    const res = await runRepair(
      { yes: true },
      { diagnose, reapply, pluginInstall, installAutostart: installAutostartFn },
    );
    expect(res.action).toBe('blocked');
    expect(res.exitCode).toBe(3);
    expect(pluginInstall).not.toHaveBeenCalled();
    expect(installAutostartFn).not.toHaveBeenCalled();
  });

  it('runs all steps in order and reports repaired when second diagnose is clean', async () => {
    const order: string[] = [];
    const diagnose = vi
      .fn()
      .mockResolvedValueOnce({
        healthy: true,
        resources: 'C:\\app\\resources',
        stateHome: 'C:\\state',
        autostart: { supported: true },
        checks: [
          { name: 'patch', status: 'warning', message: 'sidebar guard', fix: 'reapply' },
          { name: 'autostart', status: 'warning', message: 'missing', fix: 'autostart-reinstall' },
        ],
      })
      .mockResolvedValueOnce({
        healthy: true,
        resources: 'C:\\app\\resources',
        stateHome: 'C:\\state',
        autostart: { supported: true },
        checks: [{ name: 'patch', status: 'ok', message: 'ok' }],
      });
    const reapply = vi.fn(async () => {
      order.push('reapply');
      return { ok: true, action: 'apply', exitCode: 0 };
    });
    const installAutostartFn = vi.fn(() => {
      order.push('autostart-reinstall');
      return { path: 'C:\\Startup\\agy-kit-patch-reapply.vbs' };
    });

    const res = await runRepair({ yes: true }, { diagnose, reapply, installAutostart: installAutostartFn });
    expect(res.ok).toBe(true);
    expect(res.action).toBe('repaired');
    expect(order).toEqual(['reapply', 'autostart-reinstall']);
  });
});
