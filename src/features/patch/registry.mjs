export const CANONICAL_RUNTIME_MARKER = '/* agy-kit: vendor-runtime-v2 */';
export const PROXY_MARKER_FILE = 'agy-kit-proxy.json';

function rangesOverlap(a, b) {
  return a.start < b.end && b.start < a.end;
}

export function createPatchRegistry(definitions = []) {
  const byId = new Map();
  const supersededIds = new Set();

  for (const def of definitions) {
    if (!def || typeof def !== 'object' || !def.id || !def.target || typeof def.plan !== 'function') {
      const err = new Error('PATCH_DEFINITION_INVALID: Each definition requires id, target, and plan(buffer)');
      err.code = 'PATCH_DEFINITION_INVALID';
      throw err;
    }
    if (byId.has(def.id)) {
      const err = new Error(`PATCH_DEFINITION_CONFLICT: Duplicate patch definition id "${def.id}"`);
      err.code = 'PATCH_DEFINITION_CONFLICT';
      throw err;
    }
    byId.set(def.id, def);
  }

  for (const def of byId.values()) {
    for (const replacedId of def.replaces || []) {
      if (byId.has(replacedId)) supersededIds.add(replacedId);
    }
  }

  const active = Array.from(byId.values()).filter((d) => !supersededIds.has(d.id));

  // Detect conflicting exclusive groups, duplicate anchors, or overlapping byte ranges.
  for (let i = 0; i < active.length; i += 1) {
    for (let j = i + 1; j < active.length; j += 1) {
      const a = active[i];
      const b = active[j];
      if (a.target !== b.target) continue;

      if (a.exclusiveGroup && b.exclusiveGroup && a.exclusiveGroup === b.exclusiveGroup) {
        const err = new Error(
          `PATCH_DEFINITION_CONFLICT: Exclusive group "${a.exclusiveGroup}" claimed by both "${a.id}" and "${b.id}"`,
        );
        err.code = 'PATCH_DEFINITION_CONFLICT';
        throw err;
      }

      const anchorsA = new Set(a.anchors || []);
      for (const anchor of b.anchors || []) {
        if (anchorsA.has(anchor)) {
          const err = new Error(
            `PATCH_DEFINITION_CONFLICT: Anchor "${anchor}" on "${a.target}" overlaps between "${a.id}" and "${b.id}"`,
          );
          err.code = 'PATCH_DEFINITION_CONFLICT';
          throw err;
        }
      }

      for (const ra of a.byteRanges || []) {
        for (const rb of b.byteRanges || []) {
          if (rangesOverlap(ra, rb)) {
            const err = new Error(
              `PATCH_DEFINITION_CONFLICT: Byte range overlap on "${a.target}" between "${a.id}" and "${b.id}"`,
            );
            err.code = 'PATCH_DEFINITION_CONFLICT';
            throw err;
          }
        }
      }
    }
  }

  return {
    get: (id) => byId.get(id) || null,
    listActive: () => [...active],
    listSuperseded: () => Array.from(supersededIds),
    forTarget: (target) => active.filter((d) => d.target === target),
  };
}
