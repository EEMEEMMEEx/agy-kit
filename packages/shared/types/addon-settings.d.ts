export declare const ADDON_SETTINGS_FILE: string;
export declare const SUBAGENT_TIERS: readonly ['inherit', 'flash_lite', 'flash', 'pro'];
export type SubagentTier = (typeof SUBAGENT_TIERS)[number];
export declare const MODEL_ALIAS: RegExp;
export declare const SUBAGENT_TYPE: RegExp;
export declare const KNOWN_ADDON_SETTINGS_KEYS: readonly string[];

export interface AddonSettings {
  hiddenNativeModels: string[];
  subagentTierMap: Partial<Record<SubagentTier, string>>;
  subagentTypeMap: Record<string, string>;
  modelAliases: Record<string, string>;
  nativeOverflowModel?: string;
}

export interface AddonSettingsError {
  field: string;
  message: string;
}

export declare function defaultAddonSettings(): AddonSettings;
export declare function parseAddonSettings(text: string, warn?: (message: string) => void): AddonSettings;
export declare function validateAddonSettingsStrict(
  input: unknown,
  options?: { savedModelNames?: string[] },
): { ok: boolean; errors: AddonSettingsError[]; value: Record<string, unknown> | null };
export declare function mergeAddonSettingsRaw(
  rawText: string,
  patch: Partial<Pick<AddonSettings, 'subagentTypeMap' | 'modelAliases' | 'nativeOverflowModel'>>,
): Record<string, unknown>;
