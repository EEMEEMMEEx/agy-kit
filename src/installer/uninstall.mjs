import { withLock } from '../core/locks.mjs';
import { resolveStateLayout } from '../core/state-layout.mjs';
import { createInstallerJournal, saveInstallerJournal } from './journal.mjs';
import { COMPONENT_ORDER, createComponentRegistry, resolveUninstallOrder } from './registry.mjs';

function buildContext({ home, platform, env, stateDirOverride, resources, keepSettings, purgeData, options }) {
  const layout = resolveStateLayout({ home, platform, env, override: stateDirOverride || '' });
  return {
    layout,
    resources: resources || '',
    keepSettings: keepSettings !== false,
    purgeData: Boolean(purgeData),
    preservesNativeChatHistory: true,
    options: options || {},
  };
}

export function planUninstall({
  components = COMPONENT_ORDER,
  home,
  platform = process.platform,
  env = process.env,
  stateDirOverride = '',
  resources = '',
  keepSettings = true,
  purgeData = false,
  registry = createComponentRegistry(),
  runtimeCheck = null,
  options = {},
} = {}) {
  const ctx = buildContext({ home, platform, env, stateDirOverride, resources, keepSettings, purgeData, options });
  const ordered = resolveUninstallOrder(components, registry);
  const quiescence = runtimeCheck ? runtimeCheck() : { quiescent: true, active: [] };
  const actions = [];
  const retainedData = [];

  for (const comp of ordered) {
    const detected = comp.detect(ctx);
    const plan = comp.planUninstall(ctx, detected);
    for (const step of plan.actions || []) {
      actions.push({
        component: comp.id,
        lockScope: comp.lockScope || 'install',
        preservesNativeChatHistory: true,
        ...step,
      });
    }
    if (plan.retainedData && plan.retainedData.length > 0) {
      retainedData.push(...plan.retainedData.map((item) => ({ component: comp.id, ...item })));
    }
  }

  return {
    ok: quiescence.quiescent,
    mode: 'uninstall',
    dryRun: true,
    keepSettings: ctx.keepSettings,
    purgeData: ctx.purgeData,
    preservesNativeChatHistory: true,
    quiescence,
    order: ordered.map((c) => c.id),
    actions,
    retainedData,
  };
}

export async function applyUninstall({
  components = COMPONENT_ORDER,
  home,
  platform = process.platform,
  env = process.env,
  stateDirOverride = '',
  resources = '',
  keepSettings = true,
  purgeData = false,
  registry = createComponentRegistry(),
  runtimeCheck = null,
  dryRun = false,
  options = {},
} = {}) {
  if (dryRun) {
    return planUninstall({
      components,
      home,
      platform,
      env,
      stateDirOverride,
      resources,
      keepSettings,
      purgeData,
      registry,
      runtimeCheck,
      options,
    });
  }

  const ctx = buildContext({ home, platform, env, stateDirOverride, resources, keepSettings, purgeData, options });
  const ordered = resolveUninstallOrder(components, registry);

  return withLock(ctx.layout.lockPath('install'), async () => {
    const plan = planUninstall({
      components,
      home,
      platform,
      env,
      stateDirOverride,
      resources,
      keepSettings,
      purgeData,
      registry,
      runtimeCheck,
      options,
    });
    if (!plan.quiescence.quiescent) {
      const err = new Error(`RUNTIME_NOT_QUIESCENT: ${(plan.quiescence.active || []).join(', ')}`);
      err.code = 'RUNTIME_NOT_QUIESCENT';
      throw err;
    }

    const journal = createInstallerJournal({ mode: 'uninstall', components: plan.order });
    saveInstallerJournal(ctx.layout, journal);

    try {
      for (const comp of ordered) {
        const step = { component: comp.id, status: 'running', ts: new Date().toISOString() };
        journal.steps.push(step);
        saveInstallerJournal(ctx.layout, journal);

        const result = await comp.uninstall(ctx);
        step.status = 'completed';
        step.result = result || { ok: true };
        saveInstallerJournal(ctx.layout, journal);
      }

      journal.phase = 'completed';
      saveInstallerJournal(ctx.layout, journal);
      return {
        ok: true,
        mode: 'uninstall',
        dryRun: false,
        order: plan.order,
        keepSettings: ctx.keepSettings,
        purgeData: ctx.purgeData,
        preservesNativeChatHistory: true,
        retainedData: plan.retainedData,
        journal,
      };
    } catch (error) {
      journal.phase = 'failed';
      journal.error = error.message;
      saveInstallerJournal(ctx.layout, journal);
      throw error;
    }
  }, { purpose: 'agy-kit-uninstall' });
}
