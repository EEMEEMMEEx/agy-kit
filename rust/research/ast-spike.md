# ADR-006 Spike: `oxc_parser` vs `typescript` for `runtime-patch.mjs`

Date: 2026-12-21

## Context
`packages/patcher/scripts/runtime-patch.mjs` uses `typescript` 6.0.3 (`ts.createSourceFile`, AST traversal, `node:vm.Script`) to validate strict vendor anchors before modifying any bytes inside Antigravity's `app.asar` (safeguard **S3**).

## Findings
- Local Cargo registry check (`~/.cargo/registry/cache`): neither `oxc_parser` nor `swc_ecma_parser` is cached locally; `sha2` (`0.10.9`/`0.11.3`) is cached.
- `runtime-patch.mjs` runs once per update/reapply (not a hot loop), where correctness and zero false positives matter far more than saving ~20ms of parse time.
- `@electron/asar` read/write/fingerprint (`rust/asar-rs`) **is** clean, tiny (~250 LOC), zero-extra-network (`serde_json` + `sha2`), and preserves `unpacked` entries cleanly.

## Decision
- **Keep `runtime-patch.mjs` on Node subprocess fallback** behind `agy-patcher` for now — zero S3 regression risk and zero heavy parser dependency bloat.
- Revisit `oxc_parser` only when a full offline fixture parity harness passes 100% of `packages/patcher/src/__tests__/runtime-patch.test.ts` cases byte-for-byte.

## Offline Parity Fixtures
- Export golden snapshots with `node packages/patcher/scripts/export-ast-parity-fixtures.mjs` (writes `rust/research/ast-fixtures/*.json` + `manifest.json`).
- Replay Rust vs Node patcher CLI parity with `npm run test:parity` (`node scripts/test-patcher-parity.mjs --require-binary`).
