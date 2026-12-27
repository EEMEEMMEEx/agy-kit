# ADR-006 Spike: `oxc_parser` vs `typescript` for `runtime-patch.mjs`

Date: 2026-12-25 (updated for `v1.39.0` Phase A)

## Context
`packages/patcher/scripts/runtime-patch.mjs` uses `typescript` 6.0.3 (`ts.createSourceFile`, AST traversal, `node:vm.Script`) to validate strict vendor anchors before modifying any bytes inside Antigravity's `app.asar` (safeguard **S3**).

## Findings
- Local Cargo registry check (`%USERPROFILE%\.cargo\registry\cache`): the **`oxc_parser` 14-crate family IS cached locally** at both `0.146.0` and `0.158.0` (alongside `oxc_index 5.0.0` and all transitive dependencies), enabling fully offline `--features ast-oxc` builds (`cargo test --offline --features ast-oxc`). `swc_ecma_parser` is not cached locally.
- Earlier claims that `oxc_parser` was unavailable offline were stale and corrected in `v1.39.0`.
- `runtime-patch.mjs` runs once per update/reapply (not a hot loop), where correctness and zero false positives matter far more than shaving a few milliseconds of parse time.
- `@electron/asar` read/write/fingerprint (`rust/asar-rs`) is clean, tiny (~250 LOC), zero-extra-network (`serde_json` + `sha2`), and preserves `unpacked` entries cleanly.

## Decision
- **Keep `runtime-patch.mjs` as the sole write path** (safeguard **S3**).
- Keep the default `agy-patcher` build lightweight (`2,690,048` bytes release binary, zero `oxc_*` compile cost) with the hardened read-only tokenizer/structural verifier (`engine = "rust-anchor-preflight"`).
- Ship an **optional Cargo feature `ast-oxc`** (`oxc_parser 0.158.0`, off by default) providing a full ECMAScript AST read-only verifier (`engine = "oxc-parser-ast"`) verified offline against the exact same 45 golden fixtures and installed `2.43.1` `app.asar`.

## Offline Parity Fixtures
- Export golden snapshots with `node packages/patcher/scripts/export-ast-parity-fixtures.mjs` (writes 45 fixtures under `rust/research/ast-fixtures/*.json` + `manifest.json`).
- Fixed exporter bug where `plan.patches` was read instead of iterating `plan.entries()` on the `Map<string, Buffer>` returned by `planRuntimePatch()`. Every `ok: true` fixture now records real `patched` SHA-256 digests, byte lengths, canonical layout `mode` (`inline-endpoints`, `shared-ls-defaults-legacy`, `shared-ls-defaults-csrf`, `shared-ls-defaults-http-port`), and expected `anchors`.
- Replay Rust vs Node patcher CLI parity with `npm run test:parity` (`node scripts/test-patcher-parity.mjs --require-binary`). Both default and `ast-oxc` binaries assert manifest SHA-256, `ok`, `code`, `mode`, `anchors`, live `planRuntimePatch()` patched digests, and read-only refusal of the host's already-patched `2.43.1` `app.asar` when present.

## Parity Matrix (`v1.39.0`)

| Group | Fixture Count | Expected `ok` / `code` | Default (`rust-anchor-preflight`) | `--features ast-oxc` (`oxc-parser-ast`) |
| --- | ---: | --- | --- | --- |
| `inline-endpoints` (2.17, inference, legacy `headless`, comment mentions) | 4 | `true` / `null` | 4/4 PASS (exact `mode` + `anchors`) | 4/4 PASS (exact `mode` + `anchors`) |
| `shared-ls-defaults-legacy` (2.32/2.33) | 1 | `true` / `null` | 1/1 PASS (exact `mode` + `anchors`) | 1/1 PASS (exact `mode` + `anchors`) |
| `shared-ls-defaults-csrf` (2.35) | 1 | `true` / `null` | 1/1 PASS (exact `mode` + `anchors`) | 1/1 PASS (exact `mode` + `anchors`) |
| `shared-ls-defaults-http-port` (2.40.1–2.43.1) | 1 | `true` / `null` | 1/1 PASS (exact `mode` + `anchors`) | 1/1 PASS (exact `mode` + `anchors`) |
| Already-patched, `require('./proxy'|'./modelPatch/...')`, `onBeforeRequest` | 6 | `false` / `UNSUPPORTED_RUNTIME` | 6/6 PASS | 6/6 PASS |
| Invalid JS syntax & `dist/main.js` `app.whenReady()` rules | 4 | `false` / `UNSUPPORTED_RUNTIME` | 4/4 PASS | 4/4 PASS |
| Inline `dist/languageServer.js` anchor & Promise-placement rules | 9 | `false` / `UNSUPPORTED_RUNTIME` | 9/9 PASS | 9/9 PASS |
| `2.40.1` `httpServerPort` spread, `2.35` `baseLsArgs` / `void 0` ordering, `2.32` CSRF rules | 16 | `false` / `UNSUPPORTED_RUNTIME` | 16/16 PASS | 16/16 PASS |
| Sandboxed `customPreload.js` / `contextUsagePreload.js` rules | 3 | `false` / `UNSUPPORTED_RUNTIME` | 3/3 PASS | 3/3 PASS |
| **Total golden fixtures** | **45** | — | **45/45 PASS** | **45/45 PASS** |
| Installed host Antigravity `2.43.1` `app.asar` (read-only, already patched) | 1 | `false` / `UNSUPPORTED_RUNTIME` (`exit 1`) | PASS (refused `dist/main.js: already patched`) | PASS (refused `dist/main.js: already patched`) |

## Benchmarks (Windows host, 45 fixtures)

| Engine / Mode | Execution | Total Time | Notes |
| --- | --- | ---: | --- |
| `rust-anchor-preflight` (default, debug unit tests) | In-process (`cargo test --offline`) | 40 ms | Includes 6 non-AST unit tests |
| `oxc-parser-ast` (`ast-oxc`, debug unit tests) | In-process (`cargo test --offline --features ast-oxc`) | 120 ms | Includes 6 non-AST unit tests |
| `node planRuntimePatch` (`typescript` 6.0.3) | In-process | 166.3 ms | Full parse + patch planning |
| `rust-anchor-preflight` (default release CLI) | 45 separate subprocess spawns | 1,085 ms | Release binary: `2,690,048` bytes (~2.57 MiB) |
| `oxc-parser-ast` (`ast-oxc` debug CLI) | 45 separate subprocess spawns | 1,254 ms | Unoptimized debug build with full `oxc_parser` AST |

## Limitations
- `ast-check` checks `dist/main.js`, `dist/languageServer.js`, `dist/preload.js`, `dist/lsDefaults.js` (and optional `customPreload.js`/`contextUsagePreload.js` when supplied in a fixture JSON). When scanning a directory or `app.asar`, built addon preloads are not passed into `check_path()` because `ast-check` takes a single path argument.
- Default `rust-anchor-preflight` uses a custom JS lexer + structural matcher rather than a full ECMAScript parser; obscure invalid JS syntax outside balanced delimiters and `const/let/var =` may only be caught by `--features ast-oxc` or `runtime-patch.mjs`.
- `oxc_parser` AST rewriting (write path) stays deferred; `runtime-patch.mjs` remains authoritative per safeguard **S3**.
