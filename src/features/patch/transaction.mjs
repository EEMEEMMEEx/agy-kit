import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFileSync, sha256Buffer, sha256File } from '../../core/atomic-fs.mjs';
import { withLock } from '../../core/locks.mjs';
import { resolveStateLayout } from '../../core/state-layout.mjs';
import { PATCH_STATE_SCHEMA_VERSION, PRODUCT_NAME, getKitVersion } from '../../core/version.mjs';
import { CANONICAL_RUNTIME_MARKER } from './registry.mjs';
import { countMarkerOccurrences, verifyPatchedBuffer } from './self-test.mjs';

function readState(stateFile) {
  if (!fs.existsSync(stateFile)) return null;
  const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  return parsed && typeof parsed === 'object' ? parsed : null;
}

export function classifyTargetState(liveBuffer, state, { legacyMarkerDetector = null } = {}) {
  const liveHash = sha256Buffer(liveBuffer);
  const canonicalCount = countMarkerOccurrences(liveBuffer, CANONICAL_RUNTIME_MARKER);
  const hasLegacyMarker = typeof legacyMarkerDetector === 'function' ? Boolean(legacyMarkerDetector(liveBuffer)) : false;

  if (state && state.schema === PATCH_STATE_SCHEMA_VERSION && liveHash === state.patchedHash && canonicalCount === 1) {
    return { status: 'new-patched', liveHash, canonicalCount, hasLegacyMarker };
  }
  if (hasLegacyMarker) {
    return { status: 'legacy-patched', liveHash, canonicalCount, hasLegacyMarker };
  }
  if (canonicalCount > 0) {
    return { status: 'drifted', liveHash, canonicalCount, hasLegacyMarker };
  }
  if (state && state.originalHash && liveHash !== state.originalHash) {
    return { status: 'drifted', liveHash, canonicalCount, hasLegacyMarker };
  }
  return { status: 'original', liveHash, canonicalCount, hasLegacyMarker };
}

function readVerifiedOriginalBackup(backupPath, expectedHash) {
  if (!expectedHash || !fs.existsSync(backupPath)) return null;
  const actualHash = sha256File(backupPath);
  if (actualHash !== expectedHash) return null;
  return fs.readFileSync(backupPath);
}

export async function applyPatchTransaction({
  targetFile,
  deploymentId,
  definition,
  home,
  platform = process.platform,
  env = process.env,
  stateDirOverride = '',
  hostVersion = 'unknown',
  legacyMarkerDetector = null,
  forbiddenMarkers = [],
  onHook = null,
} = {}) {
  const layout = resolveStateLayout({ home, platform, env, override: stateDirOverride });
  const dep = layout.patchDeploymentPaths(deploymentId);
  const backupFile = path.join(dep.backupsDir, 'original.bin');

  return withLock(layout.lockPath('patch'), async () => {
    if (!fs.existsSync(targetFile)) {
      const err = new Error(`PATCH_TARGET_MISSING: ${targetFile}`);
      err.code = 'PATCH_TARGET_MISSING';
      throw err;
    }

    const preCallBuffer = fs.readFileSync(targetFile);
    const preCallHash = sha256Buffer(preCallBuffer);
    const state = readState(dep.stateFile);
    const classification = classifyTargetState(preCallBuffer, state, { legacyMarkerDetector });

    // Never patch twice: verify and skip cleanly with zero writes.
    if (classification.status === 'new-patched') {
      const check = verifyPatchedBuffer(preCallBuffer, {
        forbiddenMarkers,
        postconditions: definition.postconditions || [],
      });
      if (!check.ok) {
        const err = new Error(`PATCH_SELF_TEST_FAILED: ${check.problems.join('; ')}`);
        err.code = 'PATCH_SELF_TEST_FAILED';
        throw err;
      }
      return { ok: true, action: 'skipped-already-patched', status: 'new-patched', patchedHash: preCallHash, wrote: false };
    }

    // Legacy-patched requires a verified original backup; refuse blind re-patching.
    let baseBuffer = preCallBuffer;
    let baseHash = preCallHash;
    if (classification.status === 'legacy-patched') {
      const verifiedOriginal = readVerifiedOriginalBackup(backupFile, state?.originalHash);
      if (!verifiedOriginal) {
        const err = new Error('LEGACY_PATCH_UNVERIFIED: Refusing to patch legacy-patched target without verified original backup');
        err.code = 'LEGACY_PATCH_UNVERIFIED';
        throw err;
      }
      baseBuffer = verifiedOriginal;
      baseHash = state.originalHash;
    } else if (classification.status === 'drifted') {
      const err = new Error('PATCH_DRIFT_REFUSED: Target bytes diverged from known original or patched state');
      err.code = 'PATCH_DRIFT_REFUSED';
      throw err;
    }

    // Refuse clean base if definition restricts supported base hashes.
    if (Array.isArray(definition.baseHashes) && definition.baseHashes.length > 0 && !definition.baseHashes.includes(baseHash)) {
      const err = new Error(`PATCH_BASE_UNSUPPORTED: Base hash ${baseHash} is not supported by "${definition.id}"`);
      err.code = 'PATCH_BASE_UNSUPPORTED';
      throw err;
    }

    // Build candidate purely from verified base buffer and validate BEFORE touching live target.
    const candidateBuffer = Buffer.from(definition.plan(Buffer.from(baseBuffer)));
    const candidateCheck = verifyPatchedBuffer(candidateBuffer, {
      forbiddenMarkers,
      postconditions: definition.postconditions || [],
    });
    if (!candidateCheck.ok) {
      const err = new Error(`PATCH_CANDIDATE_INVALID: ${candidateCheck.problems.join('; ')}`);
      err.code = 'PATCH_CANDIDATE_INVALID';
      throw err;
    }
    const patchedHash = sha256Buffer(candidateBuffer);

    // Ensure verified original backup exists before swapping live target.
    if (!fs.existsSync(backupFile)) {
      atomicWriteFileSync(backupFile, baseBuffer, { mode: 0o600 });
    } else if (sha256File(backupFile) !== baseHash) {
      const err = new Error('BACKUP_CONFLICT: Existing original backup hash does not match verified base');
      err.code = 'BACKUP_CONFLICT';
      throw err;
    }

    const previousState = fs.existsSync(dep.stateFile) ? fs.readFileSync(dep.stateFile) : null;
    const nextState = {
      schema: PATCH_STATE_SCHEMA_VERSION,
      product: PRODUCT_NAME,
      version: getKitVersion(),
      definitionId: definition.id,
      target: definition.target,
      hostVersion,
      originalHash: baseHash,
      patchedHash,
      marker: CANONICAL_RUNTIME_MARKER,
      appliedAt: new Date().toISOString(),
    };

    try {
      atomicWriteFileSync(targetFile, candidateBuffer);
      if (onHook) onHook('after_swap', { targetFile, patchedHash });

      const liveAfter = fs.readFileSync(targetFile);
      const postCheck = verifyPatchedBuffer(liveAfter, {
        forbiddenMarkers,
        postconditions: definition.postconditions || [],
      });
      if (!postCheck.ok || sha256Buffer(liveAfter) !== patchedHash) {
        throw new Error(`Post-patch self-test failed: ${postCheck.problems.join('; ') || 'hash mismatch'}`);
      }

      atomicWriteFileSync(dep.stateFile, `${JSON.stringify(nextState, null, 2)}\n`, { mode: 0o600 });
      return { ok: true, action: 'patched', status: 'new-patched', originalHash: baseHash, patchedHash, wrote: true };
    } catch (error) {
      // Automatic rollback to exact pre-call bytes and state.
      atomicWriteFileSync(targetFile, preCallBuffer);
      if (previousState !== null) {
        atomicWriteFileSync(dep.stateFile, previousState, { mode: 0o600 });
      } else if (fs.existsSync(dep.stateFile)) {
        fs.rmSync(dep.stateFile, { force: true });
      }
      if (sha256File(targetFile) !== preCallHash) {
        const rbErr = new Error(`ROLLBACK_REQUIRED: Automatic restore hash mismatch after ${error.message}`);
        rbErr.code = 'ROLLBACK_REQUIRED';
        throw rbErr;
      }
      const wrapped = new Error(`PATCH_ROLLED_BACK: ${error.message}`);
      wrapped.code = 'PATCH_ROLLED_BACK';
      wrapped.cause = error;
      throw wrapped;
    }
  }, { purpose: 'agy-kit-patch' });
}

export async function restorePatchTransaction({
  targetFile,
  deploymentId,
  home,
  platform = process.platform,
  env = process.env,
  stateDirOverride = '',
} = {}) {
  const layout = resolveStateLayout({ home, platform, env, override: stateDirOverride });
  const dep = layout.patchDeploymentPaths(deploymentId);
  const backupFile = path.join(dep.backupsDir, 'original.bin');

  return withLock(layout.lockPath('patch'), async () => {
    const state = readState(dep.stateFile);
    if (!state?.originalHash) {
      const err = new Error('PATCH_BACKUP_UNVERIFIED: No patch state with verified original hash');
      err.code = 'PATCH_BACKUP_UNVERIFIED';
      throw err;
    }
    const original = readVerifiedOriginalBackup(backupFile, state.originalHash);
    if (!original) {
      const err = new Error('PATCH_BACKUP_UNVERIFIED: Original backup missing or checksum mismatch');
      err.code = 'PATCH_BACKUP_UNVERIFIED';
      throw err;
    }
    atomicWriteFileSync(targetFile, original);
    if (sha256File(targetFile) !== state.originalHash) {
      const err = new Error('RESTORE_VERIFY_FAILED: Restored file hash mismatch');
      err.code = 'RESTORE_VERIFY_FAILED';
      throw err;
    }
    return { ok: true, restored: true, originalHash: state.originalHash };
  }, { purpose: 'agy-kit-patch-restore' });
}
