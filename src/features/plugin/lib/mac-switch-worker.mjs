import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWriteJson } from './atomic-fs.mjs';
import { createCredentialVault } from './credential-vault.mjs';
import { isSameModulePath, verifiedSwitchProfileDir } from './relaunch-worker.mjs';

class SwitchError extends Error {}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
}

function defaultReadProcesses() {
  const args = typeof process.getuid === 'function'
    ? ['-u', String(process.getuid()), '-ww', '-o', 'pid=,comm=']
    : ['-axww', '-o', 'pid=,comm='];
  return execFileSync('/bin/ps', args, { encoding: 'utf8', timeout: 5000 });
}

function assertNoWriters(target, readProcesses, ownPid) {
  let raw;
  try {
    raw = String(readProcesses() ?? '').trim();
  } catch (cause) {
    throw new SwitchError('process-list-unavailable', { cause });
  }
  if (!raw) throw new SwitchError('process-list-unavailable');
  const rows = raw
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => line.match(/^(\d+)(?:\s+(.*))?$/));
  if (rows.some(row => !row) || !rows.some(row => Number(row[1]) === ownPid)) {
    throw new SwitchError('process-list-unavailable');
  }
  const targetPrefixes = new Set([`${target.replace(/\/+$/, '').toLowerCase()}/contents/`]);
  try {
    targetPrefixes.add(`${realpathSync.native(target).replace(/\/+$/, '').toLowerCase()}/contents/`);
  } catch {}
  if (rows.some(([, pid, executable = '']) => {
    if (Number(pid) === ownPid) return false;
    const norm = executable.trim().toLowerCase();
    if (!norm) return false;
    for (const prefix of targetPrefixes) {
      if (norm.startsWith(prefix)) return true;
    }
    return false;
  })) {
    throw new SwitchError('writers-still-running');
  }
}

function prepareOnboarding(env, profileDir, targetEmail) {
  if (!env.AGY_ONBOARDING_EMAIL) return;
  if (env.AGY_ONBOARDING_EMAIL.trim().toLowerCase() !== targetEmail) throw new SwitchError('invalid-onboarding-email');
  const path = join(profileDir, 'app_storage.json');
  try {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) return;
    if (!stat.isFile()) throw new Error('Expected a regular app_storage.json file');
    const data = readJson(path);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Expected an app storage object');
    data['agy.onboarding.lastLoginUsername'] = env.AGY_ONBOARDING_EMAIL;
    const tos = env.AGY_ONBOARDING_GCP_TOS;
    if (tos === 'true' || tos === 'false') data['agy.onboarding.lastLoginIsGcpTos'] = tos;
    return () => {
      try {
        atomicWriteJson(path, data, { mode: stat.mode & 0o777 });
      } catch (cause) {
        throw new SwitchError('onboarding-sync-failed', { cause });
      }
    };
  } catch (cause) {
    throw new SwitchError('onboarding-sync-failed', { cause });
  }
}

export function runMacSwitch(phase, {
  env = process.env,
  createVault = createCredentialVault,
  readProcesses = defaultReadProcesses,
  ownPid = process.pid
} = {}) {
  const id = env.AGY_SWITCH_ID, dir = env.AGY_SWITCH_DATA_DIR;
  if (!isAbsolute(dir || '') || !/^[a-f\d-]{36}$/i.test(id || '')) throw new SwitchError('invalid-switch');
  const receiptPath = join(dir, 'relaunch-ack.json');
  const current = () => {
    const pending = readJson(join(dir, 'accounts.json')).pendingSwitch;
    if (pending?.switchId !== id) throw new SwitchError('stale-switch');
    return pending;
  };
  const receipt = data => {
    current();
    atomicWriteJson(receiptPath, { switchId: id, at: Date.now(), ...data }, { mode: 0o600 });
  };
  const pending = current();
  try {
    if (phase === 'launched') {
      const restored = readJson(receiptPath);
      if (restored.switchId !== id || restored.state !== 'restored' || restored.ok !== true) throw new SwitchError('unconfirmed-restore');
      receipt({ state: 'launched', ok: true, appliedSwitchId: id });
      return;
    }
    if (phase === 'failed') {
      const reason = env.AGY_SWITCH_FAILURE_REASON;
      throw new SwitchError(['writers-still-running', 'process-list-unavailable', 'launch-failed'].includes(reason) ? reason : 'invalid-failure-reason');
    }
    if (phase !== 'restore') throw new SwitchError('invalid-switch-phase');
    const accountId = env.AGY_SWITCH_ACCOUNT_ID, expectedHash = env.AGY_SWITCH_HASH;
    const expectedEmail = String(env.AGY_SWITCH_EMAIL || '').trim().toLowerCase();
    if (!/^[a-z0-9_-]{1,64}$/i.test(accountId || '') || !/^[a-f\d]{12}$/i.test(expectedHash || '') ||
        !expectedEmail || pending.targetId !== accountId || pending.targetEmail?.trim().toLowerCase() !== expectedEmail) {
      throw new SwitchError('invalid-switch-target');
    }
    const profileDir = verifiedSwitchProfileDir(env.AGY_SWITCH_PROFILE_DIR);
    if (profileDir !== verifiedSwitchProfileDir(pending.profileDir)) throw new SwitchError('invalid-switch-profile');
    const target = env.AGY_RELAUNCH_TARGET;
    if (!isAbsolute(target || '') || !target.toLowerCase().endsWith('.app')) throw new SwitchError('invalid-switch-bundle');
    assertNoWriters(target, readProcesses, ownPid);
    const syncOnboarding = prepareOnboarding(env, profileDir, expectedEmail);
    current();
    const vault = createVault();
    const restored = vault.restoreToActive(accountId, { expectedEmail, expectedHash });
    if (!restored?.ok) throw new SwitchError(restored?.mismatch ? 'credential-mismatch' : 'credential-switch-failed');
    const observed = vault.inspectActive();
    if (!observed?.exists || observed.unavailable || observed.email?.trim().toLowerCase() !== expectedEmail ||
        observed.hash?.toUpperCase() !== expectedHash.toUpperCase()) throw new SwitchError('credential-readback-mismatch');
    syncOnboarding?.();
    // A successful restore alone must never authorize the old renderer to confirm the switch.
    receipt({ state: 'restored', ok: true });
  } catch (cause) {
    if (cause instanceof SwitchError && cause.message === 'stale-switch') throw cause;
    const reason = cause instanceof SwitchError ? cause.message : 'credential-switch-failed';
    receipt({ state: 'failed', ok: false, failedSwitchId: id, reason });
    throw cause instanceof SwitchError ? cause : new SwitchError(reason, { cause });
  }
}

if (isSameModulePath(process.argv[1], fileURLToPath(import.meta.url))) {
  try {
    if (process.platform !== 'darwin') throw new SwitchError('unsupported-platform');
    runMacSwitch(process.argv[2]);
  } catch (error) {
    console.error(error instanceof SwitchError ? error.message : 'mac-switch-worker-failed');
    process.exitCode = error instanceof SwitchError && error.message === 'stale-switch' ? 2 : 1;
  }
}
