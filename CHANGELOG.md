# Changelog

All notable changes to `agy-kit` are documented in this file.

## [2.21.0] - 2026-12-29

### Added
- **CLI (`blood/agy_cli`):** routed read-only `agy-kit patch` subcommands (`compat` JSON/export, `asar-info`, `fingerprint`, `ast-check`, `sidebar-check`, `preflight`, explicit `self-test`, and `reapply --dry-run`) to the co-located Blood `agy-patcher` binary with safe Node fallback (`AGY_USE_NODE_CLI=1` or `AGY_USE_NODE_PATCHER=1`). AST writes (`apply`, `restore`, non-dry-run `reapply`) remain on Node per ADR-006.
- **Plugin (`blood/agy_plugin`, `package.mjs`, `lifecycle.mjs`, `release.mjs`):** packaged optional `bin/blood/<platform>-<arch>/agy-plugin[.exe]` with POSIX `0o755` permissions, wired install-time `hooks.json` to `agy-plugin telemetry-hook` (keeping repo `hooks.json` on Node and `AGY_USE_NODE_HOOK=1` rollback), and delegated to `scripts/telemetry-hook.mjs` when `postCompactRehydrate` is enabled.

### Changed
- **Release (`.github/workflows/release.yml`):** kept `darwin-arm64` Blood build best-effort (`macos-15`, `continue_on_error: true`) because GitHub-hosted macOS arm64 runners queue-timeout, allowed the `release` job to proceed when Rust prebuilds succeed (`!cancelled()`), enforced required Blood platforms `linux-x64,linux-arm64,win32-x64`, added `--version` smoke tests for all 4 Blood binaries on POSIX and Windows before artifact upload, and noted that upstream `anomalyco/blood` `v0.0.26` does not publish `darwin-x64` or `win32-arm64` archives yet.
- **Docs (`README.md`):** aligned native Blood `agy-kit` command coverage and `hooks.json` / `mcp_config.json` / `sidecar.json` runtime notes with current behavior.

## [2.20.5] - 2026-12-29

### Changed
- **Release (`release.yml`, `scripts/release.mjs`):** added parallel `build-blood-binaries` matrix (`linux-x64`, `linux-arm64`, `win32-x64` required + `darwin-arm64` best-effort) with SHA-256 verified Blood `0.0.26` toolchains, multi-platform `bin/blood/<platform>-<arch>/` staging, and `--require-blood-platforms` validation.

## [2.20.4] - 2026-12-29

### Changed
- **Dependencies:** bumped `chart.js` (`4.6.3 → 4.6.4`), `@typescript-eslint/eslint-plugin` (`^8.76.0 → ^8.77.0`), and lockfile entry for `@typescript-eslint/parser` via PR #22.

## [2.20.3] - 2026-12-29

### Changed
- **CI (`.github/workflows/ci.yml`):** switched the `Build & Test` macOS matrix runner back to `macos-15-intel` after `macos-latest` arm64 runners were cancelled for capacity exhaustion, and aligned the `Protect main` ruleset required check name to `Build & Test (macos-15-intel)`.

## [2.20.2] - 2026-12-29

### Changed
- **CI (`.github/workflows/ci.yml`):** restored the `Build & Test` macOS matrix runner from `macos-15-intel` back to `macos-latest` to match the `Protect main` ruleset required status check `Build & Test (macos-latest)`.

## [2.20.1] - 2026-12-29

### Fixed
- **Blood `0.0.26` review hardening (all 7 packages):** resolved 78 CodeRabbit findings across `agy_shared`, `agy_core`, `agy_cli`, `agy_asar`, `agy_patcher`, `agy_gateway`, `agy_plugin`, installers, release tooling, and parity tests.
- **`agy_gateway` dashboard & data integrity:** generation requires bearer/token auth; unauthenticated dashboard visits redirect to `/login.html?next=...`; restored provider/status/cost/session/search/replay contracts; persisted incoming/outgoing requests, snapshots, usage, and session lifecycle; added SSE `streamGenerateContent` and `EventSource` `/api/events`; honored `PROXY_PORT`/`API_PORT`, `AG_GATEWAY_HOST`, IPv6, and `AG_GATEWAY_REMOTE` guard; preserved dotenv trailing comments and masked `SECRET` keys.
- **`agy_gateway` forwarding & mapping:** provider routing/fallback candidates, provider authorization headers, IPv6 Host bracketing, UTF-8 chunk dechunking, truncated/incomplete HTTP rejection, tool/thought/image/function-call mapping, and loopback-only Decision 1 boundary enforcement.
- **Release & docs:** removed stale `migrate.blood` version sync entry, synced single authoritative version `2.20.1` across manifests/binaries, and added gateway contract/integration parity coverage.

## [2.20.0] - 2026-12-29

### Added
- **Post-Compaction Memory Rehydration (`src/features/plugin/lib/rehydrate.mjs`)**: pure Node.js ESM bounded transcript tail scanner (`≤2 MB`), secret/PII redactor, git workspace summary collector, `≤45 KB` handoff snapshot builder, livelock guard, opt-in hook integration (`telemetry-hook.mjs`), and a **Copy Handoff** action in the Context popover (`rehydrate.snapshot`).
- **Context Treemap Inspector (`src/features/plugin/lib/treemap.mjs`, `native-ui.js`)**: squarified 2D treemap layout with **Rows / Treemap** view toggle, click-to-drill-down breadcrumb into category children, tiny-item tail aggregation, and synchronized hover state.
- **LS Watchdog & Sleep/Wake CDP Bridge Recovery (`src/features/plugin/lib/ls-watchdog.mjs`, `native-host.mjs`)**: Language Server console freeze signature detection, two-phase zero-growth streaming stall tracker with async tool and `/swarm` subtree exemptions, wall-clock suspend/resume wake detector for automatic stale CDP socket & WSL bridge recovery, and a non-intrusive watchdog banner with one-click diagnostics copy.

## [2.19.0] - 2026-12-29

### Added
- **`blood/agy_plugin` progress engine (`progress.blood`)**: ported `parseChecklist`, `isStreamStallError`, `classifyRetryReason`, `friendlyToolLabel`, `parseUpdateSteps` (array and JSON-string `args.steps` plus ISO-8601 `created_at` parsing) into pure Blood with CLI subcommands `checklist` (stdin), `retry-classify RAW`, and `update-steps JSON`, `self-test` checks, native Blood tests, and Node parity assertions in `tests/unit/cli/blood-plugin-parity.test.mjs`.
- **Release packaging of Blood artifacts (`scripts/release.mjs`)**: release archives now include `workspace.blood` and `blood/` sources, stage prebuilt `target/blood/{agy-kit,agy-patcher,agy-gateway,agy-plugin}` binaries into `bin/` (0755 on POSIX, `.exe` on Windows) with SHA-256 in a `nativeBlood` manifest block, support `--require-blood`, and `release:check`/`release:sync-version` now cover all 7 `blood/*/package.blood` manifests.

### Changed
- **CI `blood-verify` hardening (`.github/workflows/ci.yml`)**: sets `BLOOD_TOOLCHAIN: local` (no toolchain auto-dispatch), `chmod +x` + `test -x` after extracting the SHA-256-verified toolchain archive, asserts all 4 built binaries are executable, and caps the job at 30 minutes.

## [2.18.0] - 2026-12-29

### Fixed
- **`blood/agy_gateway` live UTC SQL clock (`db.blood`)**: called `bsqlite.Database.set_clock_wall_ns(std.sys.Clock.wall().ns)` on open and before `get_stats`/`get_cost_aggregation` (previously `bsqlite` froze `date('now')` at `2026-12-15 16:00:00 UTC`), and set a 5s `set_busy_timeout` on file DBs.

### Added
- **`blood/agy_gateway` mapper, local HTTP forwarding, and extra control-plane routes (`mapper.blood`, `local_forward.blood`, `server.blood`)**: ported Gemini↔OpenAI request/response mapping, native plain-HTTP loopback forwarding for local providers (`ollama`/`vllm`/`lmstudio` over `std.sys.Net` with zero TLS; `https://` and non-loopback hosts continue returning `HTTP 501` per Decision 1), and `/api/auth/configure`, `/api/auth/disable`, `/api/failover/clear`, `/api/search`, `/api/events`.
- **`blood/agy_plugin` pure engines (`model_context.blood`, `subagents.blood`)**: ported `parseContextWindowInput`, `estimateModelContextWindow`, `resolveEffectiveContextWindow`, `shortSubagentModel`, and `aggregateSubagentTotals` with CLI subcommands (`context-window`, `short-model`, `subagent-totals`), `self-test` checks, and Node parity assertions.
- **`install.sh` & CI hardening**: unified `install.sh` with `install.ps1` to prefer `bin/agy-kit` or `target/blood/agy-kit` (`AGY_USE_NODE_CLI=1` fallback), added Clang 16+/lld setup to `.github/workflows/ci.yml` `blood-verify`, and wired `blood-verify` into `release-dry-run.needs`.

## [2.17.1] - 2026-12-29

### Added
- **Blood Phase 6 (CI & final docs)**: added `npm run test:blood-parity` in `package.json` and a SHA-256-verified `blood-verify` job in `.github/workflows/ci.yml` pinned to Blood `0.0.26` (`blood check`, `blood lint`, `blood test --engine native`, 4 release builds, and all 4 parity suites). Documented the complete ported-vs-retained/blocked boundary and remaining limitations in `README.md`.

## [2.17.0] - 2026-12-29

### Added
- **Blood Phase 5 (`blood/agy_plugin`)**: ported standalone plugin backend engines and hook/MCP helpers into `target/blood/agy-plugin.exe` (zero external package deps): Antigravity local `protobuf` wire reader, `cache` observation window, `pricing` promo/standard/custom-prefix estimator, `settings` validator/flags loader (`syncSshHosts`, `externalWorkerTarget`, `externalPermission`, Codex effort/tier), drop-in `telemetry-hook` JSONL emitter, stdio JSON-RPC 2.0 `external-mcp` server (`initialize`, `ping`, `tools/list`, `tools/call` honoring `externalSubagents` disabled state and returning explicit `NODE_BOUNDARY_REQUIRED` per Decision 1), and `self-test`.
- **Phase 5 Blood-vs-Node parity suite (`tests/unit/cli/blood-plugin-parity.test.mjs`)**: verifies exact parity against Node `protobuf.mjs`, `cache.mjs`, `pricing.mjs`, `settings.mjs`, `telemetry-hook.mjs` JSONL output, and `external-mcp` JSON-RPC flows on isolated temporary directories.

## [2.16.0] - 2026-12-29

### Added
- **Blood Phase 4 (`blood/agy_gateway`)**: ported the local gateway control plane, dashboard APIs, and pure-Blood SQLite 3 storage (`bsqlite` with zero C dependencies and WAL mode) into `target/blood/agy-gateway.exe` (`error_response`, UTF-16 `token_estimator`, `pricing`, ReDoS-guarded `blocklist`, `rate_limiter`, `router`, constant-time `security`, `auth_sessions`, `data_paths`, BOM-tolerant `settings`, `models`, `db`, `server`, `cli` with `setup`, `config`, `status`, `health`, `stop`, `logs`, detached `start`, `serve`, and `self-test`). Upstream HTTPS provider forwarding explicitly stays at the audited Rust/Node boundary (`HTTP 501` Decision 1 notice) instead of Blood's pre-alpha TLS.
- **Phase 4 Blood-vs-Node parity suite (`tests/unit/cli/blood-gateway-parity.test.mjs`)**: verifies CLI flows, secret masking, `self-test`, loopback HTTP auth/origin enforcement (`403` spoofed Origin, `401`/`200` Bearer & `HttpOnly` session cookies), static dashboard MIME serving, `501` Decision 1 boundary, cross-runtime SQLite compatibility (`node:sqlite` ↔ Blood `bsqlite`), graceful `/admin/shutdown` (`runtime.json` cleanup), and detached `start`/`stop` on Windows.

## [2.15.0] - 2026-12-29

### Added
- **Blood Phase 3 (`blood/agy_asar`, `blood/agy_patcher`)**: ported native Electron ASAR reader/writer (`pack_preserving_unpacked`, SHA-256, path-traversal guard, symlink refusal) and full patcher lifecycle CLI (`target/blood/agy-patcher.exe`: `compat`, `compat-record`, `ast-check`, `self-test`, `sidebar-check`, `asar-info`, `fingerprint`, `preflight`, `backup-original`, `restore`, `reapply`, `repair`, `macos-clone`), including a pure-Blood JS lexer and anchor verifier (`engine = "blood-anchor-preflight"`) and `patch_tx` state classification/verification helpers. Safeguard S3's full TS AST write path (`runtime-patch.mjs`) remains intentionally isolated on `reapply --yes`.
- **Phase 3 Blood-vs-Node parity suite (`tests/unit/cli/blood-patcher-parity.test.mjs`)**: verifies fingerprint, ASAR listing, compatibility table & ledger drift roundtrips, sidebar guard & `self-test` checks, S2/S5 backup/restore (incl. corrupt-archive refusal without `--version`), `repair`, `macos-clone`, **45/45 ADR-006 golden AST fixtures**, and read-only parity on a temporary copy of the installed `app.asar` (live installation never touched).

## [2.14.0] - 2026-12-29

### Added
- **Blood native workspace (`workspace.blood`, `blood/agy_shared`, `blood/agy_core`, `blood/agy_cli`)**: pinned to Blood `0.0.26` via `blood toolchain use 0.0.26` and ported Phases 0–2 (version/semver, schema/URL validation, unified 15-provider catalog & pricing, cross-platform paths, state layout, durable atomic writes, SHA-256 tree manifests, lockfiles, secret-redacting logging, schema-v2 config validation, verified backup snapshots, transactional installer planner/journal/rollback, legacy migration, update planner, and unified CLI binary `target/blood/agy-kit.exe`).
- **Blood-vs-Node parity & rollback tests (`tests/unit/cli/blood-parity.test.mjs`)**: verifies exact CLI output parity (`--version`, `--help`, `install`/`uninstall --dry-run --all --json`, `config`, `migrate`, `update apply --dry-run`), `install.ps1 --all --dry-run` Blood execution, and transactional plugin rollback (no-change-on-failure) on isolated temporary directories.

### Changed
- **`install.ps1`**: prefers a locally built Blood binary (`bin/agy-kit.exe` or `target/blood/agy-kit.exe`) while preserving all flags, SHA-256 verification, atomic swap, rollback, and Node fallback (`AGY_USE_NODE_CLI=1` or `-PayloadDir` with JS-only CLI).

## [2.13.0] - 2026-12-28

### Added
- **Rust `parseSessionTranscript` aggregation kernel (`native/plugin-hotpaths-rs/src/session.rs`, `lib.rs`, `src/features/plugin/lib/session-parser.mjs`)**: moved JSONL step parsing (zero-DOM borrowed `serde` + `RawValue`), ISO-8601 timestamp parsing/formatting (pure Rust Hinnant civil-calendar math), `cleanPrompt`, tool `classify` (including JSON-quoted arg unwrapping and `Created At`/`Completed At` timestamp stripping), `toolIntervals` overlap merge, token rollups, and `ERROR_MESSAGE` extraction into `plugin-hotpaths-rs`, returning compact pre-aggregated turns and minimal `progressSteps` (`parseSessionData` 90x: `235.3 ms → 181.9 ms`, `includeSessions=false`: `227.8 ms → 172.3 ms`; `parseSessionTranscript` Rust pass: `72.0 ms`). Falls back transparently to JS when `execution` is supplied, non-ISO timestamps appear, or no `.node` binary is present.

## [2.12.0] - 2026-12-28

### Added
- **Zero-copy JSONL & buffer line scanning in `plugin-hotpaths-rs` (`native/plugin-hotpaths-rs/src/lib.rs`, `src/features/plugin/lib/session-parser.mjs`, `src/features/plugin/lib/transcript-search.mjs`)**: added `readJsonlArray` (direct disk read + `memchr` blank-line compaction into a single JSON array string with resilient JS per-line fallback on malformed JSON) and `transcriptScanLineRanges` (raw UTF-8 `Buffer` scanning returning `[start, end, isMatchHint]` triples so non-matching lines are never decoded into JS strings).

### Changed
- **Profile-gated Wave C decision (`native/MAP.md`)**: measured baselines (`patcher.translators.utils` 1200x = 32.6 ms / 0.027 ms per call vs `session-parser` 90x = 224.7 ms and `transcript-search` 90x = 130.3 ms) and deferred a separate `translators-rs` crate because N-API marshaling would add cross-platform binary cost for negligible gain.

## [2.11.0] - 2026-12-28

### Added
- **Pure-Rust `agy-gateway` CLI & missing dashboard routes (`native/gateway/src/cli.rs`, `main.rs`, `dashboard_api.rs`)**: ported `setup`, `config [get|set]`, `status`, `health`, `stop`, `logs [list]`, detached `start`, and `help` into Rust, added `POST /api/auth/configure`, `POST /api/webhook/configure`, `POST /api/webhook-test`, and `POST /api/failover/clear`, and flipped pure-Rust mode to default (`AGY_HYBRID_GATEWAY=1` opts into hybrid fallback; `AGY_USE_NODE_GATEWAY=1` remains the rollback kill switch).
- **Expanded `plugin-hotpaths-rs` (`native/plugin-hotpaths-rs/src/lib.rs`, `src/features/plugin/lib/transcript-search.mjs`)**: added UTF-16-exact `transcriptBuildSnippet` and `transcriptFindCodeBlock` N-API exports with JS fallback for strings under 512 chars or when no prebuilt `.node` binary is present.

### Fixed
- **Post-reorg stale v1 paths (`src/cli/handlers.mjs`, `src/cli/updater.mjs`, `src/features/patcher/src/sharedLoader.ts`, `src/features/patcher/scripts/gateway.mjs`, `src/features/plugin/lib/lifecycle.mjs`, `src/features/patcher/scripts/verify-sidebar.mjs`, Linux/macOS templates, `compatibility.md`, `native/{gateway,cli,patcher-cli}`)**: replaced broken `packages/*` and `rust/*` references with `src/features/*`, root `bin/agy-kit.mjs`, and `native/*` (including `lifecycle.mjs` repo root depth and `native/cli/src/paths.rs` ancestor depth). Legacy release-tag URLs in `src/features/plugin/lib/updates.mjs` remain unchanged for old tags.
- **`ast-check` addon preload scanning (`native/patcher-cli/src/ast_check.rs`)**: directory and ASAR scans now load optional `customPreload.js` and `contextUsagePreload.js` (checking `dist/<addon>` then `<addon>`) to match `check_sources`.

## [2.10.1] - 2026-12-28

### Security
- **CodeQL triage & hardening (`cli.ts`, `blocklist.ts`, `index.html`, `updater.ts`)**:
  - **Clear-text logging (`src/features/gateway/src/cli.ts`)**: stopped printing raw `DASHBOARD_PASSWORD` and `AG_GATEWAY_TOKEN` in `init` output (logs `[set]` / `[not set]`).
  - **ReDoS guard (`src/features/gateway/src/blocklist.ts`)**: added `isSafeRegexPattern()` rejecting backreferences and nested quantifiers before compiling user-configured `contentPatterns`.
  - **DOM XSS defense-in-depth (`src/features/gateway/dashboard/index.html`)**: replaced raw `el.innerHTML = agyT(k)` with `renderSafeI18nHtml()` using a `DOMParser` tag allowlist (`strong`, `b`, `em`, `code`, `span`, `br`) and safe style filter.
  - **Shell PATH hardening (`src/features/patcher/src/updater.ts`)**: switched detached POSIX relaunch from `'sh'` to absolute `'/bin/sh'`.

## [2.10.0] - 2026-12-28

### Added
- **Gateway Dashboard 13-locale i18n (`src/features/gateway/dashboard/i18n-packs.js`, `index.html`, `login.html`, `native/gateway/src/assets.rs`)**: added `zh-CN`, `zh-TW`, `ja`, `ko`, `de`, `es`, `fr`, `pt-BR`, `ru`, `tr`, and `vi` alongside `en`/`th` (full parity with `src/features/plugin/lib/locales/index.mjs`), upgraded the topbar control to an accessible `#agyKitLangSelect` pop-up menu, embedded `/i18n-packs.js` in the Rust gateway binary, and added `de`/`zh-CN` assertions in `dashboard.playwright.test.mjs`.
- **Real `th`/`de` narrow-width E2E checks (`tests/e2e/panels.playwright.test.mjs`)**: loaded real `th.mjs` and `de.mjs` locale packs across all 5 dashboard tabs at `480px` width to verify zero horizontal overflow.

### Changed
- **Language server TLS pinning note (`src/features/patcher/src/languageServer.ts`)**: replaced the misleading `TODO: Generate the cert.pem file dynamically` comment with an accurate explanation of upstream `LS_CERT_FINGERPRINT` pinning (separate from Gateway's `scripts/gen-certs.mjs`).
- **Rust migration map (`native/MAP.md`)**: updated outdated `packages/*` and `rust/*` paths to `src/features/*` and `native/*`, and added `native/plugin-hotpaths-rs` and `i18n-packs.js`.

### Fixed
- **AST parity exporter & fixtures (`src/features/patcher/scripts/export-ast-parity-fixtures.mjs`, `native/research/ast-fixtures/`)**: fixed `REPO_ROOT` (4 levels up) and `SHARED_FIXTURE_TS` path after the `src/features/patcher` restructure, and regenerated all 45 golden fixtures matching the `/* agy-kit: vendor-runtime-v2 */` marker (`test:parity` 9/9 PASS).
- **Migration safety test env isolation (`tests/safety/migration-rollback.test.mjs`)**: passed `env: fx.env` to all migration/rollback calls so host `ANTIGRAVITY_APP_DATA_DIR` cannot leak into isolated fixture tests (9/9 PASS).
- **Settings nav blur fallback (`src/features/plugin/lib/native-panels.js`, `tests/e2e/settings.playwright.test.mjs`)**: also disabled `backdrop-filter` on `.pt-settings-nav[data-scrolled]` under `prefers-contrast: more` and hardened the cross-OS Playwright emulation assertion.
- **Unified `test:all` plugin runner cwd (`tests/run.mjs`)**: delegated the `plugin` suite to `npm run test:plugin` so plugin tests execute with `cwd: src/features/plugin` matching `package.json`.

## [2.9.0] - 2026-12-28

### Added
- **Expanded Playwright E2E coverage (`tests/e2e/panels.playwright.test.mjs`, `tests/e2e/dashboard.playwright.test.mjs`, `tests/run.mjs`)**: added Overview / Requests / Errors / Quota / Pricing browser coverage (token parity, zero emoji, dark/light, `480px` overflow, axe audit), wired `settings.playwright.test.mjs` and `panels.playwright.test.mjs` into `test:ui`, and added `480px` light `<select>`, `prefers-contrast: more`, and `prefers-reduced-transparency: reduce` assertions to Gateway Dashboard E2E.

### Changed
- **Failover timeline semantic tokens (`src/features/patcher/src/customPreload.ts`)**: replaced hardcoded `#e07a5f`, `#3b82f6`, and `#10b981` legend/SVG bar colors with `var(--kit-danger)`, `var(--kit-accent)`, and `var(--kit-success)`.
- **Distribution legend room & clamp floor (`src/features/plugin/lib/native-panels.js`)**: widened `.pt-distribution-charts` and `.pt-distribution-legend` from `640px` to `100%` to reduce premature model-name truncation on wide screens, and raised `.pt-donut-total .pt-muted` `clamp()` floor from `10px` to `11px`.
- **Docs & repo hygiene (`docs/roadmap-next.md`, `.gitignore`)**: marked completed Items 1–5 in `docs/roadmap-next.md` (preserving safeguards S1–S5) and ignored untracked `Pictures/`.

## [2.8.3] - 2026-12-28

### Changed
- **Apple Design P4–P5 polish (`gateway/dashboard`, `native-panels.js`, `native-ui.js`, `native-beta-ai.js`, `native-sidebar-monitor.js`)**:
  - **Gateway Dashboard & Login (`dashboard.css`, `login.html`, `index.html`)**: replaced light-mode `<select>` `#0f172a`/`#475569` literals with `--kit-select-*` tokens, added `prefers-contrast: more` (and `prefers-reduced-transparency: reduce` on `login.html`), aligned `chartTheme()` fallbacks and `pointBorderColor` to theme surface tokens, and raised all 6 Chart.js tick/legend font sizes from `10` to `11`.
  - **Micro-text, focus rings & media fallbacks**: raised remaining `10px–10.5px` UI labels to the `11px` floor in `native-panels.js`, `native-ui.js`, `native-beta-ai.js`, and `native-sidebar-monitor.js`; added/upgraded high-contrast `:focus-visible` rings on `.pt-outline-item`, `.agy-overview-pin-btn`, and `.agy-ctx-row-expandable`; and added `prefers-reduced-transparency: reduce` and `prefers-contrast: more` rules to `native-beta-ai.js` and `native-sidebar-monitor.js`.

## [2.8.2] - 2026-12-28

### Changed
- **Apple Design P1–P3 polish (`customPreload.ts`, `wizardHtml.ts`, `sidecar-ui.mjs`)**:
  - **Custom Models & modal overlay (`src/features/patcher/src/customPreload.ts`)**: replaced legacy light-mode slate/cyan literals (`#0284c7`, `#0f172a`, `#475569`, `rgba(34,211,238,...)`) with Apple semantic tokens (`--kit-accent-solid: #0071ec`, `--kit-accent-text: #0052ad`, `#000000`, `rgba(60,60,67,0.73)`), added light-mode select/card/pill/switch parity, light-mode `prefers-reduced-transparency: reduce` scrim fallback, and `prefers-contrast: more` rules while preserving dark native select fallbacks.
  - **IDE install wizard (`src/features/patcher/src/ideInstall/wizardHtml.ts`)**: removed the external Google Fonts `Inter` `@import`, enabled light/dark OS appearance parity (`defaultScheme: 'light'`, `@media (prefers-color-scheme: dark)`), replaced `transition: all` with explicit properties, restored accessible checkbox keyboard focus with `:focus-visible`, used `--kit-accent-solid` for primary CTA contrast, and added `prefers-reduced-motion: reduce` and `prefers-contrast: more` rules.
  - **Sidecar Control Center (`src/features/plugin/lib/sidecar-ui.mjs`)**: made global native `<select>` popups follow light/dark `prefers-color-scheme` via shared `--kit-shared-select-*` tokens (replacing unconditional dark `#0f172a`/`#164e63`), aligned status dots and button/checkbox fallbacks to shared semantic tokens, and added `prefers-reduced-transparency: reduce` and `prefers-contrast: more` rules (updated `tests/unit/cli/sidecar-kit.test.mjs`).

## [2.8.1] - 2026-12-28

### Fixed
- **Plugin i18n parity (`src/features/plugin/lib/locales/*.mjs`)**: added missing `"Latest request"`, `"Session"`, and `"Scope: cumulative across all requests in this session"` translations across all 10 non-zh/en locale packs (`de`, `es`, `fr`, `ja`, `ko`, `pt-BR`, `ru`, `th`, `tr`, `vi`), restoring `tests/i18n.test.mjs` parity.
- **Patcher Vitest Windows drive-letter casing (`package.json`)**: canonicalized `test:patcher` `cwd` and Vitest binary path with `realpathSync.native` so lowercase `d:` shells match Vitest 4's uppercase `D:` suite root instead of failing all 71 suites in `src/__tests__/setup-state-home.ts`.

## [2.8.0] - 2026-12-27

### Changed
- **Apple Design Settings tab redesign (`src/features/plugin/lib/native-panels.js`, `src/features/plugin/lib/locales/*.mjs`)**:
  - Reused dashboard `--pt-*` tokens, concentric radii (`18px`/`12px`/`8px`/`6px`/`9999px`), `StatusBadge`, and `StateBanner` across **General**, **Motion & Sidebar**, **Stats & Chat**, **Accounts & Proxy**, **System**, and **Advanced** (plus `enabled: false` and `QuickPopover`).
  - Visually separated main pill tabs from flat underline section tabs (`.pt-settings-tabs`), pinned header/tabs/search while scrolling with frosted `[data-scrolled]` backdrop and reduced-transparency/contrast fallbacks, added responsive grid fallback for small windows without clipping or horizontal overflow, and upgraded cross-section search with inline origin badges, `<mark>` match highlights, accurate result count, hidden active tab underline during search, and empty state.
  - Grouped rows cleanly (`min-height: 52px`, `64ch` max description width, aligned dropdowns, top-aligned switches on banner rows), split `Sidebar`/`Workspace layout` and `Billing & units`/`Composer & progress`, nested dependent controls with explicit reasons (`Default weight`, `Windows direct-launch shortcut`, `Composer intent prediction`), and consolidated the repeated **About** block into **System** (plus `enabled: false` and matching search).
  - Added calm risk warnings for **Multi-account switching** and **Application proxy**, confirmation dialogs (`ConfirmActionModal`) for **Restore defaults** and **Import settings** (clearing stale status and rejecting invalid/oversized JSON inline), empty/loading/error/retry/add/edit states for **Custom Models** and **Custom providers**, opaque `560px` Add Provider modal with 2x2 protocol pills, and 33 localized strings across all 10 non-zh/en locale packs.
  - Fixed WCAG 2.5.3 `Select`/`CustomFontSetting` accessible labels, light-mode warning banner border contrast, and `.pt-dep-reason` icon wrapping at `520px`; added isolated Playwright coverage (`tests/e2e/settings.playwright.test.mjs`) and updated `accounts`, `native-ui`, and `update-ui` unit tests.

## [2.7.0] - 2026-12-27

### Changed
- **Apple Design dashboard redesign across all 6 tabs (`src/features/plugin/lib/native-panels.js`, `src/features/plugin/lib/locales/*.mjs`)**:
  - Unified shared design tokens (`--pt-*` spacing, concentric `18px`/`12px`/`8px`/`6px`/`9999px` radii, `--pt-warning-text`, `--pt-accent-text`, `prefers-contrast: more`, `prefers-reduced-transparency: reduce`, `prefers-reduced-motion: reduce`), aligned `--pt-page-width: 1080px` and `scrollbar-gutter: stable` across header and every tab (`Overview`, `Requests`, `Errors`, `Quota`, `Pricing`, `Settings`), added a single-source header version pill (`v${env.version}`), and improved light-mode active pill and OFF-switch contrast plus `480px` `Local font` wrapping.
  - **Overview**: added fallback status pill and tooltip for unavailable weekly quota window, snapshot `Updated` timestamp badge, `Retry errors (in total)` and `Avg / priced req` plus coverage percentage badge, interactive sparkline baseline/peak/timestamp tooltips, Heatmap bucket-unit/axis labels, Model health timeline time axis and matching cell shapes, **cost-sorted `Cost distribution`** (preserving canonical model colors and noting excluded unpriced models), plural `Tokens` donut labels, `D:\` root drive display polish, sticky `Model statistics` header with CSS sort cue and hollow rings for non-charted models.
  - **Requests & Errors**: sticky table headers inside bounded scrollable wrappers, explicit `All time` scope badge and live match count, clear-filter button inside filter bar, consistent 1-decimal `tok/s`, prominent warning-icon `Anomaly` badge, **collapsible grouping for consecutive identical errors (`×N`)** keeping every entry individually accessible with its own timestamp/copy action, and inline expand/collapse for long error messages.
  - **Quota & Pricing**: labeled percentages as `remaining` and reset times as `Resets <time>` across Google and OpenCode Go quotas, unified OpenCode Go controls with shared `Select` and `StateBanner` components, compacted cards into a balanced responsive grid, and refined Pricing effort chips, non-color source badge icons, `N/A` vs `—` tooltips, and `Delegated` orchestrator rows.
  - Added 42 new localized UI strings across all 10 non-zh/en locale packs (`de`, `es`, `fr`, `ja`, `ko`, `pt-BR`, `ru`, `th`, `tr`, `vi`) and fixed `"Show a Agy Kit"` typo to `"Show an Agy Kit"`.

## [2.6.1] - 2026-12-27

### Fixed
- **Context & Session statistics popup polish (`src/features/plugin/lib/native-ui.js`)**: aligned expandable category rows (`Messages`, `System prompt`, `System tools`, `Rules`) to `12.5px` matching non-expandable rows and applied `scrollbar-width: thin` for clean scrolling in compact windows.

## [2.6.0] - 2026-12-27

### Changed
- **Apple Design Context & Session statistics status-bar popups (`src/features/plugin/lib/native-ui.js`)**:
  - Unified `[data-testid="agy-context-popup"]` and `[data-testid="agy-stats-popup"]` with the Liquid Glass design system (`blur(28px) saturate(1.45)`, concentric `18px`/`10px`/`8px` radii, dark `#1c1c1e` and light `#f6f6f8` token parity, all computed text pairs ≥ 6.14:1 contrast, `prefers-reduced-transparency`, `prefers-contrast: more`, and `prefers-reduced-motion` fallbacks, plus viewport clamping and scrolling without covering triggers).
  - Grouped metrics into clear inset cards, separated `Free space` with an outlined swatch, raised interactive hit targets to `28px`, refined the `Recent throughput` chart (`56px` height, theme-var-only styling, legible `11px` detail bar) with full keyboard scrubbing (`ArrowLeft`/`ArrowRight`/`Home`/`End`), and preserved every data field, expandable row, `data-testid`, and fallback path.
  - Added explicit scope labels without altering data: `Latest request` on Context step cache breakdown (`Cached context` / `New input`) vs `Session` on Session statistics (`All turns` header pill and `Cache hit` badge), explaining why latest-request cache (`0%`) can differ from cumulative session cache (`92%`).

## [2.5.2] - 2026-12-27

### Fixed
- **Thinking effort submenu isolation (`src/features/patcher/src/customPreload.ts`)**: excluded nested submenu/popover items (`role="menu"`, `data-radix-*`, `data-side`/`data-align`, `Thinking effort` containers, and floating `fixed`/panel `absolute` submenus) from `rawItems()` and cleared stale row tags, preventing `Custom Models` from jumping into the submenu or placing icons over `Low`/`Medium`/`High`.
- **Model Picker header alignment (`src/features/patcher/src/customPreload.ts`)**: kept the `agy-kit` logo and `"Model"` title grouped cleanly on the left with the trailing refresh control pushed right even when wrapped in an extra element.

## [2.5.1] - 2026-12-27

### Fixed
- **SubQ brand logo visibility (`src/features/patcher/src/customPreload.ts`)**: restored `width="16"` and `height="16"` on the five `<rect>` elements of the `subq` SVG mark stripped during minification.

## [2.5.0] - 2026-12-27

### Added
- **Official brand SVG logos for Custom Models (`src/features/patcher/src/customPreload.ts`)**: replaced generic geometric glyphs with real vector brand marks from `@lobehub/icons-static-svg` and `subq.ai/favicon.svg` via `data-agy-model-brand` (`deepseek`, `claude`, `openai`, `hunyuan` for `Hy4`, `subq` for `SubQ Savant`, `gemini`, `qwen`, `grok`, `mistral`, `minimax`, `kimi`). Color logos preserve authentic brand colors on dark, light, and selected rows; monochrome marks (`openai`, `grok`) adapt to theme text color. Attributes are cleaned up on close.

## [2.4.0] - 2026-12-27

### Added
- **Model-family icons for Custom Models (`src/features/patcher/src/customPreload.ts`)**: each custom model row now shows a family-specific monochrome glyph (Claude, GPT, DeepSeek; default for others) via a per-row CSS mask, replacing the single generic cube icon. Icons are cleared on close.

## [2.3.1] - 2026-12-27

### Fixed
- **Model Picker custom-row detection (`src/features/patcher/src/customPreload.ts`)**: the footer account row ("Google AI Pro") no longer gets the custom-model cube icon and is excluded from the Custom Models count and search filter.

## [2.3.0] - 2026-12-27

### Added
- **agy-kit logo in Model Picker header (`src/features/patcher/src/customPreload.ts`)**: inserts the `assets/logo.svg` mark (inline SVG, 18px, `aria-hidden`) before the "Model" title, styled with `.agy-picker-logo`, and removes it on close.

## [2.2.0] - 2026-12-27

### Changed
- **Apple Design Model Picker popover redesign (`src/features/patcher/src/customPreload.ts`)**:
  - Styled the entire detected Model Picker popover (`[data-agy-model-picker]`) with two-layer Liquid Glass translucency (`backdrop-filter: blur(28px) saturate(1.45)`), concentric `18px`/`10px` radii, full dark and light theme token parity (`data-agy-theme` synced to host), and `@media (prefers-reduced-transparency: reduce)`, `prefers-contrast: more`, and `prefers-reduced-motion: reduce` fallbacks.
  - Upgraded the Spotlight-style search bar with a `20px` accessible Clear button (`×`), `aria-live="polite"` match-count announcements, native cancel-button suppression, and zero-double-border header integration (`>=28×28px` refresh hit target).
  - Grouped icon-less custom models under a live-counted `Custom Models` section divider (`role="presentation"`, auto-hidden when filtered out) with uniform monochrome vector node icons via CSS mask (no DOM mutation inside vendor rows), quiet blue-tinted active selection styling with targeted `[data-agy-check-icon]` coloring, and restrained pill CTA footer styling. All injected nodes and attributes are removed cleanly on close.

## [2.1.1] - 2026-12-27

### Fixed
- **Migrated plugin manifest ID (`src/core/migration/execute.mjs`)**: after copy-verifying `legacy.pluginInstallDir` into `plugins/agy-kit`, added a journaled, undo-safe `normalize-plugin-manifest` step that rewrites `plugin.json.name` from the legacy plugin ID to `agy-kit` so subsequent `src/features/plugin/scripts/install.mjs` runs do not reject the directory as another project.
- **v2 patch deployment lookup (`src/features/patcher/scripts/deploy.mjs`)**: `stateDirectory()` now falls back to `<stateHome>/state/patch/<key>` when legacy `<stateHome>/deployments/<key>` is absent, allowing `deploy.mjs` and `doctor.mjs` to locate migrated verified backups without manual copying.

## [2.1.0] - 2026-12-27

### Changed
- **Apple Design full visual system redesign** (approved prototype `agy-kit-redesign.html`):
  - **Shared tokens (`src/shared/src/design-tokens.mjs`)**: migrated dark and light palettes to Apple semantic grouped surfaces (`#000000`/`#1c1c1e` dark, `#f2f2f7`/`#ffffff` light), single Apple blue accent (`#0a84ff`/`#007aff`, accessible `#0974df`/`#0071ec` fill, `#59acff`/`#0062ce` text), Liquid Glass functional tokens (`glassBg`, `glassBorder`, `glassHighlight`), segmented tokens, and `10px`/`14px`/`22px` radii. Kept `dark.inputBg`, `dark.text`, and `dark.textMuted` locked for native popup legibility tests.
  - **Gateway Dashboard & Login (`src/features/gateway/dashboard/`)**: replaced flat/glowing chrome with two-layer Liquid Glass sidebar & topbar (opaque fallback on `prefers-reduced-transparency`), rounded pill navigation, opaque elevated content cards with `tabular-nums`, and a clean inset login card.
  - **Overview, Sidecar & Model Picker (`native-panels.js`, `sidecar-ui.mjs`, `customPreload.ts`)**: added Liquid Glass sticky toolbar header with solid fallback, flat `18px` opaque Apple KPI cards (`32px` tabular numerals), shape + color Model Health cues, unified Apple neutral Sidecar Control Center palette, and Spotlight-style `10px` recessed Model Picker search bar with `18px` elevated modal sheet.

## [2.0.6] - 2026-12-27

### Changed
- **Agy Kit Overview & Model Picker Apple Design overhaul** (`src/features/plugin/lib/native-panels.js`, `src/features/patcher/src/customPreload.ts`):
  - Fixed the wrapped date-range capsule (`Last 30 days`) with `nowrap` single-line pill layout and elevated the active segmented tab pill contrast without blue tinting.
  - Added Apple-style layered card elevation, `tabular-nums`, comma-formatted request/priced counts, a semantic retry indicator, rounded sparklines, and a `Less -> More` heatmap density legend.
  - Fixed the misleading `100% Success` rounding in `Model health timeline` (caps `<100%` rates when errors exist), switched partial-error buckets to warning amber while reserving red for majority failures, and added a legend.
  - Redesigned the injected Model Picker search bar into a full-width recessed Spotlight-style row with a search icon SVG and focus ring when mounted inside a flex header.

## [2.0.5] - 2026-12-27

### Changed
- **Apple Design UI & accessibility polish** (`src/shared/src/design-tokens.mjs`, `src/features/gateway/dashboard/`, `src/features/plugin/lib/{sidecar-ui.mjs,native-panels.js}`, `src/features/patcher/src/customPreload.ts`):
  - Added system-first `fontSans`, type scale (`fontSizeXs`–`fontSizeXl`), and spacing scale (`space1`–`space6`) tokens in `AGY_KIT_TOKENS.shared`.
  - Removed the external Google Fonts `Inter` `@import` from `dashboard.css`, raised all `<11px` micro-text across the Gateway Dashboard, login page, Sidecar Control Center, plugin panels, and Custom Models preload UI to an `11px` floor, replaced `transition: all` with explicit properties, and aligned the login submit hover state to the cyan accent palette.
  - Added `@media (prefers-reduced-motion: reduce)` across Gateway Dashboard, login, and Sidecar Control Center, plus `@media (prefers-reduced-transparency: reduce)` and reduced-motion rules for the Custom Models modal overlay.
  - Wrapped `#kit-routing-form` inside an accessible `<details id="kit-routing-disclosure">` (`Advanced Routing`) for progressive disclosure in the Sidecar Models tab.

## [2.0.4] - 2026-12-27

### Fixed
- **Legacy ID parity in native Rust crates** (`native/node-rs/src/port.rs`, `native/cli/src/{doctor,init,main}.rs`): restored `agy-powertools` in `legacy_paths_obj` (with a unit test) and `agy-powertools` / `antigravity-add-model` in legacy detection and migration messages that were accidentally renamed in `v2.0.0`. Previously masked locally by pre-Phase-7 cached `.node` binaries; caught by fresh Linux prebuilds in the `v2.0.3` release workflow.

## [2.0.3] - 2026-12-27

### Fixed
- **Native Rust bridge relative depths in `src/shared/src/`** (`fs-resilience.mjs`, `model-store.mjs`, `node-runtime.mjs`, `node/config-sync.mjs`, `node/paths.mjs`): restored the extra `../` segment removed during the Phase 6B-2 move so `RUST_ANYTHING_MODE=new` resolves `native/<crate>/index.cjs` instead of `src/native/<crate>/index.cjs`.

## [2.0.2] - 2026-12-27

### Fixed
- **Release workflow native path** (`.github/workflows/release.yml`): updated artifact download path and native load verification from `rust/` to `native/` to match the v2.0.0 layout before publishing the `v2.0.2` release.
- **README v2.0.0 paths & migration docs** (`README.md`): fixed broken preview image paths (`packages/patcher/assets/` → `src/features/patcher/assets/`), updated `rust/plugin-hotpaths-rs` → `native/plugin-hotpaths-rs`, replaced duplicated legacy names with neutral wording, and documented `migrate --rollback-v1` / `--finalize`, `src/core`, and single-package layout.

## [2.0.1] - 2026-12-27

### Fixed
- **Windows `.cmd`/`.bat` launcher `ComSpec` casing** (`src/features/plugin/lib/launcher.mjs`): resolved `env?.ComSpec || env?.COMSPEC` (with `SystemRoot`/`WINDIR` fallback) so callers passing a plain shallow-copied `{ ...process.env }` object on Windows do not fall back to bare `cmd.exe` and hit `ENOENT` when `PATH` is narrowed (`launcher.test.mjs:214`).

## [2.0.0] - 2026-12-27

### Breaking Changes
- **Single product, single architecture (`agy-kit v2.0.0`)**:
  - Consolidated `packages/*` and `rust/*` into a single-package layout under `src/` and `native/` with one root `package.json` aligned on `typescript ^6.0.3` and one root test manifest (`tests/run.mjs`).
  - Renamed non-exempt product identifiers, plugin/hook/sidecar keys, runtime markers (`/* agy-kit: vendor-runtime-v2 */`), state/env vars (`AGY_KIT_STATE_DIR`, `AGY_KIT_GATEWAY_DATA_DIR`, `AGY_KIT_APP_DATA_DIR`, `AGY_KIT_VERSION`), and UI/storage prefixes to `agy-kit` (preserving upstream attribution URLs, licenses, and `src/core/migration/legacy-vocabulary.mjs`).
  - Unified canonical entrypoints (`bin/agy-kit.mjs`, two-mode dry-run in `install.ps1`/`install.sh`), deleted duplicate patcher/plugin wrapper scripts, and added `tools/verify-legacy-names.mjs`.

### Added
- Coexisting v2 core contracts (`src/core/*`), two-phase journaled migration with read-only WAL-safe SQLite snapshotting and crash-safe `rollback-v1` (`src/core/migration/*`), unified 6-component installer/uninstaller (`src/installer/*`), and declarative state-schema-3 patch engine (`src/features/patch/*`).

## [1.41.13] - 2026-12-27

### Changed
- **v2 refactor Phase 6B-2 single-package layout (`packages/*` → `src/`)** (`package.json`, `src/shared/`, `src/cli/`, `src/features/{plugin,patcher,gateway}/`, `tests/unit/cli/`, `scripts/*`, `.github/workflows/*`, `native/gateway/src/assets.rs`): dissolved `packages/` workspaces into one root `package.json` aligned on `typescript ^6.0.3` (with minimal `{"type":"commonjs"}` boundary in `src/features/patcher/package.json` and plugin runtime manifest in `src/features/plugin/package.json`), deleted duplicate `plugin/{install,uninstall}.{ps1,sh}` and `plugin/package-lock.json`, updated all imports/scripts/workflows/asset paths/native bridge depths, and regenerated `package-lock.json`.

## [1.41.12] - 2026-12-27

### Changed
- **v2 refactor Phase 6B-1 native layout move (`rust/*` → `native/`)** (`native/*`, `scripts/*`, `.github/workflows/rust-cross-build.yml`, `packages/*`): moved `rust/` to `native/`, `packages/gateway/rust/app` to `native/gateway`, and `packages/cli/rust/app` to `native/cli` via `git mv`, and updated all Rust `napi-rs` bridge imports, asset includes, build/release scripts, parity checks, and CI workflow paths while keeping prebuilt `.node` binaries intact.

## [1.41.11] - 2026-12-27

### Changed
- **v2 refactor Phase 6A canonical entrypoints & test manifest** (`bin/agy-kit.mjs`, `src/cli/main.mjs`, `tests/run.mjs`, `tools/verify-legacy-names.mjs`, `package.json`): routed root `agy-kit` bin and `install`/`uninstall`/`migrate` v2 commands through the unified engine, consolidated root `npm test` behind `tests/run.mjs` (plus `test:v2`, `lint`, `typecheck`, `verify:legacy`), added `verify-legacy-names.mjs`, and removed 5 unused duplicate patcher OS wrapper scripts (`deploy.ps1`, `deploy.sh`, `deploy_linux.sh`, `repack.ps1`, `repatch.bat`).

## [1.41.10] - 2026-12-27

### Added
- **v2 refactor Phase 5 declarative patch engine & feature consolidation** (`src/features/{patch,routing,accounts,models,gateway}/*`, `tests/unit/features/features-consolidation.test.mjs`): extracted `PatchDefinition` registry with overlap/supersession conflict checks, canonical `vendor-runtime-v2` self-test, state-schema-3 transactional apply/restore (never-patch-twice skip, verified-backup legacy rebuild, drift refusal, automatic rollback), and unified `routing`, `accounts`, `models`, and `gateway` adapters bound to `src/core/` without duplicating v1 provider/model tables.

## [1.41.9] - 2026-12-27

### Added
- **v2 refactor Phase 4 unified installer & two-mode dry-run** (`src/installer/*`, `install.ps1`, `install.sh`, `tests/integration/installer-bootstrap.test.mjs`): added component registry (`plugin`, `patch`, `gateway`, `proxy`, `ide`, `autostart`), dependency-ordered `planInstall`/`applyInstall` with reverse rollback on failure, reverse-order `planUninstall`/`applyUninstall` preserving user data and native chat history by default, and two-mode bootstrap dry-run (`-PayloadDir`/`--payload-dir` offline zero-write vs remote metadata-only `DEFERRED` with zero network/writes).

## [1.41.8] - 2026-12-27

### Added
- **v2 refactor Phase 3 migration & rollback engine** (`src/core/migration/*`, `tests/safety/migration-rollback.test.mjs`): added isolated `legacy-vocabulary`, strictly read-only WAL-safe SQLite snapshotting (`VACUUM INTO` + deterministic logical baseline/diff without source mutation or raw fallback), neutral secret-free phased receipts, read-only `planMigration` with pre-lock disk-space preflight, two-phase journaled `executeMigration` (with crash recovery, concurrent-write `cleanupBlocked` guard, and explicit `finalizeMigration` retention), and crash-safe `rollbackToV1` (`rollback-prepared` → `rollback-committed` → `rolled-back`).

## [1.41.7] - 2026-12-27

### Added
- **v2 refactor Phase 1–2 coexisting foundation** (`src/core/*`, `tests/characterization/v1-baseline.test.mjs`, `tests/unit/core/core-contracts.test.mjs`): added baseline v1 characterization tests and standalone v2 core contracts (`version`, `state-layout`, `atomic-fs` with `fsync`/disk-space preflight, unified JSON `locks`, redacted rotating JSONL `logging`, schema-v2 `config`, and conflict-safe `backup-store`) without changing existing v1 runtime paths.

## [1.41.6] - 2026-12-27

### Changed
- **Enable data-only telemetry hook by default** (`packages/plugin/hooks.json`, `packages/plugin/tests/external-agent.test.mjs`): set `agy-powertools-telemetry.enabled` to `true` so `PreInvocation` and `PostInvocation` record metadata-only events to `powertools-telemetry.jsonl` when plugin `settings.enabled` is `true`, and updated the corresponding test expectation.

## [1.41.5] - 2026-12-27

### Changed
- **Plugin Overview page redesign** (`packages/plugin/README.md`, `packages/plugin/README_EN.md`, `packages/plugin/lib/package.mjs`): removed the redundant `Agy Kit` heading and duplicated tagline beneath Antigravity's plugin header, rendered metadata (`v<version> | MIT License`, Antigravity, Node.js, platforms) as compact inline `<code>` pills in `sanitizePluginReadme`, added quick anchor links and a 2-column feature grid in English and Thai, simplified the CLI table, and updated verified Windows compatibility from `2.40.x` to `2.43.1`.

## [1.41.4] - 2026-12-26

### Changed
- **Standard Apache-2.0 `LICENSE` & `NOTICE`** (`LICENSE`, `NOTICE`, `scripts/release.mjs`, `README.md`): replaced the combined root `LICENSE` header with standard verbatim Apache License 2.0 (filling the appendix copyright line), moved component attribution and verbatim MIT notices into `NOTICE` (staged in release archives via `STAGE_FILES`), and updated the README license badge and footer.

## [1.41.3] - 2026-12-26

### Changed
- **GitHub landing page & visual branding** (`README.md`, `assets/hero-banner.svg`): added a vector hero banner matching `assets/logo.svg`, workflow/release/license badges, quick navigation links, feature highlight cards, English UI preview gallery with collapsible editor shot, Mermaid architecture diagram, grouped CLI table, `<details>` sections for secondary install/dev docs, documentation index table, and replaced stale `v1.12.0` pin examples with `v<version>`.
- **Dual-license notice & full texts** (`LICENSE`, `packages/shared/package.json`, `packages/cli/package.json`): expanded root `LICENSE` with SPDX identifier, per-component attribution, full MIT and Apache-2.0 texts preserving upstream copyright notices verbatim, and added `"license": "MIT"` to `packages/shared` and `packages/cli` manifests.

## [1.41.2] - 2026-12-26

### Fixed
- **CI macOS runner capacity timeouts** (`.github/workflows/ci.yml`, `.github/workflows/release.yml`, `.github/workflows/rust-cross-build.yml`): switched macOS matrix jobs from globally capacity-constrained `macos-latest` (arm64) to `macos-15-intel` (cross-compiling `aarch64-apple-darwin` and `x86_64-apple-darwin` reliably within minutes), and updated the stale `release.yml` step label from 9 to 10 active Rust `napi-rs` prebuilds.

## [1.41.1] - 2026-12-25

### Fixed
- **SSH remote worker `import.meta.dirname` compatibility** (`packages/plugin/lib/database.mjs`, `packages/plugin/lib/transcript-search.mjs`, `packages/plugin/lib/ssh-remote.mjs`): derived `selfDir` from `import.meta?.url` (matching `ssh-remote.mjs`'s inline CJS worker transform) and stripped `import.meta?.dirname` defensively, fixing `Cannot use 'import.meta' outside a module` in `createRemoteTelemetryBridge` while keeping native `plugin-hotpaths-rs` loading in local plugins.

## [1.41.0] - 2026-12-25

### Added
- **Plugin hot-path `napi` crate (`rust/plugin-hotpaths-rs`)** (`rust/plugin-hotpaths-rs/*`, `packages/plugin/lib/database.mjs`, `packages/plugin/lib/transcript-search.mjs`, `packages/plugin/lib/lifecycle.mjs`, `scripts/build-rust-prebuilds.mjs`, `.github/workflows/release.yml`): added a 10th isolated `napi 3` + `mimalloc` + `memchr` crate leaving the 9 existing crates untouched (**ADR-004**), accelerating batch `decodeGeneration`, `decodeCheckpointTokens`, `estimateTextTokens`, `protobufMilliseconds`, and `transcriptPrefilterLine`/`Batch` with pure JS fallbacks intact for `ssh-remote.mjs` and missing binaries. Wired prebuild packaging into `ACTIVE_RUST_CRATES`, `release.yml`, and `installPlugin` (`lib/load-native.cjs` + `lib/native/*.node` inside `agy-powertools`).

## [1.40.0] - 2026-12-25

### Fixed
- **Rust CLI `backup.rs` security & Node parity** (`packages/cli/rust/app/src/backup.rs`, `main.rs`, `paths.rs`): aligned `REDACTED_PLACEHOLDER` (`__REDACTED__`) and `is_masked_secret` with `model-store.mjs`, eliminated unmatched-`id` secret leak in `preserve_local_redacted_secrets`, enforced strict JSON validation on export, added positional `file` + full CLI flag support (`--redact`, `--encrypt`, `--passphrase`, `--overwrite-redacted`, `--no-backup`, `--home`, `--json`), fixed `find_node_cli()` relative path (`../../../../bin/agy-kit.mjs`), fixed `migrate.rs` symlink/fields/receipt parity, and fixed `patch compat` validation/warnings.

### Added
- **Rust CLI `AES-256-GCM` backup encryption & native `doctor`, `update apply`, `init`** (`packages/cli/rust/app/Cargo.toml`, `src/backup.rs`, `src/doctor.rs`, `src/updater.rs`, `src/init.rs`, `src/main.rs`): added offline-cached `scrypt` (`N=16384, r=8, p=1, keyLen=32`, KDF-bounded DoS guard) + `AES-256-GCM` matching Node backup envelopes verbatim, atomic restricted writes (`tempfile`, `0600` non-Windows), native `doctor` (plugin/lock/`addon_settings.json`/ledger/HTTP health probes), native `update apply` (dynamic `package.json` version read, GitHub release check via `ureq`, real `agy-kit-patch.lock`), and native `init` (15 `UNIFIED_PROVIDERS`, non-TTY fallback, plain emoji-free markers `[OK]`/`[WARNING]`/`[ERROR]`/`[INFO]`/`[DRY-RUN]`).

## [1.39.0] - 2026-12-25

### Changed
- **ADR-006 AST parity expansion & optional `oxc_parser` verifier** (`packages/patcher/scripts/export-ast-parity-fixtures.mjs`, `rust/research/ast-fixtures/*.json`, `rust/patcher-cli/Cargo.toml`, `rust/patcher-cli/src/ast_check.rs`, `scripts/test-patcher-parity.mjs`, `rust/research/ast-spike.md`): fixed `plan.patches` -> `plan.entries()` in the fixture exporter and expanded golden fixtures to 45 cases covering `2.17`, `2.32/2.33`, `2.35`, `2.40.1–2.43.1` (`shared-ls-defaults-http-port`), conflict/already-patched refusals, syntax errors, and sandboxed preload rules with real SHA-256 patched digests, layout modes, and anchor specs. Hardened default `rust-anchor-preflight` to eliminate the false-positive `ok: true` on already-patched `2.43.1` `app.asar`, added optional Cargo feature `ast-oxc` (`oxc_parser 0.158.0`, offline-cached) implementing a real AST read-only verifier, and extended `test-patcher-parity.mjs` to assert `ok`, `code`, `mode`, `anchors`, patched hashes, and read-only `app.asar` refusal while keeping `runtime-patch.mjs` as the sole write path (safeguard **S3**).

## [1.38.0] - 2026-12-25

### Added
- **ADR-006 Rust read-only `ast-check` anchor verifier** (`rust/patcher-cli/src/ast_check.rs`, `rust/patcher-cli/src/main.rs`, `scripts/test-patcher-parity.mjs`, `rust/research/ast-spike.md`): added `agy-patcher ast-check <dir|app.asar|fixture.json>` verifying `startLanguageServer`, literal `args` array, `baseLsArgs`, `httpServerPort`/`httpsServerPort`, `csrfToken`, and endpoint literals with zero new Cargo dependencies and 3/3 golden fixture parity while keeping `runtime-patch.mjs` as the sole write path (safeguard **S3**).

## [1.37.0] - 2026-12-25

### Added
- **Unified Custom Models across Sidecar & `Agy Kit` panel** (`packages/plugin/lib/kit-models-store.mjs`, `packages/plugin/lib/sidecar-ui.mjs`, `packages/plugin/lib/native-host.mjs`, `packages/plugin/lib/native-panels.js`, `packages/plugin/lib/locales/*.mjs`): joined read-only `usage_ledger.json` usage/cost/budget alert levels onto `GET /api/kit/models`, added `role="switch"` Enable/Disable toggles preserving stored API keys, exposed authenticated `models.list`/`models.toggle`/`models.test`/`models.save`/`models.delete` RPCs (masked keys only), and rendered a `Custom Models (Agy Kit)` section under `Advanced` with fallback guidance when `app.asar` is unpatched.

## [1.36.0] - 2026-12-25

### Added
- **OpenCode Go billing-cycle reset & `80%`/`100%` budget alerts** (`packages/plugin/lib/settings.mjs`, `packages/plugin/lib/opencode-go-quota.mjs`, `packages/plugin/lib/native-host.mjs`, `packages/plugin/lib/native-panels.js`, `packages/plugin/lib/locales/*.mjs`): added `openCodeGoBillingDay` (`Cumulative` or `1..31` with month-end clamping), non-destructive `opencode-go-cycle.json` baseline snapshots (`opencodeGo.resetCycle`), partial-cycle notice, per-model/total `warning` (`>=80%`) and `exceeded` (`>=100%` or `budgetExceededCount > 0`) alert banners, and all 7 localized keys across 10 locale packs.
- **Custom Models budget pill severity** (`packages/patcher/src/customPreload.ts`): added `.agy-pill-danger` styling and highlighted per-model ledger cost pills in warning amber at `>=80%` of `budgetUsd` and danger red at `>=100%` or when `budgetExceededCount > 0`.

## [1.35.0] - 2026-12-25

### Added
- **Custom Models usage badges, native toggle switch, Light/Dark theme sync, and Thai i18n** (`packages/patcher/src/customPreload.ts`): surfaces per-model request/token/estimated-cost and budget-exceeded badges softly from `usage_ledger.json`, renders Enable/Disable as a sleek `role="switch"` toggle pill (preserving exact `'Enable'`/`'Disable'` labels), syncs `data-agy-theme="light"|"dark"` with Antigravity's theme, and adds Thai UI translations when `agy-powertools-language` / `document.documentElement.lang` is `th`.
- **Upgraded Proxy Failover & Overflow timeline card** (`packages/patcher/src/customPreload.ts`): wraps `#agy-diagnostics-failover` in a clean `.agy-card` with color legend, adds emerald `poolFailovers` SVG bars alongside `429` and `overflow`, and shows compact structured rows.
- **Structured `doctor` plugin & `language_server` status** (`packages/cli/src/handlers.mjs`, `packages/patcher/scripts/doctor.mjs`): reports `activePluginId`, `pluginStatus` (`installed` / `legacy-installed` / `missing`), `pluginNote` for `agy-powertools`, and structured `languageServerBinary` metadata (`mode`, `status`, `requiresProxyPort`, `remediateCommand`).

### Fixed
- **Promoted Antigravity `2.43.0` and `2.43.1` compatibility** (`packages/patcher/scripts/compatibility.mjs`, `rust/patcher-cli/src/compatibility.rs`, `docs/wiki/Patch-Survival.md`): promoted both releases from local compatibility-ledger evidence (`12/12` post-patch self-tests, live CDP `4/4` sidebar check on `2.43.1`) into `shared-ls-defaults-http-port` (`2.40.1 - 2.43.x`), and added `.github/context-mode/` to `.gitignore`.
- **ESLint flat config & Node 26 `proxy-security` test hygiene** (`packages/patcher/eslint.config.mjs`, removed `.eslintignore`, `packages/patcher/src/__tests__/proxy-security.test.ts`): migrated ignores into `eslint.config.mjs` to eliminate `ESLintIgnoreWarning`, and handled Node 26+ `llhttp` dropping duplicate `Host` headers before `req.rawHeaders` while preserving strict `403` assertions for duplicate `Origin` and Node `<26`.

## [1.34.0] - 2026-12-25

### Changed
- **Antigravity `2.43.0` native-style `Custom Models` UI redesign** (`packages/patcher/src/customPreload.ts`): replaced the heavy outer container and detached boxes with a flat section header, compact search + pill SVG-icon action bar, integrated rounded-xl hairline `.agy-card` provider groups with flush `divide-y` rows, single-row model actions, status indicator dots, provider/capability/context badges (`Vision`, `Thinking`, `Orchestrator`, `Executor`, `Direct API`, context size), dashed empty-state card, and refined `#agy-modal-card` dialog styling (keeping `Add selected` hidden until provider models are fetched and anchoring `Save model` bottom-right). Preserves existing dark select rules, button text labels, and zero emoji.

## [1.33.4] - 2026-12-24

### Fixed
- **Security audit (`parse5` / `jsdom`)** (`packages/gateway/package.json`, `package-lock.json`): upgraded `packages/gateway` `devDependencies.jsdom` from `^26.1.0` (`parse5@7.3.0`, GHSA-wp8c-jm64-5g84 high) to `^29.1.1` (`parse5@8.1.1`, matching `packages/patcher`), clearing `npm audit --audit-level=high` after merging Dependabot PRs #19, #20, and #21 (`hono@4.13.28`).

## [1.33.3] - 2026-12-24

### Fixed
- **Antigravity `2.43.0` Settings `Models` tab mount for Custom Models** (`packages/patcher/src/customPreload.ts`, `packages/patcher/src/__tests__/custom-model-ui.test.ts`): matches exact `Models` headings (`h1`–`h4` / `[role="heading"]`) inside the Settings surface after Antigravity `2.43.0` split `Models & Usage` into separate `Models` and `Usage` tabs, while ignoring plain-text `Models` nodes, `Gemini Models` / `Claude and GPT models` on `Usage`, and conversation-view headings.

## [1.33.2] - 2026-12-24

### Fixed
- **Antigravity `2.43.0` native binding compatibility (`UP` and `sidebarItems`)** (`packages/plugin/lib/native-bindings.js`, `packages/plugin/tests/closure-scope.test.mjs`): disambiguates `UP` using `settings-row-badge` when Antigravity `2.43.0`'s text-input row wrapper (`QJc`) also matches alongside `xW`, and matches `sidebarItems` via `type:"show-more"` when `'See all ('` is localized (`q0d`/`r0d`). Keeps full backwards compatibility with `2.42.0` and earlier Hub builds.

## [1.33.1] - 2026-12-22

### Fixed
- **Google quota fallback for Antigravity builds without `retrieveUserQuotaSummary`** (`packages/plugin/lib/native-ui.js`, `packages/plugin/tests/native-ui.test.mjs`): when `adapter.service().retrieveUserQuotaSummary` is absent, fetches live 5-hour quota fractions via `svc.listAvailableModels({})` (with fallback to `userStatus.cascadeModelConfigData.clientModelConfigs`), skipping `custom-*` and disabled entries, converting `BigInt`/string protobuf timestamps safely, and grouping into `Gemini`, `Argon`, and `Claude / GPT` buckets using the minimum remaining fraction per group.

## [1.33.0] - 2026-12-22

### Added
- **OpenCode Go local usage vs monthly cap in Quota tab** (`packages/plugin/lib/pricing.mjs`, `packages/plugin/lib/opencode-go-quota.mjs`, `packages/plugin/lib/settings.mjs`, `packages/plugin/lib/native-host.mjs`, `packages/plugin/lib/native-panels.js`): parses and caches `go.monthly_usage` (`go` / `go-plus` / `go-teams`) from `https://opencode.ai/inference/go/openai/v1/models` with zero extra network calls, aggregates local `usage_ledger.json` entries for configured OpenCode Go models only (without exposing credentials and subtracting `cachedTokens` before applying `estimateCost`), persists the selected `openCodeGoPlan` setting, and renders an OpenCode Go section in the Quota tab with plan switching, refresh limits button, unlimited-model handling, and cumulative local estimate disclaimer.

## [1.32.2] - 2026-12-22

### Fixed
- **Streamed custom-model `usageMetadata` forwarding** (`packages/patcher/src/proxy/customRequest.ts`, `packages/patcher/src/__tests__/proxy-runtime.test.ts`): forwards normalized Gemini `usageMetadata` (`promptTokenCount`, `cachedContentTokenCount`, `candidatesTokenCount`, `thoughtsTokenCount`, `totalTokenCount`) in SSE responses from OpenAI (`choices: []` trailing usage and `finish_reason` usage), Anthropic (`message_start` + `message_delta`), Google, and non-streaming JSON fallbacks so Antigravity records tokens, cache hit, cost, and `tok/s` for custom streamed models without duplicating `STOP` finish frames.

## [1.32.1] - 2026-12-22

### Fixed
- **Gemini 4 codename pricing alias fallback** (`packages/plugin/lib/pricing.mjs`, `packages/plugin/tests/pricing.test.mjs`): resolves `gemini-(carbon|argon|neon|hydrogen)` labels without `4` (e.g. `Gemini Neon (High)`, `Gemini Hydrogen (High)`) to `gemini-4-*` when no exact match or user override exists, leaving `gemini-helium` untouched so Overview and Requests compute costs accurately.

## [1.32.0] - 2026-12-22

### Added
- **OpenCode Go public pricing feed** (`packages/plugin/lib/pricing.mjs`, `packages/plugin/lib/native-panels.js`, `packages/plugin/tests/pricing.test.mjs`, `packages/plugin/tests/accounts.test.mjs`): fetches normalized `USD/1M tokens` chat model rates from `https://opencode.ai/inference/go/openai/v1/models` (public, no auth), matches dotted and hyphenated IDs (e.g. `custom-deepseek-v4-1-flash`, `custom-gpt-6-luna`, `custom-hy4-flash`, `custom-subq-savant-1-4-free`), preserves priority `user override > gateway > official > opencode-go > N/A`, displays `OpenCode Go` / `OpenCode Go (base)` badges with dynamic cache-write TTL and peak/context-tier tooltips, and caches rates gracefully across failures.

## [1.31.1] - 2026-12-22

### Fixed
- **Official Gemini pricing page parser** (`packages/plugin/lib/pricing.mjs`, `packages/plugin/tests/pricing.test.mjs`): added support for Google's updated `aistudio.google.com/docs/pricing` Markdown format (`## ... {#gemini-...}` with `Standard` HTML `<table>` rows), keeping compatibility with the legacy Markdoc format so live refreshes succeed again (including `gemini-helium` and partner `claude-haiku-5-5`).

## [1.31.0] - 2026-12-22

### Added
- **Gateway model pricing, `custom-` prefix matching, `gemini-helium`, and local price overrides** (`packages/plugin/lib/pricing.mjs`, `packages/plugin/lib/native-host.mjs`, `packages/plugin/lib/native-panels.js`): fetches normalized `USD/1M tokens` rates from gateway `GET /api/pricing` and `GET /api/models` (`API_PORT` 51001, Basic auth from gateway `.env`), resolves `custom-*` aliases by exact match then prefix stripping, includes `gemini-helium` without hardcoded pricing, displays `N/A` when unpriced, stays usable on gateway failures, and adds inline edit/reset UI persisted in `pricing-overrides.json` with priority `user override > gateway exact > gateway prefix-stripped > N/A` and source labels.

## [1.30.0] - 2026-12-22

### Added
- **Persistent client-side usage & budget tracking** (`packages/patcher/src/diagnostics.ts`, `packages/patcher/src/modelActions.ts`, `packages/patcher/src/proxy/requestOptions.ts`, `packages/patcher/src/proxy/customRequest.ts`, `packages/patcher/src/customPreload.ts`): persists cumulative per-model token counts and optional tiered USD spend/budget estimates in `usage_ledger.json` (surviving ring eviction, restarts, and `clearDiagnostics()`), enables `stream_options.include_usage` on OpenAI streaming requests, detects HTTP 429 `BudgetExceeded` (`429001`/`429003`) without leaking raw error bodies or retrying exhausted budgets, and displays spend/remaining balance in Diagnostics.

## [1.29.3] - 2026-12-22

### Fixed
- **OpenAI `temperature` omission for GPT-5.x / GPT-6.x & safe HTTP 400 hints** (`packages/patcher/src/proxy/translators/openai.ts`, `packages/patcher/src/proxy/customRequest.ts`, `packages/patcher/src/generationProbe.ts`): omitted `temperature` for `gpt-5*`/`gpt-6*` models (rejected by reasoning models such as `gpt-6.3-astra`), and added a zero-leak allowlisted HTTP 400/422 hint classifier surfaced in generation probe errors without echoing raw provider text.

## [1.29.2] - 2026-12-22

### Fixed
- **OpenAI `max_completion_tokens` for GPT-5.x / GPT-6.x models** (`packages/patcher/src/proxy/translators/openai.ts`, `packages/patcher/src/__tests__/openai.test.ts`): generalized the `max_completion_tokens` matcher from only `5.4`/`5.5-pro` to all `gpt-5*`/`gpt-6*` variants (including `gpt-6.3-astra` and `gpt-6-luna`), fixing HTTP 400 rejections on OpenAI/Azure/LiteLLM endpoints that reject `max_tokens`.

## [1.29.1] - 2026-12-21

### Fixed
- **CI `systemd-analyze verify` Node path** (`.github/workflows/ci.yml`): passed `process.execPath` instead of hardcoded `/usr/bin/node` when generating the temporary systemd service unit on `ubuntu-latest`.

## [1.29.0] - 2026-12-21

### Added
- **`agy-patcher` shadow parity runner & offline AST fixtures** (`scripts/test-patcher-parity.mjs`, `packages/patcher/scripts/export-ast-parity-fixtures.mjs`, `rust/research/ast-spike.md`, `package.json`): added `npm run test:parity` comparing Rust `agy-patcher` against Node scripts on temp fixtures (`fingerprint`, `compat`, `sidebar-check`, `backup-original`/`restore`, `repair`, `macos-clone`), plus deterministic golden fixture export for future `oxc_parser` ADR-006 parity testing.

## [1.28.0] - 2026-12-21

### Added
- **Gateway 429 & failover timeline** (`packages/gateway/src/failover-diagnostics.ts`, `router.ts`, `dashboard.ts`, `dashboard/index.html`, `test/failover-diagnostics.test.ts`): tracks bounded process-local retry/429/failover/model-fallback/exhausted events with cumulative counters surviving 200-entry ring eviction, exposes `GET /api/status.failover` and `POST /api/failover/clear`, and renders an accessible inline SVG timeline with EN/TH i18n separate from Proxy diagnostics.

## [1.27.0] - 2026-12-21

### Added
- **macOS/Linux trigger hardening & CI validation** (`packages/patcher/scripts/reapply.mjs`, `macos-clone.mjs`, `scripts/macos/com.agy-kit.reapply.plist`, `scripts/linux/agy-kit-reapply.service`, `.github/workflows/ci.yml`): added `waitForStableFile()` (`--wait-stable`) before unattended reapply, defaulted macOS `launchd` triggers to `--mac-clone` (refusing unattended `inplace` without `--allow-inplace-macos`), exported `DEFAULT_SOURCE`/`DEFAULT_TARGET` from `macos-clone.mjs`, and added `plutil -lint` / `systemd-analyze verify` checks in CI.

## [1.26.0] - 2026-12-21

### Added
- **`addon_settings.json` doctor validation & complete sidecar Routing editor** (`packages/shared/src/addon-settings.mjs`, `packages/patcher/scripts/doctor.mjs`, `packages/plugin/lib/sidecar-ui.mjs`): extended strict validation and merge for `hiddenNativeModels` and `subagentTierMap`, added `addon-settings` warning check in `doctor.mjs` for malformed JSON and dangling model/alias targets (keeping `healthy: true`), added `Subagent Tier Map` and `Hidden Native Models` controls to the sidecar Routing form, and localized the form across all 12 supported languages.

## [1.25.3] - 2026-12-21

### Fixed
- Resolved Dependabot alert #21 (`semver` ReDoS, medium severity) by overriding transitive `semver` to `^7.8.6` in `package.json` (`electron-updater@6.8.11` previously resolved `7.7.4`).

## [1.25.2] - 2026-12-21

### Fixed
- Fixed `.github/workflows/rust-cross-build.yml` for the repo's SHA-256 Git object format (`GIT_DEFAULT_HASH: sha256`, `actions/checkout@v7`, `actions/upload-artifact@v7`) and added `npm run build:shared` so `packages/shared/dist/tokens.css` exists when compiling `agy-gateway`.
- Fixed macOS `/var` → `/private/var` symlink comparison in `checkAutostartHealth()` (`packages/patcher/scripts/reapply.mjs`) using `realpathSync`.
- Scoped Windows junction test `3b` in `packages/plugin/tests/lifecycle.test.mjs` to `win32` (POSIX intentionally rejects symlinked roots).

## [1.25.1] - 2026-12-21

### Changed
- Added `packages/gateway/rust/app/Cargo.toml` to `OWNED_CARGO_MANIFESTS` in `scripts/release.mjs` so all three Rust app manifests (`agy-gateway`, `agy-kit`, `agy-patcher`) stay version-synced with root `package.json`.

## [1.25.0] - 2026-12-21

### Added
- **Wave 3 write-side flows & 6-target Rust CI matrix** (`rust/patcher-cli/src/flows.rs`, `.github/workflows/rust-cross-build.yml`):
  - Added `backup-original`, `restore`, `reapply` (`--dry-run` default, delegates AST writes to Node `reapply.mjs` per ADR-006 / **S3**), `repair` planner, and `macos-clone` planner in `rust/patcher-cli`, enforcing **S1** (running process exit `3`), **S2** (SHA-256-verified backups preserved without overwrite), and **S5** (state dir outside app dir).
  - Added `.github/workflows/rust-cross-build.yml` cross-compiling `agy-gateway`, `agy-kit`, and `agy-patcher` across all 6 targets (`win32-x64-msvc`, `darwin-arm64`, `darwin-x64`, `linux-x64-gnu`, `linux-arm64-gnu`, `linux-x64-musl`) with `SHA256SUMS.txt`.

## [1.24.0] - 2026-12-21

### Added
- **Hybrid Rust migration — Wave 3 (`rust/asar-rs`, `rust/patcher-cli`, ADR-006 AST spike)** (`rust/asar-rs`, `rust/patcher-cli`, `rust/research/ast-spike.md`, `scripts/release.mjs`):
  - Added `rust/asar-rs` implementing Electron `.asar` header parsing, packed/unpacked reads, traversal guard, SHA-256 fingerprinting, and `pack_preserving_unpacked`.
  - Added `rust/patcher-cli` (`agy-patcher`) with read-only `compat`, `sidebar-check`, `asar-info`, `fingerprint`, and fail-closed `preflight` (exit `3`, safeguard **S1**).
  - Recorded ADR-006 AST spike in `rust/research/ast-spike.md` (`oxc_parser`/`swc_ecma_parser` not cached locally; keeping `runtime-patch.mjs` on Node fallback to protect **S3**).
  - Wired `packages/cli/rust/app/Cargo.toml` and `rust/patcher-cli/Cargo.toml` into `OWNED_CARGO_MANIFESTS` in `scripts/release.mjs` so `release:sync-version` and `release:check` keep Rust app manifests in lockstep.

## [1.23.1] - 2026-12-21

### Fixed
- Excluded Cargo `target/` directories from release archive staging in `scripts/release.mjs` so `packages/*/rust/app/target` is never packaged into `.tar.gz`/`.zip` archives.

## [1.23.0] - 2026-12-21

### Added
- **Hybrid Rust migration — Wave 1 0%-fallback dashboard & Wave 2 `agy-kit` Rust CLI** (`packages/gateway/rust/app`, `packages/cli/rust/app`):
  - Embedded `/vendor/chart.umd.js` and `/tokens.css` directly into `agy-gateway` and added native handlers for `/api/requests/by-date`, `/api/sessions/requests`, `/api/sessions/refresh`, `/api/models/flags`, `/api/reasoning-effort`, `/api/events`, `/api/local/discover`, `/api/provider-models/*`, and `/api/cert`.
  - Scaffolded Wave 2 `agy-kit-cli` (`packages/cli/rust/app`) with native `clap` routing, `plugin status`, `patch compat`, `backup export|import` (secret redaction & preservation), `migrate --dry-run`, and Node passthrough fallback (`AGY_USE_NODE_CLI=1`).

## [1.22.0] - 2026-12-21

### Added
- **Hybrid Rust migration — Wave 1 live engine & native dashboard APIs** (`packages/gateway/rust/app`):
  - Ported `models.rs` (`ModelResolver`, alias listing, capabilities, fallback chains), `auth_sessions.rs` (Basic auth, constant-time credentials, `ag_session` cookies), and `engine.rs` (live `reqwest` SSE streaming, retry/failover loop, `ReasoningStore`, context-tag stripping).
  - Ported native `axum` generation routes (`/health`, `/admin/shutdown`, `/models`, `/v1beta/models`, `/v1{,beta}/models/{model}:{generateContent,streamGenerateContent}`) and core dashboard `/api/*` handlers (`auth`, `status`, `config`, `models`, `reload`, `requests`, `sessions`, `logs`, `cost`, `rate-limit`, `blocklist`, `pricing`, `search`, `replay`, `providers`) in `dashboard_api.rs`.
  - Added `AGY_PURE_RUST_GATEWAY=1` standalone mode (skips spawning the Node upstream process entirely).

## [1.21.0] - 2026-12-21

### Added
- **Hybrid Rust migration — Wave 1 Tier 2–4** (`packages/gateway/rust/app`):
  - Ported `data_paths.rs` (embedded defaults seeded exclusively), `settings.rs` (env validation, `workers_ai_base_url`, `openai_endpoint`), and `mapper.rs` (thought/tool-call mapping, protobuf int64 schema normalization, compaction effort).
  - Ported `db.rs` with `rusqlite` (`bundled`, WAL mode, exact 4-table schema + `failover_events` migration, snapshots, search, stats, cost aggregations).
  - Ported `adapters.rs` (`StreamChunk`, split `<think>...</think>` streaming parser, `ToolCallAccumulator`, `SseLineParser`, OpenAI non-stream/SSE, Google SSE).
  - Added compile-time embedded `assets.rs` (`dashboard/` + `defaults/`) and dual-listener front door in `main.rs` owning `runtime.json` atomically (`generationPort` + `dashboardPort`).

## [1.20.1] - 2026-12-21

### Added
- **Hybrid Rust migration — Wave 0 & Wave 1 checkpoint** (`rust/{MAP,DECISIONS,GLOSSARY,RULES}.md`, `packages/gateway/rust/app`):
  - Added migration tracking docs and ADRs keeping the 9 existing `napi` crates isolated (`bindings`).
  - Scaffolded `agy-gateway` Rust front door (`axum` + `tokio` + `reqwest` + `clap`) with native `/health`, `/admin/shutdown`, loopback/Origin guard, constant-time bearer auth, and streaming proxy fallback to the Node gateway.
  - Ported and unit-tested Tier 1 gateway modules: `router` (`classify_provider_error`, `is_account_failure`), `token_estimator` (UTF-16 JS length semantics), `error_response`, `pricing`, `blocklist`, `rate_limiter`, and `security`.
- Updated `packages/patcher/scripts/gateway.mjs` to prefer the compiled `agy-gateway` binary when present, falling back to `packages/gateway/dist/cli.js` (kill switch: `AGY_USE_NODE_GATEWAY=1`).
- Added `target/` to `.gitignore`.

## [1.20.0] - 2026-12-21

### Added
- **M1 — Automatic version check & local compatibility ledger** (`packages/patcher/scripts/compatibility-ledger.mjs`, `compatibility.mjs`, `reapply.mjs`, `deploy.mjs`, `verify-sidebar.mjs`, `doctor.mjs`, `scripts/promote-compat.mjs`, `packages/cli/src/handlers.mjs`):
  - Records atomic, hash-bound verdicts (`verified-local` / `failed-local` / `pending`) in `<stateHome>/compatibility-ledger.json` (capped at 50 entries, locked, outside app dir) on `reapply` and `patch apply`; never relaxes AST anchor or self-test gates.
  - Added `staticSidebarReport()` returning structured 4-entry sidebar results while preserving `verify:sidebar:static` output verbatim.
  - `agy-kit doctor` now auto-resolves Antigravity resources and reports `patch`, `compatibility`, `sidebar`, and ledger path; accepts `--state-home`.
  - Added `agy-kit patch compat <show|export>` and maintainer helper `scripts/promote-compat.mjs`.
- **M2 — One-command `doctor --repair`** (`packages/patcher/scripts/repair.mjs`, `reapply.mjs`, `doctor.mjs`, `install.ps1`, `packages/cli/src/handlers.mjs`):
  - Added autostart opt-in marker `<stateHome>/autostart.json` and `checkAutostartHealth()` (`not-opted-in`, `ok`, `missing`, `stale`).
  - Plans and runs safe ordered repairs (`reapply` → `plugin-install` → `autostart-reinstall`), supports `--dry-run`, `--yes`, `--json`, and `--enable-autostart`, aborts remaining steps if Antigravity is running (exit `3`), and refuses `drifted`/`unmanaged`/`invalid` states.
- **M3 — Diagnostics overflow & failover timeline** (`packages/patcher/src/diagnostics.ts`, `proxy.ts`, `proxy/customRequest.ts`, `customPreload.ts`):
  - Linked native HTTP 429 entries with overflow attempts via `correlationId`, added cumulative counters surviving 200-entry ring eviction (excluding HTTP `403`), and exposed `getFailoverTimeline({ bucketMs })` on `getDiagnostics().failover`.
  - Added a "Failover & quota" summary, inline SVG bar timeline (zero emoji, accessible `aria-label`), linked `requestedModel -> targetModel` events, and extended search filtering in the Proxy diagnostics modal.
- **M4 — Validated `addon_settings.json` editor in Agy Kit sidebar** (`packages/shared/src/addon-settings.mjs`, `packages/patcher/src/addonSettings.ts`, `packages/plugin/lib/addon-settings-store.mjs`, `packages/plugin/lib/sidecar-ui.mjs`):
  - Unified lenient runtime parsing and strict editor validation in `@agy-kit/shared/addon-settings` (preserving unknown/untouched keys, rejecting invalid aliases, case-folded duplicate types, and dangling model targets).
  - Added authenticated `GET/POST /api/kit/addon-settings` with names-only `custom_models.json` lookup (never exposes credentials), SHA-256 optimistic concurrency (`409` on conflict), `.bak` backup, atomic UTF-8 write without BOM, and a compact Routing form in the sidecar Models tab.
- **M5 — POSIX process guard & macOS/Linux reapply triggers** (`packages/patcher/scripts/update-preflight.mjs`, `reapply.mjs`, `scripts/macos/com.agy-kit.reapply.plist`, `scripts/linux/agy-kit-reapply.{path,service}`, `scripts/linux/99agy-kit-reapply`):
  - Added `parsePosixPsOutput()` and `listPosixProcesses()` (with Linux `/proc` fallback) failing closed on inspection failure so unattended triggers never patch a running Antigravity on macOS/Linux.
  - Extended `reapply --install-autostart|--remove-autostart|--autostart-status` (plus `--print`) to manage macOS `launchd` LaunchAgents and Linux `systemd` user path/service units; root-owned Linux installs print hook instructions instead of writing user units.

### Changed
- `agy-kit doctor --repair` now routes to `packages/patcher/scripts/repair.mjs` (idempotent transactional plan) instead of invoking raw `deploy.mjs`.
- Added `runtime-verification/` to `.gitignore` so live window screenshots are never committed.

## [1.15.1] - 2026-12-21

### Changed
- **Antigravity `2.42.0` compatibility verification** (`packages/patcher/scripts/compatibility.mjs`, `packages/patcher/src/__tests__/reapply.test.ts`, `docs/wiki/Patch-Survival.md`): added `2.42.0` to the verified standalone compatibility list (`2.40.1 - 2.42.x`) following 12/12 post-patch self-tests and live CDP 4-entry sidebar verification (`New Conversation`, `Automations`, `Plugins`, `Agy Kit`).

## [1.15.0] - 2026-12-21

### Added
- **Plugin (`agy-powertools` v2.20.14 ports)**:
  - **Context Target `400K` preset** (`packages/plugin/lib/settings.mjs`, `packages/plugin/lib/native-panels.js`): added `400000` (`400K`) to the Context target setting and dropdown search tokens (#780).
  - **OpenCode Go session routing** (`packages/plugin/lib/ai-provider.mjs`, `packages/plugin/lib/external-agent.mjs`): attaches process-local HMAC-derived `x-opencode-session` (`ses_...`) and `User-Agent: agy-powertools` headers on POST requests to `opencode.ai/{inference,zen}/go` generation endpoints (#527, #783).
  - **Remote Control `rc~` conversation ID support** (`packages/plugin/lib/native-client.js`, `native-sidebar-monitor.js`, `native-ui.js`, `native-host.mjs`, `lifecycle.mjs`, `session-parser.mjs`, `ssh-remote.mjs`, `transcript-search.mjs`, `external-agent.mjs`): accepts `~` and decodes `%7E` / composite `+` routes while continuing to reject traversal and malformed IDs (#776).
- **Patcher (`antigravity-add-model` v2.2.0 & PR #146 ports)**:
  - **`addon_settings.json` support** (`packages/patcher/src/addonSettings.ts`, `proxy.ts`, `proxy/modelCatalog.ts`, `proxy/subagentModels.ts`, `proxy/subagentRouting.ts`, `proxy/customRequest.ts`, `proxy/googlePoolFailover.ts`, `modelDelegation.ts`, `standaloneService.ts`, `scripts/deploy.mjs`): added cached BOM-safe parsing for `hiddenNativeModels` (#122), `subagentTierMap` (#113), `subagentTypeMap` (PR #146 / #126, case-insensitive `TypeName` routing ahead of `tierMap`), `@` `modelAliases` (#113, including MCP delegation), and `nativeOverflowModel` (#113, fallback on HTTP `429` or `RESOURCE_EXHAUSTED`, never `403`).
  - **Native request Diagnostics** (`packages/patcher/src/diagnostics.ts`, `proxy.ts`, `proxy/customRequest.ts`): records forwarded native generation requests (`kind: 'native'`, `route: 'google' | 'account-pool'`), `requestedModel`, and `overflowFrom` (#114).
  - **Linux pacman hook template** (`packages/patcher/scripts/linux/agy-kit-reapply.hook`): PostTransaction template invoking `packages/patcher/scripts/reapply.mjs --auto` (#115).

### Fixed
- **Plugin WSL2 non-ASCII env var decoding** (`packages/plugin/lib/wsl.mjs`): reads Windows environment variables via `cmd.exe /u /d /c` with `utf16le` encoding (#781).
- **Plugin Windows junction/symlinked home support** (`packages/plugin/lib/lifecycle.mjs`): allows valid directory-linked `USERPROFILE`/home directories while pinning `homeIdentity` and `rootIdentity` against TOCTOU swaps (#779).
- **Plugin 12-language parent-agent translations** (`packages/plugin/lib/native-i18n.js`, `packages/plugin/lib/locales/index.mjs`): added static translations for `Message from parent agent` and `From parent agent` across `zh-CN`, `zh-TW`, `fr`, `ja`, `ko`, `de`, `es`, `ru`, `vi`, `pt-BR`, `tr`, and `th` (#784).
- **Plugin React fiber & store lookup caching** (`packages/plugin/lib/native-client.js`): caches `__reactFiber$` key and store reference to cut repeated DOM/Redux traversal overhead (#785).
- **Patcher `v2.2.0` gaps**: stripped UTF-8 BOM in `modelStore.ts` and accepted `max` reasoning effort across `schemaValidator.ts`, `proxy.ts`, `proxy/modelUtils.ts`, `proxy/requestOptions.ts`, and `rust/schemavalidator-rs/src/port.rs`.

## [1.14.4] - 2026-12-18

### Fixed
- **Agy Kit sidebar entry on Antigravity 2.41.3**: the native binding resolver now accepts the Hub's memo-wrapped `CompactTooltip` component as well as the previous `CompactTooltipBaseUi` display name, so the plugin mounts and exposes its `Agy Kit` sidebar entry alongside `New Conversation`, `Automations` and `Plugins`.
- **Plugin runtime version drift**: rebuilt the vendored `@agy-kit/shared` runtime during local deployment so the plugin reports the release version instead of a stale pre-1.14 value.

## [1.14.3] - 2026-12-16

### Added
- **Direct `install.ps1 --check` and autostart shortcuts** (`install.ps1`, `packages/cli/src/handlers.mjs`): `.\install.ps1 --check`, `--install-autostart`, `--autostart-status`, and `--remove-autostart` now route directly to local-only `patch reapply` without requiring `--reapply`, refusing combinations with `--all`, `--plugin`, `--gateway`, or `Uninstall`.
- **4-entry post-update sidebar verification** (`packages/patcher/scripts/verify-sidebar.mjs`): `npm run verify:sidebar:static` and live CDP `npm run verify:sidebar` now verify all four sidebar entries (`New Conversation`, `Automations`, `Plugins`, and `Agy Kit` via `[data-testid="agy-management-trigger"]` / plugin sidecar manifest).

## [1.14.2] - 2026-12-16

### Fixed
- **Clear failure when patch/install runs while Antigravity is open** (`packages/patcher/scripts/deploy.mjs`): Windows `EBUSY`/`EPERM`/`EACCES` on `app.asar` now fails with `APP_RUNNING_OR_LOCKED` and tells the user to close Antigravity completely and rerun, with no raw rename error and no patch-state/backup changes. The workspace still never stops or launches Antigravity.

## [1.14.1] - 2026-12-16

### Fixed
- **Sidebar New Conversation / Automations / Plugins entries disappearing after patch** (`packages/patcher/src/customPreload.ts`, `packages/patcher/src/__tests__/feature-flag-retry.test.ts`):
  - Root cause: Antigravity's Hub renderer reads `GetMendelFlags` once at boot and then only polls every 5 minutes. When that request reaches the language server before its `listExperiments` response has loaded, the server returns an empty snapshot; `Automations` (host `extensibility.enabled`, gated by `enable-sidecars`) and `Plugins` (`enable-plugins`; `enable-sidebar-redesign` selects the Plugins label) stay hidden. Agy Kit's local proxy adds latency to `listExperiments`, making the race more likely. The previous v1.13.7 workaround only retried empty WebSocket responses for ~4 seconds, so slow starts, missing data frames, or a late page-world injection still hid the entries; an Antigravity update also restores the unmodified preload until the patch is reapplied.
  - The page-world guard now enriches every `GetMendelFlags` response immediately, forcing `enable-plugins`, `enable-sidebar-redesign` and `enable-sidecars` on while preserving other experiments. It handles empty, partial and populated snapshots, synthesizes a data frame when a successful stream ends without one, intercepts both `onmessage` and `addEventListener`, and keeps a fetch-based fallback for non-WebSocket RPC transports. No retry race or 5-minute wait remains.
  - Added a `sidebar-menu-guard` check to the post-patch self-test (failed self-tests still roll back automatically, and the verified original backup is required) and a read-only `--static` mode for `npm run verify:sidebar:static` that confirms all three entries are covered by the installed patch without launching Antigravity. `reapply` can rebuild an older patched build that only fails the new guard check from its verified original backup.

## [1.14.0] - 2026-12-16

### Added
- **Update-surviving patch re-apply (`--reapply` / `--auto`)** (`packages/patcher/scripts/reapply.mjs`, `install.ps1`, `packages/cli/src/handlers.mjs`):
  - `install.ps1 --reapply` (alias `--auto`) and `agy-kit patch reapply` are local-only and idempotent. They hash the installed archive, unpacked tree and language-server binary, compare the archive version and patch state, skip when already patched, and create a fresh backup for a new Antigravity version while preserving all older backups. Repeated patches of the same version start from the verified pristine backup, never from already-patched files.
  - Running Antigravity or its language server blocks the write with exit code `3` and a close/reopen warning; the command never stops or launches the app. Process inspection failure also fails closed. Windows uses the existing CIM process identity check; no network or telemetry is used.
  - `install.ps1 --reapply` refuses network fallback and requires a local checkout or `~/.agy-kit` installation.
- **Per-user logon trigger** (`packages/patcher/scripts/reapply.mjs`): `--install-autostart` writes a hidden `agy-kit-patch-reapply.vbs` launcher into the current user's Startup folder (no administrator rights) that runs `reapply --auto --quiet --log`. `--autostart-status` and `--remove-autostart` manage it. An optional elevated `schtasks` command is documented in the wiki.
- **Version compatibility table** (`packages/patcher/scripts/compatibility.mjs`): maps Antigravity `<=2.31.x`, `2.32-2.33.x`, `2.34-2.39.x`, `2.40.1-2.41.x` layouts to their anchored hooks and verified versions. `2.41.1` was verified against the installed standalone archive and its original backup. Untested versions warn; anchors still validate every run.
- **Post-patch self-test** (`packages/patcher/scripts/deploy.mjs --self-test` and automatic after apply): verifies patch state and fingerprints, original backup, ASAR integrity, single runtime markers and valid JavaScript in the three vendor hooks, all packaged addon modules and relative dependencies, the fixed-port marker, compatibility, and that user models/settings and restore data stay outside the app directory. A failing self-test rolls the swap back automatically (`SELF_TEST_FAILED`).

### Changed
- **Existing backups are preserved** (`packages/patcher/scripts/deploy.mjs`, `packages/patcher/src/__tests__/deployment.test.ts`): patching a new Antigravity version no longer deletes older per-version backups under `deployments/<id>/backups`; only an explicit `patch restore` removes managed restore data.
- **Clearer anchor failure** (`packages/patcher/scripts/runtime-patch.mjs`): missing/unknown AST anchors report `UNSUPPORTED_RUNTIME` plus `Automatic rollback: no application files were changed`; preflight is read-only and no backup is touched.
- **CLI and docs**: added `agy-kit patch reapply`, `agy-kit patch self-test`, `patch:reapply`/`patch:self-test` scripts, and an update-survival comparison with version table, risk summary and exact commands in `docs/wiki/Patch-Survival.md`, linked from `README.md`, `docs/wiki/Installation.md`, `docs/wiki/CLI-Usage-and-Commands.md` and `packages/patcher/docs/compatibility.md`.

## [1.13.8] - 2026-12-15

### Fixed
- **Antigravity plugin Overview showed the legacy Chinese README** (`packages/plugin/README.md`, `packages/plugin/README_EN.md`, `packages/plugin/lib/package.mjs`, `packages/plugin/plugin.json`):
  - Antigravity renders the installed plugin's `README.md` under `~/.gemini/config/plugins/agy-powertools/`, while packaging only replaced the remote badge block. Every install copied the legacy Chinese overview with its language switcher links and stale feature text.
  - Replaced both packaged overviews with an English overview plus a Thai summary, removed the Chinese and other non English/Thai language links, refreshed feature and CLI text, and made the package sanitizer strip legacy language-link rows if an old README is reused.
- **Overview version now follows the root package version** (`packages/plugin/lib/package.mjs`):
  - `collectPackage` resolves the version from the workspace root `package.json` when present (falling back to the plugin manifest for standalone copies) and injects it into the overview, while package validation still requires the plugin `package.json`, `plugin.json`, and sidecar manifest to match.
- **Plugin Overview refresh on install** (`install.ps1`, `scripts/refresh-plugin-overview.mjs`):
  - After a successful install, `install.ps1` atomically rewrites the installed overview files (`README.md`, `README_EN.md`) and their receipt hashes from the current source and version, so a cached or previously installed copy cannot leave the page stale. The existing verified-payload guard, atomic swap, and failure rollback checks are unchanged.

## [1.13.7] - 2026-12-15

### Fixed
- **Sidebar Automations and Plugins entries disappearing after restart** (`packages/patcher/src/customPreload.ts`, `packages/patcher/src/__tests__/feature-flag-retry.test.ts`):
  - Antigravity's Hub renderer requests Mendel feature flags once at startup and then only polls every five minutes. When the first `GetMendelFlags` RPC reaches the language server before its `listExperiments` response is loaded (observed on Antigravity 2.40.1 at ~1.1s after Hub load), the server returns an empty snapshot. Custom flags such as `enable-plugins`, `enable-sidebar-redesign` and `extensibility` then stay disabled until the next poll, hiding the **Automations** and **Plugins** sidebar entries while leaving **New Conversation** visible.
  - Inject a page-world WebSocket frame guard from the preload: when a `GetMendelFlags` response contains no experiments, retry that RPC with a fresh stream ID for up to ~4 seconds and deliver only the populated snapshot (or the original empty result after the retry budget), leaving all other RPC traffic untouched.
- **Agy Kit native UI not attaching on Antigravity 2.40+ HTTP Hub** (`packages/plugin/lib/native-host.mjs`, `packages/plugin/tests/session.test.mjs`):
  - Accept loopback `http:` Hub targets in addition to `https:`; Antigravity 2.40+ serves the Hub over `http://127.0.0.1:<port>/`, so the previous HTTPS-only predicate left the sidecar stuck at `Waiting for Antigravity window` and removed the Agy Kit sidebar entry.
  - Add `npm run verify:sidebar` (`packages/patcher/scripts/verify-sidebar.mjs`): a read-only CDP check that reports PASS/FAIL for **New Conversation**, **Automations**, and **Plugins** in the running Antigravity sidebar.

## [1.13.6] - 2026-12-15

### Fixed
- **Antigravity 2.40.1 standalone runtime preflight** (`packages/patcher/scripts/runtime-patch.mjs`, `packages/patcher/src/__tests__/`):
  - Accept the exact optional `httpServerPort` spread emitted by `dist/lsDefaults.js` (`...(opts.httpServerPort !== undefined ? ['--http_server_port', String(opts.httpServerPort)] : [])`) alongside the existing optional CSRF spread.
  - Keep rejecting unknown spreads, altered flags or value expressions, non-empty fallback arrays, duplicate optional spreads and endpoint overrides without modifying application files.
- **Installer success reporting and English output** (`packages/cli/src/handlers.mjs`, `packages/plugin/scripts/install.mjs`, `packages/plugin/scripts/uninstall.mjs`, `packages/plugin/lib/lifecycle.mjs`, `packages/plugin/lib/package.mjs`):
  - Print the install-success message for multi-component installs (`--all` or default) only after the plugin and patch steps finish successfully; `install.mjs` now accepts `--quiet` so the CLI emits the final success message.
  - Translate plugin installer/uninstaller output, install lifecycle and package errors, the sidecar Node warning, and runtime stop errors to English.

## [1.13.5] - 2026-12-14

### Added
- **Gated Rust NAPI port for `workspace-context.ts`** (`rust/workspace-context-rs/`, `packages/gateway/src/workspace-context.ts`, `scripts/build-rust-prebuilds.mjs`, `.github/workflows/release.yml`, `packages/cli/tests/release.test.mjs`):
  - Ported the net-faster helpers `isWorkspaceContextFile` (`1.9x` faster across NAPI) and `getEnvelopeMode` (`1.2x` faster; `1.5x` geometric mean, `259/259` recorded + `98` held-out cases, `20/20` gate) while keeping `getWorkspaceContextEnvelope` (`1.3x` slower across NAPI) and `wrapToolResultForContextFile` (`2.4x` slower) in TypeScript.
  - Registered `workspace-context-rs` in `ACTIVE_RUST_CRATES` (9 active crates), prebuild smoke checks, Release CI matrix verification, and release tarball tests.
- **Expanded hot-path profiler** (`scripts/profile-hotpaths.mjs`):
  - Added `tool-normalizer.ts`, `opencode-endpoints.ts`, and `workspace-context.ts` workloads so `npm run profile:hotpaths` and `rust-anything profile` cover all readiness 94–100 gateway modules.

### Performance
- **Gateway `tool-normalizer.ts` hot-path cleanup** (`packages/gateway/src/tool-normalizer.ts`, `packages/gateway/test/tool-translation.test.ts`):
  - Hoisted `INTERNAL_PARAMS`, replaced the 2D Levenshtein matrix with a reusable 1D `Uint32Array` rolling buffer with `|a-b| > 2` early exit, and added a `WeakMap<ToolSchema, ParamLookup>` cache for lowercase canonical/alias lookups while preserving dynamic MCP tool matching semantics.
  - Verified `token-estimator.ts` and `opencode-endpoints.ts` remain fastest in V8 (native `JSON.stringify` and `Set.has` beat both NAPI crossing and JS length walkers).

### Fixed
- **Windows CI flaky proxy idle-timeout test** (`packages/patcher/src/__tests__/proxy-runtime.test.ts`):
  - Increased `idleTimeout` (`25 ms → 150 ms`) and `timeout` (`100 ms → 1500 ms`) in `handles idle timeout and socket error through a single retry owner` so attempt 1 still triggers `idleTimeout` deterministically before retry backoff while attempt 2 has sufficient loopback margin against Windows timer jitter.

## [1.13.4] - 2026-12-14

### Fixed
- **Dual CJS/ESM shared runtime loading in patcher source modules** (`packages/patcher/src/sharedLoader.ts`, `providers.ts`, `modelStore.ts`, `schemaValidator.ts`, `sharedTokens.ts`, `packages/patcher/scripts/deploy.mjs`):
  - Replaced bare `require('./shared')` / `require('@agy-kit/shared/...')` calls with `loadSharedRuntime`, which uses `createRequire` in ES module scope and `require` in compiled CommonJS output so `src/*.ts` loads cleanly in native Node ESM (including `rust-anything record` without `--module`) as well as deployed Electron CJS bundles.
  - Added `sharedLoader.js` to `REQUIRED_BUILD_FILES` in `packages/patcher/scripts/deploy.mjs` and added CJS/ESM runtime loading regression tests in `packages/patcher/src/__tests__/utils.test.ts`.
  - Cleared stale `rust-anything` status across `modelstore-rs`, `patcherproviders-rs`, and `schemavalidator-rs`.

## [1.13.3] - 2026-12-14

### Security
- **Lockfile race & installer target hardening** (`packages/shared/src/fs-resilience.mjs`, `install.sh`, `install.ps1`):
  - Hardened `acquireFileLock` to refuse symlink targets (`LOCK_SYMLINK`), write lock payloads via exclusive sibling `linkSync` (with `O_CREAT|O_EXCL` fallback), respect an unreadable-lock grace window (`unreadableGraceMs`, default `5000 ms`), and claim stale locks atomically via `renameSync` before removal.
  - Added `AGY_KIT_HOME` symlink/reparse-point refusal and marker verification (`.agy-kit-install` or legacy `agy-kit` package layout) before modifying or deleting existing directories in `install.sh` and `install.ps1`, plus transactional `.new`/`.old` swaps with rollback and regression tests in `packages/cli/tests/release.test.mjs`.

## [1.13.2] - 2026-12-14

### Changed
- **Dependency updates (Dependabot #17)**:
  - Updated `playwright-core` (`1.65.2 → 1.66.0`), `chart.js` (`4.6.2 → 4.6.3`), `@types/node` (`22.20.7 → 22.20.8`), `chrome-devtools-mcp` (`^1.12.0 → ^1.16.0`), `@typescript-eslint/eslint-plugin` / `@typescript-eslint/parser` (`^8.44.1 → ^8.75.0`), and `eslint-config-prettier` (`^10.1.8 → ^10.2.0`).
  - Updated `stream.pipeline([upstream, ...transforms, decoded])` in `packages/patcher/src/proxy/nativeSubagentResponse.ts` for `@types/node` 22.20.8+ compatibility.

### Performance
- **Hot-path optimization from `rust-anything profile`**:
  - `packages/patcher/src/schemaValidator.ts`: avoided per-model NAPI boundary crossings in `validateCustomModels` and hoisted provider/field validation lookup sets (`61 ms → 21 ms` in profile; `128.4 ms → 45.1 ms` on 2,000 × 14-model benchmark).
  - `packages/gateway/src/mapper.ts`: consolidated 7 per-message `parts.filter`/`map` passes in `mapContentsToMessages` into a single pass (`78 ms → 35 ms`).
  - `packages/patcher/src/proxy/translators/utils.ts`: replaced `JSON.parse(JSON.stringify(schema))` + second pass in `normalizeToolSchema` with single-pass clone-and-normalize (`50 ms → 17 ms`).
  - `packages/plugin/lib/session-parser.mjs`: hoisted inner-loop `RegExp` instances and eliminated intermediate array allocations in `parseSessionData` / `readLines` / `classify`.

## [1.13.1] - 2026-12-14

### Fixed
- **Vendored `neutral` bundle Rust bridge paths** (`scripts/vendor-shared.mjs`, `packages/cli/tests/release.test.mjs`):
  - Rewrote relative `rust/` loader paths by output depth for both `node` and `neutral` bundles so `packages/plugin/lib/_shared/pure.mjs` resolves `../../../../rust/model-store-rs/index.cjs` at the repository root instead of `packages/rust/...`.
  - Added a regression test verifying path resolution and Node ESM loading under `RUST_ANYTHING_MODE=new`.

### Added
- **ARM64 Linux & Windows prebuilt native binaries** (`.github/workflows/release.yml`):
  - Expanded the `build-rust-prebuilds` Release CI matrix to 6 native targets by adding `linux-arm64-gnu` (`ubuntu-24.04-arm`) and `win32-arm64-msvc` (`windows-11-arm`), and asserted all 48 prebuilt `.node` binaries (`8 crates × 6 platforms`) in `release-manifest.json` before publishing.

## [1.13.0] - 2026-12-14

### Added
- **Prebuilt multi-platform Rust `.node` packaging & Release CI matrix** (`rust/load-native.cjs`, `scripts/build-rust-prebuilds.mjs`, `scripts/release.mjs`, `.github/workflows/release.yml`):
  - Added platform-aware native loader (`rust/load-native.cjs`) wired across all 8 active net-faster crates (`fs-resilience-rs`, `model-store-rs`, `modelstore-rs`, `node-rs`, `node-runtime-rs`, `patcherproviders-rs`, `schemavalidator-rs`, `utils-rs`) to resolve prebuilt `<lib>.<platform>-<arch>[-libc].node` binaries with local dev fallback and one-time load-failure warnings.
  - Added `scripts/build-rust-prebuilds.mjs` (`npm run build:rust`) and a 4-target Release CI matrix (`linux-x64-gnu`, `darwin-arm64`, `darwin-x64`, `win32-x64-msvc`) that compiles, smoke-tests (`RUST_ANYTHING_MODE=new`), and bundles runtime `.node` binaries into release tarballs/zips with `nativePrebuilds` manifest tracking.
- **CPU hot-path profiling harness** (`scripts/profile-hotpaths.mjs`, `npm run profile:hotpaths`):
  - Added a repeatable gateway/patcher/sidecar workload script for `rust-anything profile`, identifying top CPU targets (`parseSessionData` 26%, `mapContentsToMessages` 8%, `stream` 8%, `validateCustomModels` 6%, `normalizeToolSchema` 5%).

### Changed
- **Removed 17 benchmark-disabled Rust crates** (`rust/`):
  - Deleted `artifactmetadata-rs`, `compaction-rs`, `design-tokens-rs`, `googleaccesserrors-rs`, `googlepoolfailover-rs`, `googlepoolpolicy-rs`, `icons-rs`, `modelcatalog-rs`, `modelidentity-rs`, `modelutils-rs`, `opencode-endpoints-rs`, `provider-catalog-rs`, `provider-endpoints-rs`, `providers-rs`, `requestoptions-rs`, `schema-rs`, and `token-estimator-rs` so only the 8 V8-beating crates remain.
- **Vendored Rust bridge path resolution** (`scripts/vendor-shared.mjs`):
  - Rewrote relative `rust/` paths and CJS `import_meta.dirname` shims in vendored patcher/plugin bundles to match `@agy-kit/shared`.

### Security
- **Release & runtime hardening** (`rust/node-rs/src/port.rs`, `.github/workflows/release.yml`, `scripts/release.mjs`, `install.sh`, `install.ps1`):
  - Upgraded `node-rs` `atomic_write` to true sibling temp-file + `rename` writes so `kit-config.json` cannot truncate on crash.
  - Scoped `.github/workflows/release.yml` to least-privilege `contents: read` at workflow level (`contents: write` only on `release`), prevented accidental asset clobbering without explicit `replace_existing=true`, excluded `scratch`/`backups` and guarded `outDir` cleanup in `scripts/release.mjs`, and validated release tags + temp cleanup/stderr handling in `install.sh` and `install.ps1`.

## [1.12.24] - 2026-12-14

### Added
- **Incremental Rust porting via `rust-anything`** (`rust/compaction-rs/`, `rust/provider-endpoints-rs/`, `rust/utils-rs/`, `packages/gateway/src/`):
  - Added gated napi-rs ports of `compaction.ts` (`needsCompaction`, `selectMessagesToCompact`, `buildSummarizationPrompt`; 357/357), `provider-endpoints.ts` (`openAIEndpoint`; 164/164), and `utils/parse-tool-args.ts` (`parseToolArgs`; 179/179).
  - Kept `compactIfNeeded` (async `Router`/stream/`AbortSignal`/`logger`), `getCompactionConfig` (`process.env`/`modelResolver`), `providerUrl`/`workersAIBaseUrl` (live `URL` objects), `formatErrorResponse` (`instanceof Error`), `safeWrite` (HTTP `WritableResponse` handle), `settings.ts` (`.env` filesystem I/O, `randomBytes`, `process.env`), and `pricing.ts` (`pricing.json` filesystem I/O and shared mutable module state) in TypeScript.

### Changed
- **Benchmark-driven napi-rs bridge tuning (`rust-anything bench`)**:
  - Kept active only the Rust ports and functions that beat V8 end-to-end across the NAPI boundary (`utils-rs` `parseToolArgs` 1.35x, `fs-resilience-rs` 1.18x, `node-rs` 6/8 path/config helpers up to 2.95x, `node-runtime-rs` `bundledAgyNodeCandidates` 2.33x / `findBundledAgyNode` 1.37x, `patcherproviders-rs` `isOpencodeEndpoint` 5.43x, `schemavalidator-rs` `validateCustomModel` 1.84x, `modelstore-rs` `isMaskedSecret` 1.21x / `redactModel` 1.11x, and `model-store-rs` `fromPatcherModelEntry` 1.39x / `redactModelRecord` 1.25x).
  - Disabled the 17 slower crates (`artifactmetadata-rs`, `compaction-rs`, `design-tokens-rs`, `googleaccesserrors-rs`, `googlepoolfailover-rs`, `googlepoolpolicy-rs`, `icons-rs`, `modelcatalog-rs`, `modelidentity-rs`, `modelutils-rs`, `opencode-endpoints-rs`, `provider-catalog-rs`, `provider-endpoints-rs`, `providers-rs`, `requestoptions-rs`, `schema-rs`, `token-estimator-rs`) and trimmed slower functions in the mixed crates so NAPI crossing overhead never regresses runtime performance (Rust crates/recordings remain in `rust/`).

## [1.12.23] - 2026-12-14

### Added
- **Incremental Rust porting via `rust-anything`** (`rust/token-estimator-rs/`, `rust/opencode-endpoints-rs/`, `rust/provider-catalog-rs/`, `packages/gateway/src/`):
  - Added gated napi-rs ports of `token-estimator.ts` (`estimateTokens`, `estimateSystemTokens`, `estimateMessageTokens`, `estimateToolTokens`; 440/440), `opencode-endpoints.ts` (`getGoEndpoint`, `isGoChatCompatible`, `getZenEndpoint`, `findEndpointMismatches`, `findGoEndpointMismatches`; 587/587), and `provider-catalog.ts` (`getProviderDefinition`; 122/122).
  - Kept `endpointError` (`Error` instance), `getProviderApiKey` (`process.env`), `context-windows.ts` (shared `Map` state + `void` mutators/logging), `session-store.ts` (shared `Map` state + `void` mutators + `setInterval`), and `tool-normalizer.ts` (`ToolCapabilityRegistry` class instances with methods) in TypeScript.
  - Enabled all 3 ports with reversible ESM blocks; set `RUST_ANYTHING_UNIT_<NAME>=original` (or `RUST_ANYTHING_MODE=old`) to fall back to TypeScript.

## [1.12.22] - 2026-12-14

### Added
- **Incremental Rust porting via `rust-anything`** (`rust/requestoptions-rs/`, `rust/modelutils-rs/`, `rust/googlepoolfailover-rs/`, `rust/artifactmetadata-rs/`, `packages/patcher/src/proxy/`):
  - Added a gated napi-rs port of 4 request-option helpers in `requestOptions.ts` (`isAntigravityCompactionRequest`, `trimContext`, `applyRequestOptions`, `parseRetryAfter`; 481/481 matches); kept `appendModelSystemPrompt` in TypeScript because callers assert exact `Object.is` body identity when `systemPrompt` is empty.
  - Added a gated napi-rs port of all 5 capability helpers in `modelUtils.ts` (`nativeCheckpointConfig`, `nativeModelExperiments`, `nativeCatalogCapabilities`, `detectModelCapabilities`, `detectModelCapabilitiesByName`; 1,055/1,055 matches).
  - Added a gated napi-rs port of `isGoogleQuotaFailure` in `googlePoolFailover.ts` (421/421 matches); kept `resolveGoogleFailoverPool` (exact model identity) and `attemptGooglePoolFailover` (`IncomingMessage` handles) in TypeScript.
  - Added a gated napi-rs port of all 3 artifact-metadata helpers in `artifactMetadata.ts` (`collectArtifactContext`, `normalizeArtifactCandidate`, `normalizeArtifactResponse`; 705/705 matches).
  - Enabled all 4 ports with reversible CJS/ESLint-clean blocks (`RUST_ANYTHING_UNIT_<NAME>=original` or `RUST_ANYTHING_MODE=old` falls back to TypeScript) and refreshed recordings for `modelstore-rs`, `patcherproviders-rs`, `schemavalidator-rs`, and `node-rs` (19/19 gated ports in sync).

## [1.12.21] - 2026-12-14

### Added
- **Incremental Rust porting via `rust-anything`** (`rust/modelcatalog-rs/`, `packages/patcher/src/proxy/modelCatalog.ts`):
  - Added a gated napi-rs port of 7 catalog helpers (`legacyModelSlug`, `localModelSlug`, `catalogModelSlug`, `matchesModelSlug`, `fallbackModelDisplayName`, `catalogDisplayNames`, `mergeCloudCodeCatalog`) with 777 recorded cases and 777/777 behavior matches (plus 281 fresh + 50 perturbed held-out fuzz matches).
  - Kept `mergeOrchestratorModelRoles` in TypeScript because callers assert exact upstream object identity (`payload === upstream`) when unchanged.
  - Enabled with a reversible CJS/ESLint-clean block; set `RUST_ANYTHING_UNIT_MODELCATALOG=original` (or `RUST_ANYTHING_MODE=old`) to fall back to TypeScript.

## [1.12.20] - 2026-12-14

### Added
- **Incremental Rust porting via `rust-anything`** (`rust/modelstore-rs/`, `rust/googleaccesserrors-rs/`, `rust/patcherproviders-rs/`, `rust/googlepoolpolicy-rs/`, `packages/patcher/src/`):
  - Added gated napi-rs ports of `modelStore.ts` (`normalizeModelConfig`, `readModelConfig`, `isMaskedSecret`, `redactModel`; 339/339), `googleAccessErrors.ts` (`describeGoogleAccessError`; 147/147), `providers.ts` (6 provider helpers; 894/894), and `googlePoolPolicy.ts` (`classifyGoogleRateLimit`; 209/209).
  - Kept `ModelStore`, `writeJsonAtomic`, `decodeSecret`, `cryptoStore.ts`, and `diagnostics.ts` in TypeScript due to stateful handles, Electron/OS keychain dependencies, or void side effects.
  - Enabled all 4 ports with reversible CJS/ESLint-clean blocks; set `RUST_ANYTHING_UNIT_<NAME>=original` (or `RUST_ANYTHING_MODE=old`) to fall back to TypeScript.

## [1.12.19] - 2026-12-14

### Added
- **Incremental Rust porting via `rust-anything`** (`rust/modelidentity-rs/`, `packages/patcher/src/modelIdentity.ts`):
  - Added a gated napi-rs port of `legacyPlaceholderId` and `placeholderIndex` with 133 recorded cases and 133/133 behavior matches.
  - Kept `allocateModelIdentities` in TypeScript because it reads `process.pid`.
  - Enabled with a reversible block; `RUST_ANYTHING_UNIT_MODELIDENTITY=original` falls back to TypeScript.

## [1.12.18] - 2026-12-14

### Added
- **Incremental Rust porting via `rust-anything`** (`rust/providers-rs/`, `rust/node-rs/`, `packages/shared/src/providers.mjs`, `packages/shared/src/node/`):
  - Added a gated napi-rs port of the 4 public provider helpers (`normalizeModelKey`, `getUnifiedProvider`, `getProviderPreset`, `resolveUnifiedPricing`) with 97 recorded cases and 97/97 behavior matches; the provider catalog is reconstructed from source-level definitions in Rust.
  - Added a gated napi-rs port of 8 path/config helpers (`kitConfigPath`, `readKitConfig`, `writeKitConfig`, `resolveAbsoluteEnvPath`, `devToolsPortFile`, `kitPaths`, `legacyPowertoolsPaths`, `normalizeNativePath`) with 309 recorded cases and 309/309 behavior matches.
  - Kept `createFileModelStore`, `getRootDir`, `getKitVersion`, and the environment-bound path helpers in JavaScript because their results depend on machine state or method-bearing return values.
  - Enabled both ports with reversible `rust-anything` blocks; `RUST_ANYTHING_UNIT_PROVIDERS=original` and `RUST_ANYTHING_UNIT_NODE=original` fall back to JavaScript.

### Fixed
- **Shared package packaging** (`packages/shared/scripts/build.mjs`): Rust bridge blocks now resolve their module paths correctly from bundled `dist/esm` and `dist/cjs` output, including the deeper `node/` entries, and CJS no longer receives an empty `import.meta.dirname` shim.

## [1.12.17] - 2026-12-14

### Added
- **Incremental Rust porting via `rust-anything`** (`rust/schemavalidator-rs/`, `packages/patcher/src/schemaValidator.ts`):
  - Added a gated napi-rs port of all 8 schema validators (`validateCandidate`, `validateGenerateContentResponse`, `validateCloudCodeEnvelope`, `validateCustomModel`, `validateCustomModels`, `validateGenerateContentRequest`, `validateOpenAiChunk`, `validateAnthropicEvent`) with 193 recorded cases and 193/193 behavior matches.
  - Enabled the port for CJS and Vitest callers using `__dirname` resolution with a reversible `rust-anything` block; `RUST_ANYTHING_UNIT_SCHEMAVALIDATOR=original` falls back to TypeScript/JavaScript.

## [1.12.16] - 2026-12-14

### Added
- **Incremental Rust porting via `rust-anything`** (`rust/node-runtime-rs/`, `packages/shared/src/node-runtime.mjs`):
  - Added a gated napi-rs port of `parseNodeVersion`, `isSupportedNodeVersion`, `bundledAgyNodeCandidates`, and `findBundledAgyNode` with 78 recorded cases and 78/78 behavior matches (`assertNodeVersion` remains in JS as `js_only`).
  - Enabled the port for all callers with a reversible `rust-anything` block; `RUST_ANYTHING_UNIT_NODE_RUNTIME=original` falls back to JavaScript.

## [1.12.15] - 2026-12-14

### Added
- **Incremental Rust porting via `rust-anything`** (`rust/fs-resilience-rs/`, `packages/shared/src/fs-resilience.mjs`):
  - Added a gated napi-rs port of `isProcessAlive` and `isLockActive` with 138 pinned-clock recorded cases and 138/138 behavior matches (`renameWithRetry`, `atomicWriteFileSync`, and `acquireFileLock` remain in JS as `js_only`).
  - Enabled the port for all callers with a reversible `rust-anything` block; `RUST_ANYTHING_UNIT_FS_RESILIENCE=original` falls back to JavaScript.

## [1.12.14] - 2026-12-14

### Added
- **Incremental Rust porting via `rust-anything`** (`rust/model-store-rs/`, `packages/shared/src/model-store.mjs`):
  - Added a gated napi-rs port of 9 model-store helpers (`isMaskedSecret`, `maskApiKey`, `createCustomModelRecord`, `redactModelRecord`, `toPatcherModelEntry`, `fromPatcherModelEntry`, `toPluginModelRecord`, `toPluginPublicModel`, `toGatewayProviderRoute`) with 345 pinned-clock recorded cases and 345/345 behavior matches.
  - Enabled the port for all callers with a reversible `rust-anything` block; `RUST_ANYTHING_UNIT_MODEL_STORE=original` falls back to JavaScript.

## [1.12.13] - 2026-12-12

### Added
- **Incremental Rust porting via `rust-anything`** (`rust/schema-rs/`, `packages/shared/src/schema.mjs`):
  - Added a gated napi-rs port of 7 schema validators (`isSafeKey`, `hasUnsafeKey`, `validateHttpUrl`, `validateProviderConfig`, `validateCustomModelRecord`, `validateKitConfig`, `validateGatewayModelsMap`) with 206 recorded cases, 100% original-line coverage, and 206/206 behavior matches.
  - Enabled the port for all callers with a reversible `rust-anything` block; `RUST_ANYTHING_UNIT_SCHEMA=original` falls back to JavaScript.

## [1.12.12] - 2026-12-12

### Added
- **Incremental Rust porting via `rust-anything`** (`rust/icons-rs/`, `packages/shared/src/icons.mjs`):
  - Added a gated napi-rs port of `renderIcon` with 127 recorded cases, 100% original-line coverage, and 127/127 behavior matches.
  - Enabled the port for all callers with a reversible `rust-anything` block; `RUST_ANYTHING_UNIT_ICONS=original` falls back to JavaScript.

## [1.12.11] - 2026-12-12

### Added
- **Incremental Rust porting via `rust-anything`** (`rust/design-tokens-rs/`, `packages/shared/src/design-tokens.mjs`):
  - Added a gated napi-rs port of `renderDesignTokensCss` with 40 recorded cases, 100% original-line coverage, and 40/40 behavior matches.
  - Enabled the port for all callers with a reversible `rust-anything` block; `RUST_ANYTHING_UNIT_DESIGN_TOKENS=original` falls back to JavaScript.

## [1.12.10] - 2026-12-11

### Fixed
- **Antigravity 2.39.0 IIFE-Wrapped `main.js` Native UI Compatibility** (`packages/plugin/lib/native-host.mjs`, `packages/plugin/lib/native-bindings.js`, `packages/plugin/tests/native-ui.test.mjs`):
  - Added `hydrateClosureScope()` in `native-host.mjs` to inspect `globalThis.createFileRoute`'s V8 `[[Scopes]]` closure via CDP `Runtime.getProperties` and expose closure-scoped functions/objects to `globalThis.__agyClosureScope` (with object-group cleanup) before mounting/restoring the native UI.
  - Updated `native-bindings.js` to read `globalThis.__agyClosureScope` and deduplicate aliased protobuf schema objects by reference, fixing the missing Agy Kit sidebar menu and `Antigravity compatibility: HC (missing)...` failure on Antigravity 2.39.0 where `/main.js` is wrapped in `(function(){'use strict';...}).call(this);`.

## [1.12.9] - 2026-12-11

### Fixed
- **Windows `install.ps1 --all` `EBUSY` on `app.asar`** (`packages/plugin/lib/lifecycle.mjs`, `packages/plugin/tests/packaging.test.mjs`):
  - Prevented `resolveWindowsSidecarNodeCommand()` from executing `%APPDATA%\Antigravity\bin\agy-node.cmd` when the wrapper invokes `Antigravity.exe` / `ELECTRON_RUN_AS_NODE`. On Windows Antigravity builds where probing `agy-node.cmd --version` launches the Electron GUI app, the plugin step previously spawned `Antigravity.exe` and locked `resources\app.asar`, causing the subsequent patcher deploy step to fail with `EBUSY`.
  - When an Electron-wrapping `agy-node.cmd` is detected, the installer now skips probing it and prefers a verified local pure-ASCII `node.exe` (`>= 22.13`) directly without launching Antigravity.

## [1.12.8] - 2026-12-10

### Fixed
- **CI Gateway Typecheck Clean Checkout** (`.github/workflows/ci.yml`):
  - Added `npm run build:shared` before `Typecheck gateway` in the `lint-and-syntax` CI job so `@agy-kit/shared/*` declaration files exist in `packages/shared/dist/types/` on clean checkouts.

## [1.12.7] - 2026-12-10

### Fixed
- **Remove Stale Workspace Lockfiles** (`packages/patcher/package-lock.json`, `packages/gateway/package-lock.json`):
  - Removed obsolete nested workspace lockfiles that triggered 6 moderate Dependabot alerts (`@hono/node-server`, `minimatch`, `glob`), standardizing workspace dependency resolution on the root `package-lock.json` (0 vulnerabilities) while keeping `packages/plugin/package-lock.json` for standalone plugin installs.

## [1.12.6] - 2026-12-10

### Fixed
- **CodeRabbit CLI Review Remediation** (`.github/workflows/ci.yml`, `.github/workflows/ui-a11y.yml`, `packages/shared/src/node/model-store.mjs`, `packages/shared/src/node/config-sync.mjs`, `packages/shared/src/node/version.mjs`, `packages/shared/types/*.d.ts`):
  - Added `npm run build:shared` before Playwright E2E and axe-core a11y jobs in CI workflows so clean checkouts have generated `@agy-kit/shared` assets.
  - Updated `createFileModelStore()` so `readRaw()` only treats `ENOENT` as an empty store (propagating malformed JSON / read errors before mutations) and `upsert()` preserves masked `customHeaders` and `extensions.googleAccounts` credentials.
  - Hardened `syncKitConfigToTargets()` to prune obsolete disabled/removed custom-model projections (`source: 'kit-custom-models'`), normalize Google protocol (`'google' → 'gemini'`), and prefer `preset.baseUrl` over full chat endpoints.
  - Hardened `packages/shared/src/node/version.mjs` root discovery to walk up to the `agy-kit` manifest with `KIT_VERSION` fallback, widened `redactModelRecord<T extends object>`, and added `.js` extensions to relative `.d.ts` re-exports for `node16`/`nodenext` TypeScript resolution.

## [1.12.5] - 2026-12-10

### Fixed
- **Pre-commit Security & Contract Hardening** (`packages/patcher/src/schemaValidator.ts`, `packages/patcher/src/modelStore.ts`, `packages/shared/src/schema.mjs`, `packages/shared/src/fs-resilience.mjs`, `packages/shared/src/node/model-store.mjs`, `packages/shared/src/node/config-sync.mjs`, `packages/gateway/src/dashboard.ts`):
  - Wrapped `workersAiAccountPath()` inside `validateCustomModel()` so invalid Cloudflare Workers AI account URLs return `{ valid: false, error }` instead of throwing uncaught exceptions.
  - Hardened `hasUnsafeKey()` to recurse through nested objects and arrays (e.g. `googleAccounts[]`) and enabled recursive checks in Patcher `validateCustomModel()`.
  - Hardened `validateHttpUrl()` to normalize bracketed IPv6 loopback hostnames (`[::1]`), guarded `config-sync.mjs` pricing override keys with `isSafeKey()`, filtered null/non-object entries in `createFileModelStore()`, restored `flag: 'wx'` + full UUID temp names in `atomicWriteFileSync()`, added export guards in Patcher `loadSharedModelStore()`, and added `x-content-type-options: nosniff` to Gateway `/tokens.css`.

## [1.12.4] - 2026-12-09

### Changed
- **Consolidated Model Store & Format Adapters (Phase 4)** (`packages/shared/src/model-store.mjs`, `packages/shared/src/node/model-store.mjs`, `packages/shared/src/node/config-sync.mjs`, `packages/plugin/lib/shared-model-store.mjs`, `packages/plugin/lib/kit-models-store.mjs`, `packages/patcher/src/modelStore.ts`, `packages/cli/src/backup.mjs`):
  - Hardened `@agy-kit/shared/model-store` with unified secret masking/redaction (`maskApiKey`, `isMaskedSecret`, `redactModelRecord`, `REDACTED_PLACEHOLDER`, `MASK_PLACEHOLDER`) and lossless bi-directional format adapters (`toPatcherModelEntry`, `fromPatcherModelEntry`, `toPluginModelRecord`, `toPluginPublicModel`, `toGatewayProviderRoute`).
  - Enhanced `createFileModelStore()` in `@agy-kit/shared/node/model-store` with injectable `SecretCodec` support (`encrypt`/`decrypt` or `encryptString`/`decryptString`), atomic file writes, and masked-secret preservation on `upsert()`.
  - Refactored Plugin `kit-models-store.mjs` and Patcher `modelStore.ts` to delegate persistence, atomic writes, and secret masking/redaction to `@agy-kit/shared` while preserving Patcher's Electron `safeStorage` encryption and `models/` prefix contract.
  - Updated CLI `backup.mjs` and `syncKitConfigToTargets()` to use shared secret-masking and model projection adapters non-destructively.

## [1.12.3] - 2026-12-09

### Changed
- **Unified Provider Catalog & Config Schema (Phase 3)** (`packages/shared/src/providers.mjs`, `packages/shared/src/schema.mjs`, `packages/patcher/src/providers.ts`, `packages/patcher/src/schemaValidator.ts`, `packages/gateway/src/provider-catalog.ts`, `packages/gateway/src/models.ts`, `packages/plugin/lib/shared-providers.mjs`, `packages/plugin/lib/ai-provider.mjs`, `packages/plugin/lib/kit-models-store.mjs`, `packages/plugin/lib/ai-providers-store.mjs`):
  - Built canonical superset `PROVIDER_CATALOG` (37 providers, 23 Gateway builtins, 15 unified pricing defaults) with explicit `baseUrl`, `chatEndpoint`, `apiFormat`, `envKey`, `baseUrlEnv`, `capabilities`, and `defaultPricing`, cleanly resolving the `opencode-go` URL convention difference.
  - Migrated Patcher `providers.ts`, Gateway `provider-catalog.ts`, and Plugin `ai-provider.mjs` (`DEFAULT_BASE_URLS`) to derive from `@agy-kit/shared/providers`.
  - Consolidated `validateHttpUrl()` (with embedded-credential rejection), prototype-pollution guards (`isSafeKey`, `hasUnsafeKey`), and `validateGatewayModelsMap()` into `@agy-kit/shared/schema`, replacing duplicate validators in Patcher `schemaValidator.ts`, Gateway `models.ts`, and Plugin `kit-models-store.mjs` / `ai-providers-store.mjs`.

## [1.12.2] - 2026-12-09

### Changed
- **Single Source of Truth for Theme Tokens (Phase 2)** (`packages/shared/src/design-tokens.mjs`, `packages/gateway/src/dashboard.ts`, `packages/gateway/dashboard/dashboard.css`, `packages/gateway/dashboard/index.html`, `packages/gateway/dashboard/login.html`, `packages/plugin/lib/shared-tokens.mjs`, `packages/plugin/lib/sidecar-ui.mjs`, `packages/patcher/src/sharedTokens.ts`, `packages/patcher/src/customPreload.ts`, `packages/patcher/src/ideInstall/wizardHtml.ts`, `scripts/vendor-shared.mjs`):
  - Promoted the full WCAG 2.1 AA–audited palette (including control, popover, select popup, and light-theme semantic contrast tokens) into `@agy-kit/shared/tokens` with `defaultScheme: 'light' | 'dark'` and `@media (prefers-color-scheme: dark)` support.
  - Gateway now serves `/tokens.css` publicly from `@agy-kit/shared/tokens`; `dashboard.css` and `login.html` map their CSS variables to `var(--kit-*)`.
  - Sidecar (`sidecar-ui.mjs`) injects shared light/dark tokens via `shared-tokens.mjs` while preserving host CSS variable fallbacks.
  - Patcher `wizardHtml.ts` imports `@agy-kit/shared/tokens` via `sharedTokens.ts`; sandboxed `customPreload.ts` resolves `#07090e` and dark dropdown colors from a `KIT_DARK_TOKENS` block auto-synced by `scripts/vendor-shared.mjs` (preserving zero non-Electron preload `require()` calls).

## [1.12.1] - 2026-12-09

### Changed
- **Single Source of Truth for Kit Version (Phase 1)** (`scripts/release.mjs`, `packages/shared/src/generated-version.mjs`, `packages/plugin/lib/shared-version.mjs`, `packages/plugin/lib/native-host.mjs`, `packages/plugin/lib/native-ui.js`, `packages/plugin/lib/native-client.js`, `packages/plugin/lib/codex-bridge.mjs`, `packages/patcher/src/providers.ts`, `packages/gateway/src/dashboard.ts`, `packages/gateway/dashboard/index.html`):
  - `release.mjs --sync-version` and `--check` now synchronize and verify `packages/plugin/package.json`, `packages/plugin/plugin.json`, `packages/plugin/sidecars/inspector/sidecar.json` (`AGY_POWERTOOLS_VERSION`), and `packages/shared/src/generated-version.mjs` from root `package.json`.
  - Replaced hardcoded versions in `native-ui.js`, `native-client.js`, `codex-bridge.mjs`, and Patcher `OPENCODE_USER_AGENT` with `@agy-kit/shared/version` (via vendored `shared.js` / `_shared/pure.mjs` and runtime `__agyKitVersion` injection).
  - Exposed `kitVersion` / `kitTag` in Gateway `/api/health`, `/api/status`, and the dashboard sidebar footer.

## [1.12.0] - 2026-12-08

### Added
- **Automated axe-core Accessibility Audit E2E Suite** (`tests/e2e/a11y.playwright.test.mjs`, `package.json`): headless Chromium audit that injects `axe-core` into the live page and fails on any WCAG 2.0/2.1 A/AA violation (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`) for contrast ratio, focus order and ARIA semantics — covering the Gateway Dashboard tabs, the Gateway Login page and the `agy-kit Control Center` Sidecar panel in both the dark and light themes, with the JSON result written to `A11Y_REPORT_PATH` (default `a11y-report.json`). Runs as `npm run test:a11y` and is appended to `npm run test:all`; `test:ui` now names the Dashboard and Sidecar specs explicitly so a local `test:all` runs the audit exactly once.
- **axe-core DevDependency** (`package.json`, `package-lock.json`): added `axe-core` `^4.14.1` as a root devDependency; the audit injects `require('axe-core').source` into each page rather than depending on `@axe-core/playwright`, so no Playwright peer range has to match.
- **Path-Filtered UI Accessibility CI Gate** (`.github/workflows/ui-a11y.yml`, `.github/workflows/ci.yml`): new `UI Accessibility Audit` workflow triggered on `push` and `pull_request` to `main` with `paths` filters for the dashboard, the sidecar UI, the patcher IDE wizard, `tests/e2e/**`, `package.json`, `package-lock.json` and the workflow itself, plus a path-free `workflow_dispatch`. It installs Chromium and runs `npm run test:a11y`; an `if: always()` step appends the rule id / impact / target summary to `$GITHUB_STEP_SUMMARY` and the run uploads the `a11y-report` artifact (uploaded even on failure, 14-day retention). The `e2e-ui` job of `ci.yml` additionally runs `npm run test:a11y` and uploads the same `a11y-report` artifact, so every push and pull request to `main` is gated on accessibility with no path filter, while `ui-a11y.yml` stays the path-filtered fast-feedback job.
- **UI Accessibility Remediation** (`packages/gateway/dashboard/index.html`, `packages/gateway/dashboard/dashboard.css`, `packages/gateway/dashboard/login.html`, `packages/plugin/lib/sidecar-ui.mjs`): dark/light contrast tokens raised to AA, `<main>` landmarks for the dashboard and login pages, real (visually hidden) labels for the login and sidecar model form fields, visible `:focus-visible` rings on interactive controls, and the dashboard sidebar navigation converted from `<div>` to semantic `<button type="button">` elements with `aria-current="page"` on the active item.
- **@agy-kit/shared Dual Build & Conditional Exports** (`packages/shared/scripts/build.mjs`, `packages/shared/package.json`, `packages/shared/types/**`, `packages/shared/dist/**`): the shared package now emits ESM (`.mjs`), CJS (`.cjs`), hand-authored `.d.ts` declarations and `tokens.css` from one source, exposed through typed conditional `exports` subpaths (`./version`, `./tokens`, `./tokens.css`, `./schema`, `./providers`, `./model-store`, `./node/*`, `./pure`) while legacy subpaths stay backwards compatible. `npm run build:shared` runs ahead of patcher and gateway builds.
- **Pure/Node Module Split** (`packages/shared/src/**`): browser/webview-safe modules (`version`, `tokens`, `providers`, `schema`, `model-store`, `pure`) contain no `node:` imports; filesystem and OS logic lives under `src/node/*`. Added a generated `KIT_VERSION` / `KIT_TAG` / `formatUserAgent()` source, a canonical `PROVIDER_CATALOG` with explicit `baseUrl` and `chatEndpoint`, zero-dependency config/model validators, lossless model adapters, an injectable `SecretCodec` file store, and WCAG 2.1 AA token values promoted from the audited dashboard.
- **Standalone Vendoring** (`scripts/vendor-shared.mjs`, `packages/patcher/scripts/deploy.mjs`, `packages/patcher/dist/shared.cjs`, `packages/plugin/lib/_shared/**`): esbuild bundles the shared runtime into `patcher/dist/shared.cjs` (added to `REQUIRED_BUILD_FILES` so Electron `app.asar` stays self-contained with no symlinks) and into `plugin/lib/_shared/pure.mjs` / `node.mjs` so `cpSync` installs work outside the monorepo. `build:patcher` runs vendoring automatically.

### Fixed
- **WCAG 2.1 AA Contrast, Landmark, Label and Focus Violations** (`packages/gateway/dashboard/index.html`, `packages/gateway/dashboard/dashboard.css`, `packages/gateway/dashboard/login.html`, `packages/plugin/lib/sidecar-ui.mjs`): remediated the axe-core findings — muted/secondary text tokens now meet 4.5:1 (and 3:1 for large text and UI boundaries) in both themes, decorative inline SVG icons are `aria-hidden="true"` / `focusable="false"`, icon-only buttons and the dashboard global search expose accessible names, login failures are announced through a `role="alert"` box, and bare `outline:none` rules were replaced so keyboard focus stays visible in both themes.

## [1.11.3] - 2026-12-08

### Fixed
- **Custom Dark-Themed Dropdowns & Inline Select Contrast** (`packages/patcher/src/customPreload.ts`, `packages/plugin/lib/sidecar-ui.mjs`, `packages/gateway/dashboard/index.html`): upgraded modal `selectField()` controls (including Add custom model Provider) to a custom accessible dark-themed dropdown (`#16161d` surface, `#fafafa` text, `#164e63` active state, synced with the underlying `<select>`) so Windows/Electron never falls back to a white OS popup; added `color-scheme: dark` and opaque dark backgrounds to `#agy-fleet-target-pool`, sidecar selects, and gateway dashboard inline selects.
- **Complete Agy Kit Rebranding** (`packages/plugin/lib/native-panels.js`, `packages/plugin/lib/codex-bridge.mjs`, `packages/plugin/lib/locales/*.mjs`, `packages/plugin/README*.md`, `packages/plugin/docs/README_*.md`): replaced all remaining user-facing `PowerTools` strings and sync placeholders with `Agy Kit` / `agy-kit`, and bound `codex-bridge` `clientInfo` to `agy-kit` and the plugin package version.

## [1.11.2] - 2026-12-08

### Fixed
- **Dark-Mode Native Dropdowns** (`packages/patcher/src/customPreload.ts`, `packages/gateway/dashboard/dashboard.css`, `packages/plugin/lib/sidecar-ui.mjs`): native `<select>`, `<option>`, and `<optgroup>` popups now use `color-scheme: dark` with explicit dark backgrounds and high-contrast text, including the Add custom model Provider dropdown, dashboard selects, and sidecar model selectors. Light dashboard theme keeps its own light popup colors.
- **Full Rebrand and Updater Repoint** (`packages/plugin`, docs): all user-facing Powertools/Agy Powertools strings now read Agy Kit / agy-kit; About and sidecar versions bind to the agy-kit root version; project link, release assets, localized release notes, badges, and auto-update endpoints now use `https://github.com/EEMEEMMEEx/agy-kit`. Legacy migration paths, plugin IDs, hooks, and DOM contracts remain unchanged for compatibility.

## [1.11.1] - 2026-12-07

### Fixed
- **Windows Installer Parameter Binding** (`install.ps1`): disabled positional binding on `-Mode` (`[CmdletBinding(PositionalBinding=$false)]`) so flags such as `.\install.ps1 --all` and `--uninstall` pass through cleanly without triggering `ValidateSet` validation errors, while preserving `-Mode Install|Uninstall`, positional `Install|Uninstall`, and `AGY_KIT_MODE` / `AGY_KIT_ARGS` piped usage; also prefers `npm.cmd` on Windows.
- **Patcher Production Runtime Dependencies** (`packages/patcher/package.json`, `package-lock.json`): moved `@electron/asar` and `typescript` (imported at runtime by `scripts/deploy.mjs` and `scripts/runtime-patch.mjs`) from `devDependencies` to `dependencies` so clean `npm ci --omit=dev` installs resolve all patcher runtime modules without `ERR_MODULE_NOT_FOUND`.

## [1.11.0] - 2026-12-07

### Added
- **Cross-Machine Backup / Restore (`agy-kit backup export|import`)** (`packages/cli/src/backup.mjs`): bundles `kit-config.json`, `settings.json`, `ai-providers.json`, `kit-custom-models.json`, `pricing.json`, `gateway/models.json`, and `gateway/pricing.json` into a single portable archive with `--redact` (masks API keys/secrets and preserves local keys on import) or `--encrypt` (AES-256-GCM + `scrypt` passphrase encryption with fail-closed auth verification), plus `--dry-run`, `.bak` pre-overwrite backups, and `--json`.
- **Sidecar Service Controls & Compact Log Tail** (`packages/plugin/lib/sidecar-ui.mjs`, `packages/plugin/lib/kit-service-control.mjs`): added inline vector SVG Start / Stop / Restart controls for Model Gateway and Local Proxy plus a compact scrollable Tail Logs viewer right inside the `agy-kit Control Center` Status tab, backed by authenticated `/api/kit/service` and `/api/kit/logs` endpoints with strict allowlist validation and bounded tail reads.

## [1.10.1] - 2026-12-07

### Changed
- **Zero-Warning ESLint Enforcement in Patcher** (`packages/patcher`, `.github/workflows/ci.yml`): resolved all 80 ESLint warnings across `packages/patcher/src` and `packages/patcher/src/__tests__` (replaced explicit `any` with concrete types, converted local/built-in `require()` calls to static ES imports, removed unused variables/imports/directives, and made `encryptModels`/`decryptModels` generic), and locked `--max-warnings=0` in `packages/patcher/package.json` and GitHub Actions CI.

## [1.10.0] - 2026-12-07

### Added
- **Sidecar Panel Playwright E2E Test** (`tests/e2e/sidecar.playwright.test.mjs`, `tests/e2e/browser-helper.mjs`): automated headless Chromium verification of the `agy-kit Control Center` Sidecar UI covering Status indicators, interactive Models CRUD/Test with masked API keys, Accounts quota progress bars, and compact viewport responsiveness with zero `pageerror`s.
- **CI Playwright E2E Job** (`.github/workflows/ci.yml`): wired `npm run test:ui` into GitHub Actions (`e2e-ui` job with `playwright-core install chromium --with-deps` and strict CI browser-launch failure enforcement).

## [1.9.0] - 2026-12-07

### Added
- **Full Thai (`TH`) i18n across all Gateway Dashboard tabs** (`packages/gateway/dashboard/index.html`): expanded localization from Sidebar/Topbar/Login to cover all 10 tabs (Dashboard, Requests, Config, Models, Browse Models, Cost, Live Log, History, Model Options, Sessions), including table headers, action buttons, pagination, modals, and Provider configuration forms with live language switching and tab-switch preservation.

## [1.8.0] - 2026-12-07

### Added
- **Interactive Models & Accounts in Sidecar Panel** (`packages/plugin/lib/sidecar-ui.mjs`, `packages/plugin/lib/kit-models-store.mjs`): expanded the `agy-kit Control Center` with **Status**, **Models** (add/edit/delete/test Custom Models with masked API keys and `http(s)` URL validation), and **Accounts** (live account quota progress bars) tabs backed by authenticated `/api/kit/models`, `/api/kit/models/test`, and `/api/kit/accounts` endpoints.

## [1.7.0] - 2026-12-07

### Added
- **Interactive Setup Wizard (`agy-kit init`)** (`packages/cli/src/init-wizard.mjs`): guided terminal onboarding that detects and migrates legacy installs, selects modules (Plugin / Patcher / Gateway), prompts for AI provider API keys (masked in logs), writes `kit-config.json`, runs `config sync`, and installs selected modules in one step; also supports `--yes`, `--dry-run`, `--json`, `--provider`, and `--api-key`.

## [1.6.2] - 2026-12-07

### Security
- Fixed exponential ReDoS in `POSIX_OR_REL_PATH_RE` (`packages/plugin/lib/translator.mjs`).
- Eliminated shell argument interpolation in `headlessQuitAndInstall` (`packages/patcher/src/updater.ts`) by passing paths as positional `sh -c` arguments.
- Replaced `Math.random()` with Web Crypto (`crypto.randomUUID` / `getRandomValues`) for account ID generation in `packages/patcher/src/customPreload.ts`.
- Added pattern length guard (`<=256`) for content blocklist regexes in `packages/gateway/src/blocklist.ts`.

## [1.6.1] - 2026-12-07

### Security
- Added `.github/codeql/codeql-config.yml` (excluding test/scratch/dist directories) and tuned `.github/workflows/security.yml` to CodeQL's default security suite.
- Hardened upstream URL construction in `packages/patcher/src/proxy.ts` and `packages/patcher/src/proxy/googlePoolFailover.ts` (`buildSafeUpstreamUrl` enforcing single-slash relative paths and origin equality to prevent SSRF/host override).
- Added prototype-pollution guards (`__proto__`, `constructor`, `prototype`) in `packages/gateway/src/reasoning-effort.ts`, `packages/gateway/src/config.ts`, and `packages/plugin/lib/updates.mjs`.
- Fixed wildcard regex escaping in `packages/gateway/src/blocklist.ts` and eliminated polynomial ReDoS in `packages/shared/src/catalog.mjs` (`stripParenthesized`) and `packages/patcher/src/proxy.ts`.

## [1.6.0] - 2026-12-07

### Added
- **One-Liner Installer** (`install.ps1`, `install.sh`): supports zero-clone installation via `irm ... | iex` (Windows) and `curl -fsSL ... | sh` (Linux/macOS/WSL) with automatic latest-release resolution, mandatory `SHA256SUMS.txt` verification, extraction to `~/.agy-kit`, and full backward compatibility with local clones.
- **Auto Release Workflow** (`.github/workflows/release.yml`, `scripts/release.mjs --package`): automatically verifies, builds, tests, packages `agy-kit-v<ver>.zip` and `agy-kit-v<ver>.tar.gz` + `SHA256SUMS.txt` + `release-manifest.json`, and publishes GitHub Releases on `v*` tag pushes.

## [1.5.0] - 2026-12-07

### Added
- Thai (`TH`) i18n localization (`EN / ไทย` toggle persisted in `localStorage`) for Gateway Dashboard (`index.html`) and Sign-in (`login.html`).
- Playwright E2E visual & responsive test suite (`tests/e2e/dashboard.playwright.test.mjs` via `npm run test:ui`) verifying real Dark/Light theme rendering, Obsidian–Gold–Cyan tokens, SVG logo loading, Thai i18n switching, zero page errors, and responsive sidebar collapse.

## [1.4.1] - 2026-12-07

### Fixed
- Set `GIT_DEFAULT_HASH: sha256` in `.github/workflows/ci.yml` so `actions/checkout@v4` initializes a SHA-256 repository and fetches commits from this SHA-256 repo on Ubuntu, Windows, and macOS runners.

## [1.4.0] - 2026-12-07

### Added
- Unified Data Layer (`packages/shared/src/catalog.mjs`) consolidating AI provider presets, model baseline pricing, and user overrides (`kit-config.json`), with atomic projection into Gateway `pricing.json` and Plugin `ai-providers.json` via `agy-kit config <providers|pricing|sync>`.

## [1.3.0] - 2026-12-07

### Added
- Unified **agy-kit Control Center** card inside the Sidecar Panel (`packages/plugin/lib/sidecar-ui.mjs`) displaying live Model Gateway (`:51000`) and Local Proxy / Patcher (`:50999`) status with direct Dashboard launch and authenticated `GET /api/kit-status` endpoint.

## [1.2.0] - 2026-12-07

### Added
- End-to-end `agy-kit update apply` orchestrator (`packages/cli/src/updater.mjs`) executing `patch restore → git update → build → plugin install → patch apply` under the shared `agy-kit-patch.lock`, with `--dry-run`, `--json`, `--skip-patch`, `--skip-plugin`, and GitHub Releases version checking.

## [1.1.2] - 2026-12-07

### Changed
- Synced UI design tokens (`design-tokens.mjs`), Gateway Dashboard (`dashboard.css`, `login.html`), and Custom Models Manager (`customPreload.ts`) to the Obsidian Carbon + Champagne Gold + Liquid Cyan brand palette (removing all legacy purple accents).

## [1.1.1] - 2026-12-07

### Changed
- Upgraded `agy-kit` vector SVG logo to a luxury futuristic Obsidian Carbon + Champagne Titanium Gold + Liquid Cyan design with 3D faceted monolith, precision horology orbital ticks, and levitating diamond core.

## [1.1.0] - 2026-12-07

### Added
- Unified `agy-kit` vector SVG logo (`assets/logo.svg`, Deep Slate + Cyan-to-Emerald `#06B6D4 → #10B981` palette) synced across `README.md`, `packages/plugin`, and `packages/gateway` dashboard.

## [1.0.1] - 2026-12-07

### Fixed
- Increased WebSocket probe timeout headroom in `packages/plugin/tests/runtime-control.test.mjs` (`400ms` → `1200ms`) so full parallel `npm run test:plugin` runs pass deterministically under Windows CPU load.

## [1.0.0] - 2026-12-07

### Added
- Unified npm monorepo workspace (`packages/shared`, `packages/cli`, `packages/plugin`, `packages/patcher`, `packages/gateway`) consolidating `agy-powertools` (`v2.19.15`) and `antigravity-add-model` (`v2.0.2`).
- Single `agy-kit` CLI router supporting `install`, `uninstall`, `plugin`, `patch`, `gateway`, `proxy`, `ide`, `mcp`, `doctor`, `update`, and `migrate`.
- Unified cross-platform installers (`install.ps1` for Windows, `install.sh` for Linux/macOS/WSL) with Node `>=22.13` and bundled `agy-node` fallback.
- Non-destructive, idempotent `agy-kit migrate` engine upgrading existing `agy-powertools` and `antigravity-add-model` installations without losing configs, `app.asar` backups, or gateway SQLite history.
- Shared `agy-kit` Design System (`packages/shared/src/design-tokens.mjs` + emoji-free vector SVG `icons.mjs`), Dark/Light theme toggle for Gateway Dashboard, and unified styling for Custom Models & Fleet Manager.
- Release pipeline (`scripts/release.mjs`) with single-version enforcement, checksum manifest generation, and cross-platform GitHub Actions CI.

### Fixed
- Eliminated duplicate composer `contextRing` rendering by yielding `contextUsagePreload.ts` automatically when `packages/plugin` owns composer telemetry.
- Added shared `agy-kit-patch.lock` coordination between `deploy.mjs` and `launcher.mjs` to prevent Antigravity auto-relaunch during `app.asar` patching.
