// >>> rust-anything: utils-rs is on. `rust-anything disable ../../../../../native/utils-rs` removes this block.
// @ts-ignore
const __rustAnything_utils_rs = ((p) => p && p.env.RUST_ANYTHING_MODE !== 'old' && p.env.RUST_ANYTHING_UNIT_UTILS !== 'original' && (() => { try { const m = p.getBuiltinModule('node:module'); const at = p.getBuiltinModule('node:path').join(import.meta.dirname, "../../../../../native/utils-rs/index.cjs"); return m.createRequire(at)(at) } catch (e) { if (p.env.RUST_ANYTHING_MODE === 'new') throw e } })())(globalThis.process)
// @ts-ignore
if (__rustAnything_utils_rs) { parseToolArgs = __rustAnything_utils_rs.parseToolArgs }
// <<< rust-anything: utils-rs
export function parseToolArgs(raw: string | object | null | undefined): Record<string, unknown> {
  if (raw === null || raw === undefined) return {};
  if (typeof raw === 'object') return raw as Record<string, unknown>;
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}
