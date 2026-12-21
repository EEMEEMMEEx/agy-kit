#!/usr/bin/env node
// One-command safe repair driven by doctor diagnostics.
// Uses only the existing transactional paths (reapply, plugin install, autostart install).
// Never stops or launches Antigravity, never overwrites drifted/unmanaged/invalid installs,
// and never installs autostart unless the user opted in (or passes --enable-autostart).
import path from 'node:path';
import readline from 'node:readline/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { diagnose } from './doctor.mjs';
import { installAutostart, reapply } from './reapply.mjs';
import { assertNodeVersion, expandArgv } from './lib/cli-utils.mjs';

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const PLUGIN_INSTALL_SCRIPT = path.join(REPO_ROOT, 'packages', 'plugin', 'scripts', 'install.mjs');

const USAGE = [
  'Usage: agy-kit doctor --repair [--dry-run] [--yes] [--json] [--enable-autostart]',
  '       [--resources PATH] [--state-home PATH] [--home PATH]',
  'Closes nothing and launches nothing. Close Antigravity before repairing the app patch.',
].join('\n');

export function parseRepairArgs(rawArgs) {
  const args = expandArgv(rawArgs);
  const options = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--yes' || arg === '-y') options.yes = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--enable-autostart') options.enableAutostart = true;
    else if (arg === '--resources' || arg === '--state-home' || arg === '--home' || arg === '--models') {
      const value = args[i + 1];
      if (!value || value.startsWith('--')) throw new Error(`USAGE: ${arg} requires a value.`);
      i += 1;
      if (arg === '--resources') options.resources = value;
      else if (arg === '--state-home') options.stateHome = path.resolve(value);
      else if (arg === '--home') options.home = path.resolve(value);
      else options.models = path.resolve(value);
    } else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`USAGE: Unknown argument: ${arg}`);
  }
  return options;
}

export function planRepair(diagnosis, options = {}) {
  const steps = [];
  const manual = [];
  const fixIds = new Set();

  for (const check of diagnosis?.checks || []) {
    if (check.fix === 'build') {
      manual.push({ id: 'build', reason: check.message, hint: 'Run `npm run build` in the agy-kit repository, then rerun `agy-kit doctor --repair`.' });
    } else if (check.fix === 'reapply' && !fixIds.has('reapply')) {
      fixIds.add('reapply');
      steps.push({ id: 'reapply', reason: check.message });
    } else if (check.fix === 'plugin-install' && !fixIds.has('plugin-install')) {
      fixIds.add('plugin-install');
      steps.push({ id: 'plugin-install', reason: check.message });
    } else if (check.fix === 'autostart-reinstall' && !fixIds.has('autostart-reinstall')) {
      fixIds.add('autostart-reinstall');
      steps.push({ id: 'autostart-reinstall', reason: check.message });
    } else if (check.name === 'patch' && check.status === 'error' && !check.fix) {
      manual.push({ id: 'patch-refused', reason: check.message, hint: 'Refusing automatic overwrite of drifted/unmanaged/invalid installation.' });
    }
  }

  if (options.enableAutostart && !fixIds.has('autostart-reinstall')) {
    if (diagnosis?.autostart?.supported !== false) {
      fixIds.add('autostart-reinstall');
      steps.push({ id: 'autostart-reinstall', reason: 'Explicitly requested via --enable-autostart' });
    }
  }

  // Deterministic safe order: reapply first -> plugin-install -> autostart-reinstall.
  const order = { reapply: 0, 'plugin-install': 1, 'autostart-reinstall': 2 };
  steps.sort((a, b) => (order[a.id] ?? 9) - (order[b.id] ?? 9));

  return { steps, manual };
}

async function defaultPromptConfirm(plan) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const lines = plan.steps.map((s) => `  - ${s.id}: ${s.reason}`).join('\n');
    const answer = await rl.question(`Apply repair plan?\n${lines}\nProceed? [y/N] `);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

async function defaultPluginInstall(options) {
  const args = [PLUGIN_INSTALL_SCRIPT, '--quiet'];
  await execFileAsync(process.execPath, args, {
    env: options.env || process.env,
    windowsHide: true,
  });
  return { ok: true };
}

export async function runRepair(options = {}, hooks = {}) {
  const diagnoseFn = hooks.diagnose || diagnose;
  const reapplyFn = hooks.reapply || reapply;
  const pluginInstallFn = hooks.pluginInstall || defaultPluginInstall;
  const autostartInstallFn = hooks.installAutostart || installAutostart;
  const isTTY = hooks.isTTY ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const confirmFn = hooks.confirm || defaultPromptConfirm;

  const before = await diagnoseFn(options);
  const plan = planRepair(before, options);

  if (options.dryRun) {
    return {
      ok: true,
      action: 'dry-run',
      exitCode: 0,
      plan,
      executed: [],
      before,
      after: null,
      message: plan.steps.length
        ? `Dry-run: ${plan.steps.length} repair step(s) planned (${plan.steps.map((s) => s.id).join(', ')}). No files changed.`
        : plan.manual.length
          ? `Dry-run: no automatic repairs available; ${plan.manual.length} manual action(s) required.`
          : 'Dry-run: nothing to repair.',
    };
  }

  if (!plan.steps.length) {
    const hasManual = plan.manual.length > 0;
    return {
      ok: !hasManual,
      action: hasManual ? 'manual-required' : 'noop',
      exitCode: hasManual ? 1 : 0,
      plan,
      executed: [],
      before,
      after: before,
      message: hasManual
        ? `Automatic repair cannot proceed: ${plan.manual.map((m) => `${m.id}: ${m.reason}`).join('; ')}`
        : 'Nothing to repair; installation checks are clean.',
    };
  }

  if (!options.yes) {
    if (!isTTY) {
      return {
        ok: false,
        action: 'confirmation-required',
        exitCode: 2,
        plan,
        executed: [],
        before,
        after: null,
        message: 'Refusing to apply repairs non-interactively without --yes. Re-run with --dry-run to preview or --yes to apply.',
      };
    }
    const approved = await confirmFn(plan);
    if (!approved) {
      return {
        ok: false,
        action: 'cancelled',
        exitCode: 1,
        plan,
        executed: [],
        before,
        after: null,
        message: 'Repair cancelled by user. No files changed.',
      };
    }
  }

  const executed = [];
  for (const step of plan.steps) {
    if (step.id === 'reapply') {
      const res = await reapplyFn({
        resources: options.resources || before.resources || undefined,
        stateHome: options.stateHome || before.stateHome,
        home: options.home,
        platform: options.platform,
        env: options.env,
        auto: true,
      });
      executed.push({ id: 'reapply', ok: Boolean(res?.ok), action: res?.action, exitCode: res?.exitCode ?? 0, message: res?.message });
      if (res?.action === 'blocked' || res?.exitCode === 3) {
        return {
          ok: false,
          action: 'blocked',
          exitCode: 3,
          plan,
          executed,
          before,
          after: null,
          message: 'Antigravity is running; close it and rerun `agy-kit doctor --repair`. Remaining repair steps were not executed.',
        };
      }
      if (!res?.ok) {
        return {
          ok: false,
          action: 'failed',
          exitCode: res?.exitCode || 1,
          plan,
          executed,
          before,
          after: null,
          message: res?.message || 'Reapply failed; remaining repair steps were not executed.',
        };
      }
    } else if (step.id === 'plugin-install') {
      await pluginInstallFn(options);
      executed.push({ id: 'plugin-install', ok: true });
    } else if (step.id === 'autostart-reinstall') {
      const targetResources = options.resources || before.resources || undefined;
      const res = autostartInstallFn({
        resources: targetResources,
        stateHome: options.stateHome || before.stateHome,
        home: options.home,
        platform: options.platform,
        env: options.env,
        startupDir: options.startupDir,
        nodePath: options.nodePath,
        scriptPath: options.scriptPath,
      });
      executed.push({ id: 'autostart-reinstall', ok: true, path: res?.path });
    }
  }

  const after = await diagnoseFn(options);
  const afterPlan = planRepair(after, { ...options, enableAutostart: false });
  const cleared = afterPlan.steps.length === 0 && afterPlan.manual.length === 0;
  return {
    ok: cleared,
    action: 'repaired',
    exitCode: cleared ? 0 : 1,
    plan,
    executed,
    before,
    after,
    message: cleared
      ? `Repair complete (${executed.map((e) => e.id).join(', ')}). All repairable checks passed.`
      : `Repair finished (${executed.map((e) => e.id).join(', ')}), but ${afterPlan.steps.length + afterPlan.manual.length} issue(s) remain.`,
  };
}

export function formatRepairResult(result) {
  const lines = [result.message];
  if (result.plan?.steps?.length && result.action === 'dry-run') {
    for (const step of result.plan.steps) lines.push(`  [PLAN] ${step.id}: ${step.reason}`);
  }
  if (result.plan?.manual?.length) {
    for (const item of result.plan.manual) lines.push(`  [MANUAL] ${item.id}: ${item.hint}`);
  }
  for (const step of result.executed || []) {
    lines.push(`  [${step.ok ? 'OK' : 'FAIL'}] ${step.id}${step.message ? `: ${step.message}` : ''}`);
  }
  return lines.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    assertNodeVersion({ minMajor: 22, minMinor: 12, label: 'agy-kit doctor --repair' });
    const options = parseRepairArgs(process.argv.slice(2));
    if (options.help) {
      console.log(USAGE);
    } else {
      const result = await runRepair(options);
      console.log(options.json ? JSON.stringify(result, null, 2) : formatRepairResult(result));
      process.exitCode = result.exitCode ?? 0;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
