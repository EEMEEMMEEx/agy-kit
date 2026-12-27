import { loadConfig, saveConfig } from '../../core/config.mjs';
import { createLogger } from '../../core/logging.mjs';
import { resolveStateLayout } from '../../core/state-layout.mjs';
import { formatUserAgent, getKitVersion } from '../../core/version.mjs';
import { getUnifiedProvider, resolveUnifiedPricing, selectFailoverChain } from '../routing/index.mjs';

export function createGatewayRuntimeContext({
  home,
  platform = process.platform,
  env = process.env,
  stateDirOverride = '',
  logOptions = {},
} = {}) {
  const layout = resolveStateLayout({ home, platform, env, override: stateDirOverride });
  const logger = createLogger({ logFile: layout.logFile, scope: 'gateway', ...logOptions });

  return {
    product: 'agy-kit-gateway',
    version: getKitVersion(),
    userAgent: formatUserAgent('agy-kit-gateway'),
    paths: {
      stateDir: layout.gatewayStateDir,
      dbDir: layout.gatewayDbDir,
      dbPath: layout.gatewayDbPath,
      certsDir: layout.gatewayCertsDir,
      authDir: layout.gatewayAuthDir,
      configFile: layout.configFile,
      logFile: layout.logFile,
    },
    logger,
    loadGatewayConfig: () => loadConfig(layout.configFile).gateway,
    saveGatewayConfig: (gatewaySection) => {
      const current = loadConfig(layout.configFile);
      current.gateway = gatewaySection;
      return saveConfig(layout.configFile, current).gateway;
    },
    resolveProvider: getUnifiedProvider,
    resolvePricing: resolveUnifiedPricing,
    selectFailoverChain,
  };
}
