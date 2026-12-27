import { withLock } from '../core/locks.mjs';
import { resolveStateLayout } from '../core/state-layout.mjs';
import { createInstallerJournal, saveInstallerJournal } from './journal.mjs';
import { COMPONENT_ORDER, createComponentRegistry, resolveInstallOrder } from './registry.mjs';

function buildContext({ home, platform, env, stateDirOverride, resources, keepSettings, purgeData, options }) {
  const layout = resolveStateLayout({ home, platform, env, override: stateDirOverride || '' });
  return {
    layout,
    resources: resources || '',
    keepSettings: keepSettings !== false,
    purgeData: Boolean(purgeData),
    options: options || {},
  };
}

export function planInstall({
  components = COMPONENT_ORDER,
  home,
  platform = process.platform,
  env = process.env,
  stateDirOverride = '',
  resources = '',
  registry = createComponentRegistry(),
  runtimeCheck = null,
  options = {},
} = {}) {
  const ctx = buildContext({ home, platform, env, stateDirOverride, resources, options });
  const ordered = resolveInstallOrder(components, registry);
  const quiescence = runtimeCheck ? runtimeCheck() : { quiescent: true, active: [] };
  const actions = [];
  const skipped = [];
  const conflicts = [];

  for (const comp of ordered) {
    const detected = comp.detect(ctx);
    const plan = comp.planInstall(ctx, detected);
    if (plan.conflicts && plan.conflicts.length > 0) {
      conflicts.push(...plan.conflicts.map((c) => ({ component: comp.id, ...c })));
    }
    if (plan.skip) {
      skipped.push({ component: comp.id, reason: plan.reason || 'already-installed' });
      continue;
    }
    for (const step of plan.actions || []) {
      actions.push({
        component: comp.id,
        dependencies: [...(comp.dependencies || [])],
        lockScope: comp.lockScope || 'install',
        retainsData: Boolean(comp.retainsUserData),
        ...step,
      });
    }
  }

  return {
    ok: quiescence.quiescent && conflicts.length === 0,
    mode: 'install',
    dryRun: true,
    quiescence,
    order: ordered.map((c) => c.id),
    actions,
    skipped,
    conflicts,
  };
}

export async function applyInstall({
  components = COMPONENT_ORDER,
  home,
  platform = process.platform,
  env = process.env,
  stateDirOverride = '',
  resources = '',
  registry = createComponentRegistry(),
  runtimeCheck = null,
  dryRun = false,
  options = {},
} = {}) {
  if (dryRun) {
    return planInstall({ components, home, platform, env, stateDirOverride, resources, registry, runtimeCheck, options });
  }

  const ctx = buildContext({ home, platform, env, stateDirOverride, resources, options });
  const ordered = resolveInstallOrder(components, registry);

  return withLock(ctx.layout.lockPath('install'), async () => {
    const plan = planInstall({ components, home, platform, env, stateDirOverride, resources, registry, runtimeCheck, options });
    if (!plan.quiescence.quiescent) {
      const err = new Error(`RUNTIME_NOT_QUIESCENT: ${(plan.quiescence.active || []).join(', ')}`);
      err.code = 'RUNTIME_NOT_QUIESCENT';
      throw err;
    }
    if (plan.conflicts.length > 0) {
      const err = new Error(`INSTALL_CONFLICT: ${JSON.stringify(plan.conflicts)}`);
      err.code = 'INSTALL_CONFLICT';
      err.conflicts = plan.conflicts;
      throw err;
    }

    const journal = createInstallerJournal({ mode: 'install', components: plan.order });
    saveInstallerJournal(ctx.layout, journal);
    const applied = [];

    try {
      for (const comp of ordered) {
        const step = { component: comp.id, status: 'running', ts: new Date().toISOString() };
        journal.steps.push(step);
        saveInstallerJournal(ctx.layout, journal);

        const result = await comp.install(ctx);
        const verified = await comp.verify(ctx);
        if (!verified?.ok) {
          const err = new Error(`INSTALL_VERIFY_FAILED: Component "${comp.id}" failed verification`);
          err.code = 'INSTALL_VERIFY_FAILED';
          err.details = verified;
          throw err;
        }
        applied.push(comp);
        step.status = 'verified';
        step.result = result || { ok: true };
        saveInstallerJournal(ctx.layout, journal);
      }

      journal.phase = 'completed';
      saveInstallerJournal(ctx.layout, journal);
      return { ok: true, mode: 'install', dryRun: false, order: plan.order, journal };
    } catch (error) {
      const rollbackErrors = [];
      for (const comp of [...applied].reverse()) {
        try {
          await comp.uninstall({ ...ctx, keepSettings: true, purgeData: false, isRollback: true });
        } catch (rbErr) {
          rollbackErrors.push({ component: comp.id, message: rbErr.message });
        }
      }
      journal.phase = rollbackErrors.length === 0 ? 'rolled-back' : 'failed';
      journal.error = error.message;
      if (rollbackErrors.length > 0) journal.rollbackErrors = rollbackErrors;
      saveInstallerJournal(ctx.layout, journal);
      error.rollbackErrors = rollbackErrors;
      throw error;
    }
  }, { purpose: 'agy-kit-install' });
}
