/**
 * Addon-wide settings that do not belong to a single custom model.
 * Delegates parsing and validation to `@agy-kit/shared/addon-settings` so the runtime
 * parser and the sidecar editor share a single authoritative implementation.
 */
import { loadSharedRuntime } from './sharedLoader';

export type SubagentTier = 'inherit' | 'flash_lite' | 'flash' | 'pro';

export interface AddonSettings {
  /** Native model IDs removed from the picker groups (`agentModelSorts`). */
  hiddenNativeModels: string[];
  /** Saved custom model names for native subagent tiers, used only under built-in parents. */
  subagentTierMap: Partial<Record<SubagentTier, string>>;
  /**
   * Targets for subagent types (the `TypeName` of `invoke_subagent`, such as `browser`), keyed in
   * lower case. A value is `inherit` (the parent's custom model) or a saved name or `@` alias.
   */
  subagentTypeMap: Record<string, string>;
  /** `@name` aliases for saved custom model names, accepted by subagents and delegation. */
  modelAliases: Record<string, string>;
  /** Saved name or `@` alias that takes native generation requests after a Google quota error. */
  nativeOverflowModel?: string;
}

interface SharedAddonSettingsModule {
  ADDON_SETTINGS_FILE: string;
  SUBAGENT_TIERS: readonly SubagentTier[];
  MODEL_ALIAS: RegExp;
  defaultAddonSettings(): AddonSettings;
  parseAddonSettings(text: string, warn?: (message: string) => void): AddonSettings;
}

const shared = loadSharedRuntime<SharedAddonSettingsModule>(
  (mod) => typeof mod.parseAddonSettings === 'function' && typeof mod.defaultAddonSettings === 'function',
  (req) => req('@agy-kit/shared/addon-settings') as SharedAddonSettingsModule,
);

export const ADDON_SETTINGS_FILE = shared.ADDON_SETTINGS_FILE;
export const SUBAGENT_TIERS = shared.SUBAGENT_TIERS;
export const MODEL_ALIAS = shared.MODEL_ALIAS;

export function defaultAddonSettings(): AddonSettings {
  return shared.defaultAddonSettings();
}

export function parseAddonSettings(text: string, warn: (message: string) => void = () => {}): AddonSettings {
  return shared.parseAddonSettings(text, warn);
}

interface SettingsReader {
  existsSync(path: string): boolean;
  readFileSync(path: string, encoding: 'utf8'): string;
}

const lastRead = new Map<string, { text: string; settings: AddonSettings }>();

/** Read the settings file; a missing or unreadable file yields the defaults. */
export function readAddonSettings(
  fs: SettingsReader,
  filename: string,
  warn: (message: string) => void = () => {},
): AddonSettings {
  try {
    if (!fs.existsSync(filename)) return defaultAddonSettings();
    const text = String(fs.readFileSync(filename, 'utf8'));
    // The proxy reads the file per request; parse and warn again only after it changed.
    const cached = lastRead.get(filename);
    if (cached?.text === text) return cached.settings;
    const settings = parseAddonSettings(text, warn);
    lastRead.set(filename, { text, settings });
    return settings;
  } catch (error) {
    warn(`Could not read ${ADDON_SETTINGS_FILE}: ${error instanceof Error ? error.message : String(error)}`);
    return defaultAddonSettings();
  }
}

/** Clear the per-file cache (used by tests). */
export function clearAddonSettingsCache(): void {
  lastRead.clear();
}
