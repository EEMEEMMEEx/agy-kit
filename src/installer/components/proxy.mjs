export function createProxyComponent(adapter = {}) {
  return {
    id: 'proxy',
    dependencies: [],
    lockScope: 'install',
    retainsUserData: true,
    ownedPaths: (ctx) => [ctx.layout.runDir],
    detect: (ctx) => (adapter.detect ? adapter.detect(ctx) : { configured: true }),
    planInstall: (ctx) => ({
      skip: false,
      actions: [{ op: 'configure-local-proxy', target: ctx.layout.configFile }],
      conflicts: [],
    }),
    install: (ctx) => (adapter.install ? adapter.install(ctx) : { ok: true }),
    verify: (ctx) => (adapter.verify ? adapter.verify(ctx) : { ok: true }),
    planUninstall: (ctx) => ({
      actions: [{ op: 'stop-local-proxy', target: ctx.layout.lockPath('proxy') }],
      retainedData: [],
    }),
    uninstall: (ctx) => (adapter.uninstall ? adapter.uninstall(ctx) : { ok: true }),
  };
}
