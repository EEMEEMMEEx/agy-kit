import fs from 'node:fs';

export function createPatchComponent(adapter = {}) {
  return {
    id: 'patch',
    dependencies: [],
    lockScope: 'patch',
    retainsUserData: true,
    ownedPaths: (ctx) => [ctx.layout.patchStateDir, ctx.layout.patchBackupsDir],
    detect: (ctx) => {
      if (adapter.detect) return adapter.detect(ctx);
      return {
        hasState: fs.existsSync(ctx.layout.patchStateDir),
        hasResources: Boolean(ctx.resources && fs.existsSync(ctx.resources)),
      };
    },
    planInstall: (ctx, detected) => ({
      skip: false,
      actions: [
        { op: 'verify-original-backup', target: ctx.layout.patchBackupsDir },
        { op: 'apply-patch', target: ctx.resources || '<unspecified-resources>', hasResources: detected.hasResources },
      ],
      conflicts: [],
    }),
    install: (ctx) => (adapter.install ? adapter.install(ctx) : { ok: true, target: ctx.resources }),
    verify: (ctx) => (adapter.verify ? adapter.verify(ctx) : { ok: true }),
    planUninstall: (ctx, detected) => ({
      actions: detected.hasState ? [{ op: 'restore-original-app', target: ctx.resources || '<unspecified-resources>' }] : [],
      retainedData: ctx.purgeData ? [] : [{ path: ctx.layout.patchBackupsDir, reason: 'verified-backup-retention' }],
    }),
    uninstall: (ctx) => (adapter.uninstall ? adapter.uninstall(ctx) : { ok: true, retainedBackups: !ctx.purgeData }),
  };
}
