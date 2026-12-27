export interface KitConfig {
  schema: number;
  providers: unknown[];
  pricingOverrides: Record<string, unknown>;
}
export declare function kitConfigPath(options?: Record<string, unknown>): string;
export declare function readKitConfig(options?: Record<string, unknown>): KitConfig;
export declare function writeKitConfig(
  config: Partial<KitConfig>,
  options?: Record<string, unknown>,
): { filePath: string; config: KitConfig };
export declare function syncKitConfigToTargets(options?: {
  home?: string;
  platform?: string;
  env?: NodeJS.ProcessEnv;
  dryRun?: boolean;
  projectCustomModels?: boolean;
}): {
  ok: boolean;
  dryRun: boolean;
  gatewayPricingPath: string;
  pluginProvidersPath: string;
  customModelsPath: string;
  providerCount: number;
  customModelCount: number;
  pricingOverrideCount: number;
  gatewayRoutes: Record<string, unknown>;
  patcherEntries: Record<string, unknown>[];
};
