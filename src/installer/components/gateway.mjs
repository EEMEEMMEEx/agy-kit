import fs from 'node:fs';

export function createGatewayComponent(adapter = {}) {
  return {
    id: 'gateway',
    dependencies: ['plugin'],
    lockScope: 'install',
    retainsUserData: true,
    ownedPaths: (ctx) => [ctx.layout.gatewayStateDir, ctx.layout.gatewayDbPath],
    detect: (ctx) => {
      if (adapter.detect) return adapter.detect(ctx);
      return {
        configured: fs.existsSync(ctx.layout.gatewayStateDir),
        hasDatabase: fs.existsSync(ctx.layout.gatewayDbPath),
      };
    },
    planInstall: (ctx) => ({
      skip: false,
      actions: [
        { op: 'ensure-gateway-state', target: ctx.layout.gatewayStateDir },
        { op: 'configure-gateway', target: ctx.layout.configFile },
      ],
      conflicts: [],
    }),
    install: (ctx) => (adapter.install ? adapter.install(ctx) : { ok: true, target: ctx.layout.gatewayStateDir }),
    verify: (ctx) => (adapter.verify ? adapter.verify(ctx) : { ok: true }),
    planUninstall: (ctx, detected) => ({
      actions: detected.configured ? [{ op: 'stop-gateway-service', target: ctx.layout.gatewayStateDir }] : [],
      retainedData: ctx.purgeData ? [] : [{ path: ctx.layout.gatewayDbPath, reason: 'user-history-retention' }],
    }),
    uninstall: (ctx) => (adapter.uninstall ? adapter.uninstall(ctx) : { ok: true, retainedDatabase: !ctx.purgeData }),
  };
}
