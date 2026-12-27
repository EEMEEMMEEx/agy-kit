import { createPatchRegistry } from './registry.mjs';
import { applyPatchTransaction, classifyTargetState, restorePatchTransaction } from './transaction.mjs';

export function createPatchEngine(definitions = []) {
  const registry = createPatchRegistry(definitions);
  return {
    registry,
    classify: classifyTargetState,
    apply: async ({ definitionId, ...rest }) => {
      const definition = registry.get(definitionId);
      if (!definition) {
        const err = new Error(`PATCH_DEFINITION_MISSING: Unknown patch definition "${definitionId}"`);
        err.code = 'PATCH_DEFINITION_MISSING';
        throw err;
      }
      return applyPatchTransaction({ definition, ...rest });
    },
    restore: restorePatchTransaction,
  };
}
