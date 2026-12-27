/**
 * Shared validator and parser for `addon_settings.json` (patcher proxy runtime + sidecar editor).
 * Pure ESM with zero Node built-in dependencies so both browser/sidecar and Node can import it.
 */
export const ADDON_SETTINGS_FILE = 'addon_settings.json';
export const SUBAGENT_TIERS = Object.freeze(['inherit', 'flash_lite', 'flash', 'pro']);
/** `@` followed by a letter or digit, then letters, digits, `.`, `_` or `-`. */
export const MODEL_ALIAS = /^@[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const SUBAGENT_TYPE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const KNOWN_ADDON_SETTINGS_KEYS = Object.freeze([
  'hiddenNativeModels',
  'subagentTierMap',
  'subagentTypeMap',
  'modelAliases',
  'nativeOverflowModel',
]);

const KNOWN_KEYS = new Set(KNOWN_ADDON_SETTINGS_KEYS);
const TIER_SET = new Set(SUBAGENT_TIERS);
const MAX_ENTRIES = 128;
const MAX_VALUE_LEN = 256;

export function defaultAddonSettings() {
  return { hiddenNativeModels: [], subagentTierMap: {}, subagentTypeMap: {}, modelAliases: {} };
}

function modelIds(value) {
  if (!Array.isArray(value)) return undefined;
  const ids = [];
  for (const item of value) {
    if (typeof item !== 'string') return undefined;
    const id = item.trim().replace(/^models\//, '');
    if (!id || id.length > MAX_VALUE_LEN) return undefined;
    ids.push(id);
  }
  return [...new Set(ids)];
}

/**
 * Lenient runtime parser: matches patcher behavior verbatim.
 * Invalid entries are reported via `warn` and ignored, never guessed.
 */
export function parseAddonSettings(text, warn = () => {}) {
  const settings = defaultAddonSettings();
  let raw;
  try {
    raw = JSON.parse(String(text).replace(/^\uFEFF/, ''));
  } catch {
    warn(`${ADDON_SETTINGS_FILE} is not valid JSON; using the defaults`);
    return settings;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    warn(`${ADDON_SETTINGS_FILE} must contain a JSON object; using the defaults`);
    return settings;
  }
  for (const key of Object.keys(raw)) {
    if (!KNOWN_KEYS.has(key)) warn(`Ignoring unknown setting "${key}" in ${ADDON_SETTINGS_FILE}`);
  }
  if (raw.hiddenNativeModels !== undefined) {
    const ids = modelIds(raw.hiddenNativeModels);
    if (ids) settings.hiddenNativeModels = ids;
    else warn(`hiddenNativeModels in ${ADDON_SETTINGS_FILE} must be an array of model IDs; ignoring it`);
  }
  if (raw.subagentTierMap !== undefined) {
    const value = raw.subagentTierMap;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [tier, target] of Object.entries(value)) {
        if (!TIER_SET.has(tier)) {
          warn(`Ignoring unknown tier "${tier}" in subagentTierMap; expected ${SUBAGENT_TIERS.join(', ')}`);
        } else if (typeof target === 'string' && target.trim() && target.length <= MAX_VALUE_LEN) {
          settings.subagentTierMap[tier] = target.trim();
        } else {
          warn(`subagentTierMap.${tier} must be the saved name or @alias of a custom model; ignoring it`);
        }
      }
    } else warn(`subagentTierMap in ${ADDON_SETTINGS_FILE} must be an object; ignoring it`);
  }
  if (raw.subagentTypeMap !== undefined) {
    const value = raw.subagentTypeMap;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [type, target] of Object.entries(value)) {
        if (!SUBAGENT_TYPE.test(type)) {
          warn(`Ignoring subagent type "${type}" in subagentTypeMap; use letters, digits, ".", "_" or "-"`);
        } else if (typeof target === 'string' && target.trim() && target.length <= MAX_VALUE_LEN) {
          const trimmed = target.trim();
          settings.subagentTypeMap[type.toLowerCase()] = trimmed.toLowerCase() === 'inherit' ? 'inherit' : trimmed;
        } else {
          warn(`subagentTypeMap.${type} must be "inherit" or the saved name or @alias of a custom model; ignoring it`);
        }
      }
    } else warn(`subagentTypeMap in ${ADDON_SETTINGS_FILE} must be an object; ignoring it`);
  }
  if (raw.modelAliases !== undefined) {
    const value = raw.modelAliases;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [alias, target] of Object.entries(value)) {
        if (!MODEL_ALIAS.test(alias)) {
          warn(`Ignoring alias "${alias}" in modelAliases; start it with @ and use letters, digits, ".", "_" or "-"`);
        } else if (typeof target === 'string' && target.trim() && !target.trim().startsWith('@') && target.length <= MAX_VALUE_LEN) {
          settings.modelAliases[alias] = target.trim();
        } else {
          warn(`modelAliases.${alias} must be the saved name of a custom model; ignoring it`);
        }
      }
    } else warn(`modelAliases in ${ADDON_SETTINGS_FILE} must be an object; ignoring it`);
  }
  if (raw.nativeOverflowModel !== undefined) {
    const value = raw.nativeOverflowModel;
    if (typeof value === 'string' && value.trim() && value.length <= MAX_VALUE_LEN) settings.nativeOverflowModel = value.trim();
    else warn(`nativeOverflowModel must be the saved name or @alias of a custom model; ignoring it`);
  }
  return settings;
}

/**
 * Strict editor validator: rejects invalid syntax, duplicate case-folded type keys,
 * dangling model/alias targets (when `savedModelNames` is supplied), and oversized maps.
 * Preserves unknown keys in `merged` so untouched settings survive round-trips.
 */
export function validateAddonSettingsStrict(input, options = {}) {
  const errors = [];
  const checkModels = Array.isArray(options.savedModelNames);
  const savedSet = new Set(checkModels ? options.savedModelNames.map((n) => String(n).trim()).filter(Boolean) : []);
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: [{ field: 'root', message: `${ADDON_SETTINGS_FILE} must be a JSON object.` }], value: null };
  }

  const normalizedAliases = {};
  if (input.modelAliases !== undefined) {
    if (!input.modelAliases || typeof input.modelAliases !== 'object' || Array.isArray(input.modelAliases)) {
      errors.push({ field: 'modelAliases', message: 'modelAliases must be an object.' });
    } else {
      const entries = Object.entries(input.modelAliases);
      if (entries.length > MAX_ENTRIES) {
        errors.push({ field: 'modelAliases', message: `modelAliases exceeds maximum of ${MAX_ENTRIES} entries.` });
      }
      for (const [alias, target] of entries) {
        if (!MODEL_ALIAS.test(alias)) {
          errors.push({
            field: `modelAliases.${alias}`,
            message: `Invalid alias "${alias}". Start with @ and use letters, digits, ".", "_" or "-".`,
          });
          continue;
        }
        if (typeof target !== 'string' || !target.trim() || target.trim().length > MAX_VALUE_LEN) {
          errors.push({ field: `modelAliases.${alias}`, message: `Alias "${alias}" target must be a non-empty custom model name.` });
          continue;
        }
        const trimmed = target.trim();
        if (trimmed.startsWith('@')) {
          errors.push({ field: `modelAliases.${alias}`, message: `Alias "${alias}" cannot point to another alias ("${trimmed}").` });
          continue;
        }
        if (checkModels && !savedSet.has(trimmed)) {
          errors.push({ field: `modelAliases.${alias}`, message: `Model "${trimmed}" is not in saved custom models.` });
          continue;
        }
        normalizedAliases[alias] = trimmed;
      }
    }
  }

  const aliasSet = new Set(Object.keys(normalizedAliases));
  const targetExists = (target) => {
    if (!checkModels) return true;
    return target.startsWith('@') ? aliasSet.has(target) : savedSet.has(target);
  };

  const normalizedTypes = {};
  if (input.subagentTypeMap !== undefined) {
    if (!input.subagentTypeMap || typeof input.subagentTypeMap !== 'object' || Array.isArray(input.subagentTypeMap)) {
      errors.push({ field: 'subagentTypeMap', message: 'subagentTypeMap must be an object.' });
    } else {
      const entries = Object.entries(input.subagentTypeMap);
      if (entries.length > MAX_ENTRIES) {
        errors.push({ field: 'subagentTypeMap', message: `subagentTypeMap exceeds maximum of ${MAX_ENTRIES} entries.` });
      }
      const seenLower = new Map();
      for (const [typeKey, target] of entries) {
        if (!SUBAGENT_TYPE.test(typeKey)) {
          errors.push({
            field: `subagentTypeMap.${typeKey}`,
            message: `Invalid subagent type "${typeKey}". Use letters, digits, ".", "_" or "-".`,
          });
          continue;
        }
        const lower = typeKey.toLowerCase();
        if (seenLower.has(lower)) {
          errors.push({
            field: `subagentTypeMap.${typeKey}`,
            message: `Duplicate subagent type "${typeKey}" (conflicts with "${seenLower.get(lower)}" after lowercasing).`,
          });
          continue;
        }
        seenLower.set(lower, typeKey);
        if (typeof target !== 'string' || !target.trim() || target.trim().length > MAX_VALUE_LEN) {
          errors.push({
            field: `subagentTypeMap.${typeKey}`,
            message: `subagentTypeMap.${typeKey} must be "inherit", a saved model name, or an @alias.`,
          });
          continue;
        }
        const trimmed = target.trim();
        if (trimmed.toLowerCase() === 'inherit') {
          normalizedTypes[lower] = 'inherit';
        } else if (!targetExists(trimmed)) {
          errors.push({
            field: `subagentTypeMap.${typeKey}`,
            message: trimmed.startsWith('@')
              ? `Alias "${trimmed}" is not defined in modelAliases.`
              : `Model "${trimmed}" is not in saved custom models.`,
          });
        } else {
          normalizedTypes[lower] = trimmed;
        }
      }
    }
  }

  let normalizedOverflow;
  if (input.nativeOverflowModel !== undefined && input.nativeOverflowModel !== null && input.nativeOverflowModel !== '') {
    if (typeof input.nativeOverflowModel !== 'string' || !input.nativeOverflowModel.trim() || input.nativeOverflowModel.trim().length > MAX_VALUE_LEN) {
      errors.push({ field: 'nativeOverflowModel', message: 'nativeOverflowModel must be a saved custom model name or @alias.' });
    } else {
      const trimmed = input.nativeOverflowModel.trim();
      if (!targetExists(trimmed)) {
        errors.push({
          field: 'nativeOverflowModel',
          message: trimmed.startsWith('@')
            ? `Overflow alias "${trimmed}" is not defined in modelAliases.`
            : `Overflow model "${trimmed}" is not in saved custom models.`,
        });
      } else {
        normalizedOverflow = trimmed;
      }
    }
  }

  let normalizedHidden;
  if (input.hiddenNativeModels !== undefined) {
    if (!Array.isArray(input.hiddenNativeModels)) {
      errors.push({ field: 'hiddenNativeModels', message: 'hiddenNativeModels must be an array of model IDs.' });
    } else if (input.hiddenNativeModels.length > MAX_ENTRIES) {
      errors.push({ field: 'hiddenNativeModels', message: `hiddenNativeModels exceeds maximum of ${MAX_ENTRIES} entries.` });
    } else {
      const seen = new Set();
      normalizedHidden = [];
      input.hiddenNativeModels.forEach((item, index) => {
        if (typeof item !== 'string') {
          errors.push({ field: `hiddenNativeModels[${index}]`, message: `hiddenNativeModels[${index}] must be a string model ID.` });
          return;
        }
        const id = item.trim().replace(/^models\//, '');
        if (!id || id.length > MAX_VALUE_LEN) {
          errors.push({ field: `hiddenNativeModels[${index}]`, message: `hiddenNativeModels[${index}] must be a non-empty model ID (max ${MAX_VALUE_LEN} chars).` });
          return;
        }
        if (!seen.has(id)) {
          seen.add(id);
          normalizedHidden.push(id);
        }
      });
    }
  }

  const normalizedTiers = {};
  if (input.subagentTierMap !== undefined) {
    if (!input.subagentTierMap || typeof input.subagentTierMap !== 'object' || Array.isArray(input.subagentTierMap)) {
      errors.push({ field: 'subagentTierMap', message: 'subagentTierMap must be an object.' });
    } else {
      for (const [tier, target] of Object.entries(input.subagentTierMap)) {
        if (!TIER_SET.has(tier)) {
          errors.push({
            field: `subagentTierMap.${tier}`,
            message: `Unknown tier "${tier}". Expected one of: ${SUBAGENT_TIERS.join(', ')}.`,
          });
          continue;
        }
        if (typeof target !== 'string' || !target.trim() || target.trim().length > MAX_VALUE_LEN) {
          errors.push({
            field: `subagentTierMap.${tier}`,
            message: `subagentTierMap.${tier} must be a saved custom model name or @alias.`,
          });
          continue;
        }
        const trimmed = target.trim();
        if (trimmed.toLowerCase() === 'inherit') {
          normalizedTiers[tier] = 'inherit';
        } else if (!targetExists(trimmed)) {
          errors.push({
            field: `subagentTierMap.${tier}`,
            message: trimmed.startsWith('@')
              ? `Alias "${trimmed}" is not defined in modelAliases.`
              : `Model "${trimmed}" is not in saved custom models.`,
          });
        } else {
          normalizedTiers[tier] = trimmed;
        }
      }
    }
  }

  const out = { ...input };
  if (normalizedHidden !== undefined) out.hiddenNativeModels = normalizedHidden;
  if (Object.keys(normalizedTiers).length || input.subagentTierMap !== undefined) out.subagentTierMap = normalizedTiers;
  if (Object.keys(normalizedTypes).length || input.subagentTypeMap !== undefined) out.subagentTypeMap = normalizedTypes;
  if (Object.keys(normalizedAliases).length || input.modelAliases !== undefined) out.modelAliases = normalizedAliases;
  if (normalizedOverflow) out.nativeOverflowModel = normalizedOverflow;
  else if (input.nativeOverflowModel === '' || input.nativeOverflowModel === null) delete out.nativeOverflowModel;

  return { ok: errors.length === 0, errors, value: out };
}

/**
 * Merge an editor patch into existing raw JSON text, preserving unknown keys and untouched settings.
 */
export function mergeAddonSettingsRaw(rawText, patch) {
  let base = {};
  if (rawText && String(rawText).trim()) {
    const parsed = JSON.parse(String(rawText).replace(/^\uFEFF/, ''));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      base = { ...parsed };
    }
  }
  if (patch && typeof patch === 'object' && !Array.isArray(patch)) {
    if ('hiddenNativeModels' in patch) base.hiddenNativeModels = patch.hiddenNativeModels;
    if ('subagentTierMap' in patch) base.subagentTierMap = patch.subagentTierMap;
    if ('subagentTypeMap' in patch) base.subagentTypeMap = patch.subagentTypeMap;
    if ('modelAliases' in patch) base.modelAliases = patch.modelAliases;
    if ('nativeOverflowModel' in patch) {
      if (patch.nativeOverflowModel === '' || patch.nativeOverflowModel === null || patch.nativeOverflowModel === undefined) {
        delete base.nativeOverflowModel;
      } else {
        base.nativeOverflowModel = patch.nativeOverflowModel;
      }
    }
  }
  return base;
}
