import fs from 'node:fs';

export function createIdeComponent(adapter = {}) {
  return {
    id: 'ide',
    dependencies: ['proxy'],
    lockScope: 'install',
    retainsUserData: true,
    ownedPaths: (ctx) => [ctx.layout.ideStateDir],
    detect: (ctx) => (adapter.detect ? adapter.detect(ctx) : { configured: fs.existsSync(ctx.layout.ideStateDir) }),
    planInstall: (ctx) => ({
      skip: false,
      actions: [{ op: 'configure-ide-integration', target: ctx.layout.ideStateDir }],
      conflicts: [],
    }),
    install: (ctx) => (adapter.install ? adapter.install(ctx) : { ok: true, target: ctx.layout.ideStateDir }),
    verify: (ctx) => (adapter.verify ? adapter.verify(ctx) : { ok: true }),
    planUninstall: (ctx, detected) => ({
      actions: detected.configured ? [{ op: 'remove-ide-integration', target: ctx.layout.ideStateDir }] : [],
      retainedData: [],
    }),
    uninstall: (ctx) => (adapter.uninstall ? adapter.uninstall(ctx) : { ok: true }),
  };
}
