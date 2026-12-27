# Migration Rules

- Preserve exact behavior, HTTP status codes, headers (`cache-control: no-store`, `x-content-type-options: nosniff`), SSE framing (`data: {...}\n\n`), SQLite WAL schema, and exit codes.
- Keep `packages/patcher` S1–S5 safeguards unchanged: never stop/launch Antigravity automatically, fail closed on process inspection failure, keep verified original backups, roll back on self-test failure, and stay local-only.
- Never weaken `rust-anything` gates (`--accept-known-diffs`, `--accept-known-failures`, etc.) without explicit user approval.
- Keep `AGY_USE_NODE_GATEWAY=1` and `RUST_ANYTHING_UNIT_<NAME>=original` kill switches working until `app lift`.
- Never run `test:plugin` in parallel with `test:cli` or `test:patcher` (shared `agy-kit-patch.lock`).
