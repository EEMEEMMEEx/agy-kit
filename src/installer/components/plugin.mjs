import fs from 'node:fs';

export function createPluginComponent(adapter = {}) {
  return {
    id: 'plugin',
    dependencies: [],
    lockScope: 'install',
    retainsUserData: true,
    ownedPaths: (ctx) => [ctx.layout.host.pluginInstallDir, ctx.layout.pluginStateDir, ctx.layout.pluginSidecarStateDir],
    detect: (ctx) => {
      if (adapter.detect) return adapter.detect(ctx);
      return {
        installed: fs.existsSync(ctx.layout.host.pluginInstallDir),
        hasUserData: fs.existsSync(ctx.layout.pluginStateDir),
      };
    },
    planInstall: (ctx, detected) => ({
      skip: false,
      actions: [
        { op: detected.installed ? 'update-plugin-package' : 'install-plugin-package', target: ctx.layout.host.pluginInstallDir },
        { op: 'ensure-plugin-state', target: ctx.layout.pluginStateDir },
      ],
      conflicts: [],
    }),
    install: (ctx) => (adapter.install ? adapter.install(ctx) : { ok: true, target: ctx.layout.host.pluginInstallDir }),
    verify: (ctx) => (adapter.verify ? adapter.verify(ctx) : { ok: true }),
    planUninstall: (ctx, detected) => ({
      actions: detected.installed ? [{ op: 'remove-plugin-package', target: ctx.layout.host.pluginInstallDir }] : [],
      retainedData: ctx.purgeData || !ctx.keepSettings ? [] : [{ path: ctx.layout.pluginStateDir, reason: 'keep-settings' }],
    }),
    uninstall: (ctx) => (adapter.uninstall ? adapter.uninstall(ctx) : { ok: true, retainedUserData: !ctx.purgeData }),
  };
}
