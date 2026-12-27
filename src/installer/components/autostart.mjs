import fs from 'node:fs';

export function createAutostartComponent(adapter = {}) {
  return {
    id: 'autostart',
    dependencies: ['patch'],
    lockScope: 'install',
    retainsUserData: false,
    ownedPaths: (ctx) => [ctx.layout.autostartFile],
    detect: (ctx) => (adapter.detect ? adapter.detect(ctx) : { registered: fs.existsSync(ctx.layout.autostartFile) }),
    planInstall: (ctx) => ({
      skip: false,
      actions: [{ op: 'register-autostart', target: ctx.layout.autostartFile }],
      conflicts: [],
    }),
    install: (ctx) => (adapter.install ? adapter.install(ctx) : { ok: true, target: ctx.layout.autostartFile }),
    verify: (ctx) => (adapter.verify ? adapter.verify(ctx) : { ok: true }),
    planUninstall: (ctx, detected) => ({
      actions: detected.registered ? [{ op: 'remove-autostart', target: ctx.layout.autostartFile }] : [],
      retainedData: [],
    }),
    uninstall: (ctx) => (adapter.uninstall ? adapter.uninstall(ctx) : { ok: true }),
  };
}
