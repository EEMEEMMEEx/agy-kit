# agy-kit roadmap: completed milestones (archived reference)

Status: **completed (Items 1–5 implemented)**. This document originally planned milestones after `v1.15.1` (`c55f0e8`). Current codebase is `v2.9.0`; all five items below now live in `src/`:
- Item 1 (compatibility ledger): `src/features/patcher/scripts/compatibility-ledger.mjs`
- Item 2 (`addon_settings.json` editor): `src/features/plugin/lib/addon-settings-store.mjs`
- Item 3 (failover & quota timeline): `src/features/patcher/src/customPreload.ts` + `src/features/gateway/src/failover-diagnostics.ts`
- Item 4 (macOS launchd / Linux systemd / POSIX guard): `src/features/patcher/scripts/reapply.mjs`
- Item 5 (one-command `doctor --repair`): `src/features/patcher/scripts/repair.mjs`

Safeguards S1–S5 below remain active and non-negotiable.

## 0. Non-negotiable safeguards (apply to every item)

Every milestone must keep these invariants and prove them in tests:

| ID | Safeguard | Where it is enforced today |
| :--- | :--- | :--- |
| S1 | The installer / reapply / repair **never stops or launches Antigravity**; a running app or language server blocks writes (exit `3`), and process inspection failure fails closed. | `reapply.mjs` `inspectRunningProcesses` / `blockedResult`, `update-preflight.mjs`, `deploy.mjs` `APP_RUNNING_OR_LOCKED` |
| S2 | A **verified original backup** exists before any patch write; older per-version backups are preserved. | `deploy.mjs` `deploy()` + `verifyBackup`, `selfTest` `original-backup` |
| S3 | **No changes if any check fails**: anchored AST preflight is read-only; failed post-patch self-test rolls back (`SELF_TEST_FAILED`); `REAPPLY_REFUSED` for drifted/unmanaged/invalid/unsafe-path states. | `runtime-patch.mjs`, `deploy.mjs`, `reapply.mjs` |
| S4 | **Top-left sidebar items stay visible across restarts and updates** (`New Conversation`, `Automations`, `Plugins`, `Agy Kit`). | `customPreload.ts` Mendel-flag guard, `selfTest` `sidebar-menu-guard`, `verify-sidebar.mjs` (`--static` and live CDP) |
| S5 | Local-only: no network, no telemetry from reapply/doctor/repair; user data and restore data stay outside the app directory. | `reapply.mjs`, `selfTest` `user-data-outside-app` / `restore-data-outside-app` |

New code must **only add information or call the existing transactional paths** (`selfTest`, `deploy`, `reapply`); it must never add a second, weaker write path to `app.asar`.

## 1. Code-review findings that shape this plan

1. `compatibilityFor()` ([compatibility.mjs](../packages/patcher/scripts/compatibility.mjs)) is a frozen, hand-edited table. The last row is bounded at `2.42.999`, so `2.43.0` will be reported `untested` even when every anchor validates and the self-test passes. The verdict is never persisted.
2. `reapply()` ([reapply.mjs](../packages/patcher/scripts/reapply.mjs)) already computes everything needed for a local verdict (`selfTest` before and after, `deploy` result, compatibility), but only writes free text to `--log`.
3. `agy-kit doctor` ([handlers.mjs](../packages/cli/src/handlers.mjs) `doctorHandler`) prints kit paths, then runs `patcher/scripts/doctor.mjs`, which **skips the installation check unless `--resources` is passed**. So by default doctor says nothing about patch state, the sidebar guard or autostart.
4. `agy-kit doctor --repair` currently runs `deploy.mjs` with the doctor args. That is a full apply, not the idempotent `reapply` path. It works only because `deploy` has its own safeguards; it does not repair autostart or the plugin, and it does not re-diagnose afterwards.
5. On macOS/Linux `inspectRunningProcesses` returns `blocked: false` with only a warning. That is acceptable for a manual run, but **not safe for unattended triggers** (launchd/systemd). Item 4 depends on closing this gap.
6. On macOS, patching `/Applications/Antigravity.app` in place invalidates the code signature (`deploy.mjs` warning); the supported route is `macos-clone.mjs` (patched, ad-hoc re-signed copy).
7. Diagnostics ([diagnostics.ts](../packages/patcher/src/diagnostics.ts)) already records `kind: 'native'`, `route`, `requestedModel`, `overflowFrom` and HTTP `status`. A native quota error is stored as a `cancelled` entry with its status, then the overflow target is stored as a separate entry carrying `overflowFrom`. The two are not linked, the ring buffer holds only 200 entries, and the "Proxy diagnostics" modal ([customPreload.ts](../packages/patcher/src/customPreload.ts) around L2572) shows none of these fields.
8. `addon_settings.json` ([addonSettings.ts](../packages/patcher/src/addonSettings.ts)) is read-only today: lenient parsing (invalid entries are warned about and ignored), cached per file, and nothing anywhere writes it. Targets (saved names / `@aliases`) are not cross-checked against saved custom models.
9. The Gateway (port `51000`, [dashboard.ts](../packages/gateway/src/dashboard.ts)) is an optional, separate process with its own auth and 429 retry logic in `router.ts`. The patcher proxy (`50999`) owns `addon_settings.json` and Diagnostics, and the Agy Kit sidecar ([sidecar-ui.mjs](../packages/plugin/lib/sidecar-ui.mjs)) already has `Status / Models / Accounts` tabs covered by `test:ui` and `test:a11y`.
10. `runtime-verification/antigravity-live.png` is untracked, referenced nowhere, and is a live screenshot of the user's Antigravity window (it may show conversation titles or account data).

## 2. Items in priority order (by value)

---

### Item 1: Automatic version check and local compatibility ledger

**Goal.** When `reapply --auto` (or a manual `reapply` / `patch apply`) meets a new Antigravity version, it records a structured verdict locally: anchored preflight result, the full post-patch self-test, and the static sidebar check. `doctor` then shows it. Users no longer depend on a maintainer edit of `compatibility.mjs` to see "verified on this machine". The shipped table stays as the curated layout/anchor reference and is promoted from ledger data rather than typed by hand.

**Files / modules.**
- New `packages/patcher/scripts/compatibility-ledger.mjs`: read, record, query and atomic write.
- `packages/patcher/scripts/compatibility.mjs`: `compatibilityFor(version, { ledger, archiveHash })` merges the local verdict; new statuses `verified-local` and `failed-local`.
- `packages/patcher/scripts/reapply.mjs`: record on `skip`, `apply`, refusal and failure paths (not on `blocked`).
- `packages/patcher/scripts/deploy.mjs`: expose the archive fingerprint already computed by `fingerprint()`; record after `patch apply` too.
- `packages/patcher/scripts/verify-sidebar.mjs`: split `runStaticCheck()` into a pure `staticSidebarReport()` that returns data, plus the existing console wrapper (unchanged CLI output).
- `packages/patcher/scripts/doctor.mjs`: auto-resolve `resources` (best effort via `resolveResources`, falling back to "not found" info), add `patch`, `compatibility` and `sidebar` checks, and accept `--state-home`.
- `packages/cli/src/handlers.mjs`: `doctor` JSON gains a `compatibility` block; new `agy-kit patch compat <show|export>`.
- Dev-only `scripts/promote-compat.mjs`: turns ledger `export` JSON into a reviewed `verified: [...]` edit for releases.
- Docs: `docs/wiki/Patch-Survival.md`, `packages/patcher/docs/compatibility.md`, `README.md` (CLI table), `CHANGELOG.md`.

**Design and data flow.**
```mermaid
flowchart TD
  A["reapply --auto (logon / hook)"] --> B["selfTest (read-only)"]
  B -->|"patched + ok"| C["staticSidebarReport"]
  B -->|"updated / restored / unpatched"| D["process guard (S1)"]
  D -->|"running"| E["blocked: exit 3, ledger: pending only"]
  D -->|"clear"| F["deploy: anchored preflight, backup, swap, self-test, rollback on fail"]
  F -->|"self-test PASS"| C
  F -->|"UNSUPPORTED_RUNTIME / SELF_TEST_FAILED"| G["ledger: failed-local + failing check ids"]
  C --> H["ledger: verified-local (version, layoutId, archive hash, checks)"]
  H --> I["doctor / patch compat show"]
  G --> I
```
- Ledger file: `<stateHome>/compatibility-ledger.json` (same root as restore data, therefore outside the app dir; S5). Schema:
  `{ schema: 1, entries: { "<version>": { version, layoutId, archiveSha256, agyKitVersion, firstSeen, lastChecked, verdict: "verified-local"|"failed-local"|"pending", source: "reapply-auto"|"reapply"|"apply"|"doctor", selfTest: { passed, failed, warned, failedIds[] }, sidebarStatic: { passed, total, missing[] }, anchors: "ok"|"<error code>" } } }`.
- Writes are atomic (temp file + `rename`), happen under the existing per-installation `deploy.lock` or a dedicated `ledger.lock`, are capped (newest 50 versions), and use no paths beyond the resources dir and the backup id.
- `verified-local` is valid only while `archiveSha256` matches the installed archive. A same-version byte change shows `stale` (and selfTest already reports `drifted`).
- Precedence in `compatibilityFor`: shipped `verified` > `verified-local` (hash match) > `recognized` > `failed-local` > `untested`.
- **The ledger never relaxes a gate.** Anchored preflight and selfTest still decide every write (S3). The ledger only changes what is displayed and what doctor reports.
- `selfTest`'s `compatibility` check: `verified-local` counts as pass; `untested` and `failed-local` stay `warn` (unchanged severity).
- Maintainer flow: `agy-kit patch compat export --version 2.43.0` prints evidence JSON, and `node scripts/promote-compat.mjs <file>` proposes the table edit (layout row + `verified` entry). A table edit is needed only when a release becomes officially supported, not before users can trust it locally.

**Edge cases and risks.**
- `stateHome` differs between root hooks (`AGY_KIT_STATE_DIR=/var/lib/agy-kit`) and the user's doctor. Doctor must print which ledger it read and accept `--state-home`.
- A corrupt or unreadable ledger is ignored with a warning and never blocks reapply; it is rewritten fresh on the next record.
- Downgrades (2.42.0 after 2.43.0) keep both entries; the verdict is looked up by version plus hash.
- `blocked` runs record only `pending` (no verdict), so a running app never produces "failed".
- A read-only state dir means recording fails silently (logged), just like `appendLog`. It must never turn a successful patch into a failure.
- Risk: users may read "verified-local" as an official guarantee. The label says "verified on this machine", and the anchors summary is shown.

**Test plan.**
- New `packages/patcher/src/__tests__/compatibility-ledger.test.ts`: atomic write, cap, corrupt-file recovery, hash invalidation, precedence.
- Extend `reapply.test.ts`: apply on new version → `verified-local`; missing anchors → `failed-local` with zero app bytes changed (existing fixture); blocked → `pending`; skip on known version refreshes `lastChecked`; ledger write failure does not change exit code.
- Extend `doctor.test.ts`: auto-resolved resources, compatibility/sidebar checks, `--state-home`.
- `packages/cli/tests/cli.test.mjs`: `doctor` JSON block, `patch compat show|export` routing.
- Run sequentially: `npm run build` → `npm run test:patcher` → `npm run test:cli` → **`npm run test:plugin` on its own** (never in parallel with test:cli/test:patcher; `packages/plugin/tests/launcher.test.mjs` shares `agy-kit-patch.lock` through env) → `npm run verify:sidebar:static`.
- Manual: on the real install, close Antigravity, run `.\install.ps1 --check`, then `.\install.ps1 --reapply`, then `agy-kit doctor`. Confirm `2.42.0` shows shipped `verified` and the ledger entry exists; repeat with a fixture archive versioned `2.43.0`.

**Effort.** M, about 2.5 to 3.5 days (ledger 0.5, reapply/deploy wiring 1, doctor and CLI 0.75, sidebar refactor 0.25, tests and docs 1).

**Dependencies.** None. Items 5 and 4 build on the ledger, the structured sidebar report and doctor auto-resolution.

**Acceptance criteria.**
- [ ] A new version patched through `reapply --auto` produces a `verified-local` ledger entry with self-test counts, static sidebar result 4/4 and the archive hash, without editing `compatibility.mjs`.
- [ ] `agy-kit doctor` (no args) reports patch status, compatibility (`verified` / `verified-local` / `untested` / `failed-local`), sidebar guard and the ledger path.
- [ ] Anchor failures still change zero app bytes and are recorded as `failed-local` with failing check ids.
- [ ] Byte-for-byte unchanged CLI output for `verify:sidebar:static`; S1 to S5 tests still green.

---

### Item 5: One-command `doctor --repair` (sidebar guard + autostart)

> Ranked 5th by the brief, but scheduled second (see section 4): it is small once item 1 lands, and it also fixes a mis-wired flag.

**Goal.** `agy-kit doctor --repair` diagnoses, prints a repair plan, and fixes only what it can fix safely, using the existing transactional paths:
- missing or outdated sidebar guard, or a patch made stale by an update → `reapply`;
- a missing or stale autostart entry (only if the user opted in before) → reinstall autostart;
- a missing Agy Kit plugin/sidecar → `plugin install`.

It then re-runs the diagnosis.

**Files / modules.**
- New `packages/patcher/scripts/repair.mjs`: plan → confirm → execute → re-diagnose.
- `packages/patcher/scripts/doctor.mjs`: each finding gets a machine-readable `fix` id.
- `packages/patcher/scripts/reapply.mjs`: autostart opt-in marker `<stateHome>/autostart.json` (written by `--install-autostart`, removed by `--remove-autostart`); stale detection (node path or script path no longer exists, or resources/state-home mismatch).
- `packages/cli/src/handlers.mjs` `doctorHandler`: route `--repair` to `repair.mjs` (replacing the current `deploy.mjs` call); flags `--dry-run`, `--yes`, `--json`, `--enable-autostart`.
- `install.ps1`: optional `--repair` passthrough (local-only, like `--reapply`).
- Docs: README CLI table, `docs/wiki/CLI-Usage-and-Commands.md`, CHANGELOG.

**Design and data flow.**
1. `diagnose()` with the item-1 checks → findings `{ id, status, fix?: 'reapply'|'autostart-reinstall'|'plugin-install'|'build' }`.
2. Plan output lists each fix and why. With `--dry-run` it stops here. Without `--yes`, it asks once on a TTY; in non-TTY mode it refuses and tells you to add `--yes`.
3. Execution order: `build` (only the hint "run npm run build"; repair never runs builds implicitly) → `reapply` (S1 guard; exit `3` when Antigravity runs; handles the existing "only outdated sidebar guard" case from the verified backup) → `plugin-install` → `autostart-reinstall`.
4. Re-run `diagnose()` and the static sidebar report; exit `0` only if all targeted findings are cleared.
5. Autostart is **never installed unasked**. "Missing" means the marker says it was opted in but the entry is gone or stale. `--enable-autostart` lets the user opt in explicitly.

**Edge cases and risks.**
- Antigravity is running: reapply blocks and repair stops before the plugin/autostart steps, reporting "close Antigravity and rerun". No partial ordering surprises.
- `drifted` / `unmanaged` / `invalid` states are **not repairable automatically**. Repair prints the existing `REAPPLY_REFUSED` guidance and never falls back to `deploy`.
- Plugin install while Antigravity is open: follow the existing plugin lifecycle rules (patch lock and no auto-relaunch).
- Behaviour change: `--repair` no longer performs a raw `deploy`. Document it in CHANGELOG under Changed.

**Test plan.**
- New `repair.test.ts` (patcher, vitest) with injected hooks: plan generation per finding, dry-run writes nothing, blocked reapply aborts the remaining steps, refused states are not touched, autostart reinstall only with the marker, idempotent second run = "nothing to repair".
- `cli.test.mjs`: `doctor --repair` routes to `repair.mjs`, non-TTY without `--yes` refuses.
- Sequential: `test:patcher` → `test:cli` → `test:plugin` alone → `verify:sidebar:static`.
- Manual: delete the Startup `.vbs` (after opting in), run `agy-kit doctor --repair --yes`, and confirm it is restored; repeat on a fixture install lacking the sidebar guard.

**Effort.** S/M, about 1.5 to 2 days.

**Dependencies.** Item 1 (doctor auto-resolve, structured sidebar report). The autostart part extends naturally to launchd/systemd once item 4 lands.

**Acceptance criteria.**
- [ ] `agy-kit doctor --repair --yes` restores a missing sidebar guard and an opted-in missing or stale autostart entry, then reports all clear, with one command.
- [ ] `--dry-run` writes nothing; a running Antigravity yields exit `3` with no file changes.
- [ ] `drifted`/`unmanaged` installs are refused, with unchanged backups.

---

### Item 3: Overflow / failover timeline in Diagnostics

**Goal.** Show in Proxy diagnostics when, and why, requests left the requested model: `requestedModel → overflow target` pairs, 429 / `RESOURCE_EXHAUSTED` counts over time, account-pool failovers (`route: 'account-pool'`), and whether the overflow attempt succeeded.

**Files / modules.**
- `packages/patcher/src/diagnostics.ts`: add `correlationId` (shared by the native `cancelled` 429 entry and its overflow entry); cumulative counters since `startedAt` that do not depend on the 200-entry ring (`quota429`, `overflowAttempts`, `overflowSucceeded`, `poolFailovers`); `getFailoverTimeline({ bucketMs })` aggregation; extend `getDiagnostics()` with an additive `failover` field.
- `packages/patcher/src/proxy.ts` (overflow branch around L960) and `proxy/googlePoolFailover.ts`: pass the correlation id and route.
- `packages/patcher/src/customPreload.ts` diagnostics modal: new "Failover" section with summary text, an event list and a compact bar timeline (CSS/inline SVG, no emoji, with a table fallback for screen readers); the filter also matches `requestedModel`/`overflowFrom`.
- Optional phase 2 (not in this milestone): Gateway `router.ts` 429 retries exposed via `/api/status` on the Gateway dashboard. That is a separate history, labelled as such.

**Design and data flow.** Proxy request → `beginDiagnosticRequest({ kind:'native', requestedModel, correlationId })` → 429/`RESOURCE_EXHAUSTED` → `finish('cancelled', 429)` plus counter `quota429++` → overflow `handleCustomModelRequest(..., { overflowFrom, requestedModel, correlationId })` → `finish(outcome)` and `overflowSucceeded++` when it succeeds → the renderer calls `storage:get-diagnostics` → `failover.events` (joined by correlation id) and `failover.buckets` (1-minute buckets over the retained window, 5-minute when the window is longer than 2 h).

**Edge cases and risks.**
- Diagnostics are process-local and reset on restart or Clear. The UI says so, as the existing text does.
- 429 storms evict older ring entries, which is why counters are kept separately and the timeline states "last N events".
- `403` must never be counted as overflow (matches the `nativeOverflowModel` rule).
- Privacy: still no prompts, URLs or credentials. Model labels are already sanitized by `label()`.
- An old renderer with a new proxy (or the reverse) stays compatible because the field is additive.

**Test plan.**
- Extend `diagnostics.test.ts`: correlation join, counters survive ring eviction, bucket math, 403 excluded, `clearDiagnostics` resets counters.
- Extend `proxy-forwarding.test.ts` / `google-pool-failover.test.ts`: the overflow path emits linked entries.
- Preload UI test (existing jsdom-style patcher UI tests): the Failover section renders, the filter works, and labels are accessible.
- Sequential: `test:patcher` → `test:plugin` alone (no plugin changes expected; regression only) → `test:ui` / `test:a11y` if shared styles are touched.

**Effort.** S/M, about 1.5 to 2 days (the data already exists).

**Dependencies.** None (it can run in parallel with items 1 and 5 because it touches different files).

**Acceptance criteria.**
- [ ] After a simulated native 429 with `nativeOverflowModel` set, Diagnostics shows one event "`<requested>` → `<target>` · HTTP 429 · overflow succeeded/failed" and the 429 counter increments.
- [ ] Counters stay correct after more than 200 requests.
- [ ] No emoji; keyboard and screen-reader accessible; existing diagnostics features unchanged.

---

### Item 2: Validated editor for `addon_settings.json`

**Goal.** Edit `subagentTypeMap`, `modelAliases` and `nativeOverflowModel` (and preserve `hiddenNativeModels`, `subagentTierMap` and unknown keys) with strict validation and cross-checks against saved models, instead of hand-editing JSON.

**Where.** Recommendation: the **Agy Kit sidebar (sidecar) → Models tab → "Routing" section**, not the Gateway Dashboard. Reasons:
- The Gateway is optional, runs as a separate process with its own auth, and does not own this file.
- The sidecar is always installed, already hosts the Models tab, and is covered by `test:ui` and `test:a11y`.
- The proxy re-reads the file through its mtime-keyed cache, so no restart is needed.

Fallback if the sidecar cannot safely read saved model names (see the first risk below): a patcher in-app modal using new IPC handlers in `modelActions.ts`, next to the existing `storage:*` handlers.

**Files / modules.**
- Move the validator into `packages/shared` (for example `src/addon-settings.mjs` + types), with two modes: `lenient` (current runtime behaviour, unchanged warnings) and `strict` (the editor rejects instead of ignoring). `packages/patcher/src/addonSettings.ts` re-exports it so runtime behaviour stays identical.
- `packages/plugin/lib/native-host.mjs` (or the existing settings module): `addonSettings.read()` returns `{ settings, raw, hash, warnings, savedModelNames }`; `addonSettings.save({ patch, expectedHash })`.
- `packages/plugin/lib/sidecar-ui.mjs`: Routing form (type → target rows, alias rows, overflow select), inline errors, diff preview, save/revert.
- `packages/plugin/lib/native-i18n.js` / locales: strings for the 12 existing languages.

**Design and data flow.** Sidecar opens the form → native host reads `addon_settings.json` (BOM-safe) plus names-only from the custom model store → the form edits a draft → `strict` validation runs on every change:
- alias syntax `MODEL_ALIAS`; alias target must be a saved name and not an `@alias`;
- type keys must match `SUBAGENT_TYPE` and are case-folded, with duplicate keys after case-folding flagged as errors;
- every target must exist (saved name, a known `@alias`, or `inherit` for types);
- `nativeOverflowModel` must resolve to a custom model, not a native one;
- size caps.

Save sends `expectedHash` (optimistic concurrency). The host refuses if the file changed, writes `addon_settings.json.bak`, then writes atomically (temp + rename, UTF-8 without BOM), preserves untouched and unknown keys verbatim, and returns new warnings. The proxy picks up the change on the next read.

**Edge cases and risks.**
- `custom_models.json` may hold provider credentials (crypto-store). The host must expose **names only**, never keys. Verify this before building (task 2.0); if it cannot be guaranteed, use the patcher modal fallback.
- Concurrent hand edits are handled by the hash check plus a "reload" prompt.
- Renamed or deleted models leave dangling targets. Show them as errors in the editor and as a warning in `doctor` (bonus: reuse the validator in doctor).
- Strict versus lenient drift: one shared implementation, with tests asserting that lenient behaviour equals the current parser output.
- No `app.asar` writes, so S1 to S4 are untouched; S5 still holds because the file lives in the user data dir.

**Test plan.**
- `packages/shared/tests/addon-settings.test.mjs`: strict and lenient modes, cross-refs, round-trip of unknown keys.
- Patcher `addon-settings.test.ts`: the re-export still passes its existing cases unchanged.
- Plugin tests (for example `tests/addon-settings-editor.test.mjs`): read is names-only, atomic save, hash conflict, `.bak`.
- `test:ui` (sidecar Playwright) and `test:a11y` (axe in dark and light themes).
- Sequential: `test:shared` → `test:patcher` → `test:plugin` alone → `test:ui` → `test:a11y`.

**Effort.** M, about 3 to 4 days.

**Dependencies.** None hard. It benefits from item 3 (overflow events make the `nativeOverflowModel` effect visible).

**Acceptance criteria.**
- [ ] The three fields can be edited in the Agy Kit sidebar, invalid input is blocked with clear messages, and saves are atomic with a backup and conflict detection.
- [ ] Untouched keys survive byte-for-byte semantically; proxy routing reflects the change without restarting Antigravity.
- [ ] No credentials leave the host; a11y audit passes.

---

### Item 4: Reapply triggers on macOS (launchd) and Linux (systemd path units)

**Goal.** Feature parity with the Windows Startup trigger and the pacman hook: after an app update, reapply runs automatically and safely on macOS and Linux.

**Prerequisite, item 4.0 (blocking): non-Windows process guard.** Implement `listPosixProcesses()` (`ps -axo pid=,comm=,args=` with a `/proc` fallback on Linux). Classify by executable path under the resolved app root (reuse `classifyUpdateProcesses`) and **fail closed** when inspection fails, matching Windows. Without this, an unattended trigger could patch a running app (violates S1).

**Files / modules.**
- `packages/patcher/scripts/update-preflight.mjs`: POSIX process listing + classification.
- `packages/patcher/scripts/reapply.mjs`: `inspectRunningProcesses` uses the POSIX guard; autostart becomes a platform dispatcher:
  - `win32`: existing `.vbs` (unchanged);
  - `darwin`: `~/Library/LaunchAgents/com.agy-kit.reapply.plist` with `WatchPaths` on the official `Contents/Resources/app.asar`, `RunAtLoad`, and `ThrottleInterval`;
  - `linux`: `~/.config/systemd/user/agy-kit-reapply.path` (`PathChanged=<resources>/app.asar`) + `agy-kit-reapply.service` (`Type=oneshot`, `ExecStart=<node> reapply.mjs --auto --quiet --log …`), enabled through `systemctl --user enable --now` (which the user can review via `--print`).
- New templates `packages/patcher/scripts/macos/com.agy-kit.reapply.plist`, `packages/patcher/scripts/linux/agy-kit-reapply.{path,service}`; optional `dpkg` `DPkg::Post-Invoke` template next to the pacman hook.
- macOS mode: default trigger target is **the clone flow** (`macos-clone.mjs` refresh of the patched copy). In-place patching of `/Applications/Antigravity.app` is refused for unattended runs, because the signature would break.
- `install.sh`: `--install-autostart|--remove-autostart|--autostart-status` passthrough. Docs: `docs/wiki/Patch-Survival.md`.

**Design and data flow.** App update writes `app.asar` → launchd `WatchPaths` / systemd `PathChanged` fires → the service waits for file stability (size and mtime unchanged for about 10 s, at most 2 min) → `reapply --auto` → POSIX guard: running means exit `3` and a log entry, otherwise `deploy` (with backup, self-test and rollback) → item-1 ledger entry → doctor shows it. Because a blocked run does not re-fire the path unit, also run at login (`RunAtLoad` / `WantedBy=default.target`) so a later login picks it up.

**Edge cases and risks.**
- Root-owned `/opt` or `/usr/lib` installs: a user unit cannot write there. Never use `sudo` automatically. Print a system-unit or pacman/dpkg hook template plus instructions instead (the existing pacman hook model with `AGY_KIT_STATE_DIR=/var/lib/agy-kit`).
- AppImage and Flatpak have no stable `resources` path, so they are unsupported. Report that clearly.
- Event storms during package writes: debounce, stability wait and the existing `deploy.lock`.
- macOS: TCC/Gatekeeper prompts for the clone. `codesign` must be available. If the official app path moves, the agent goes stale (doctor detects this through the item-5 stale check).
- Node path changes (nvm, Homebrew upgrades): store the absolute node path and detect it as stale in doctor/repair.

**Test plan.**
- `reapply.test.ts`: injected `platform: 'darwin'|'linux'` with temp `LaunchAgents` / `systemd/user` dirs; generated plist and unit content snapshots; install, status, remove; POSIX guard blocks when a matching process exists and fails closed on `ps` failure.
- `update-preflight` tests: POSIX parsing fixtures.
- Optional CI matrix job: `plutil -lint` on macOS and `systemd-analyze verify` on Linux for the generated files.
- Sequential: `test:patcher` → `test:cli` → `test:plugin` alone. Windows regression: the existing autostart tests are unchanged.
- Manual: a Linux VM with a user-local install (`~/.local/share/Programs/antigravity`) and a macOS machine with the clone flow; simulate an update by replacing `app.asar`.

**Effort.** L, about 4 to 6 days (POSIX guard 1, launchd + clone integration 2, systemd 1.5, docs and tests 1).

**Dependencies.** 4.0 is required. It uses the item-1 ledger and item-5 stale detection (soft).

**Acceptance criteria.**
- [ ] On Linux (user install) and macOS (clone), replacing `app.asar` triggers a reapply that yields a passing self-test and a ledger entry, with no manual command.
- [ ] A running Antigravity is never patched by a trigger (exit `3` logged); inspection failure fails closed.
- [ ] Root-owned installs are never written by user units; templates and instructions are printed instead.

---

### Cleanup: untracked `runtime-verification/`

**Recommendation: add `runtime-verification/` to `.gitignore`; do not move the PNG into `docs/`.**
- It is an unreferenced live screenshot of the user's real Antigravity window and may expose conversation titles, account names or e-mails. Committed binaries also stay in git history permanently.
- The evidence it represents is already recorded in text (CHANGELOG 1.15.1 and the `compatibility.mjs` notes). From item 1 on, it lives in the local ledger and `patch compat export`, which is better evidence than a screenshot.
- If a docs image is ever wanted, add a deliberately cropped and redacted copy under `docs/wiki/images/` as a separate, reviewed change.

Change: append `runtime-verification/` to `.gitignore` (config, so a PATCH bump; ship it inside M1 instead of its own release). Effort: XS.

## 3. Dependency graph

```mermaid
flowchart LR
  C["Cleanup .gitignore"] --> M1
  I1["Item 1: ledger + doctor auto-resolve"] --> I5["Item 5: doctor --repair"]
  I1 --> I4["Item 4: launchd / systemd"]
  I40["4.0 POSIX process guard"] --> I4
  I5 -.->|"stale autostart detection"| I4
  I3["Item 3: failover timeline"] -.->|"shows overflow effect"| I2["Item 2: settings editor"]
  M1["M1"]
```

## 4. Recommended order, milestones and versions

The order deviates slightly from value ranking where the code review shows a cheaper path to the same value:

| Milestone | Scope | Why this order | Version |
| :--- | :--- | :--- | :--- |
| M1 | Item 1 + cleanup | Highest value; removes the per-release manual step; foundation for doctor and repair; makes the next Antigravity update (2.43) self-verifying. | `1.16.0` (MINOR) |
| M2 | Item 5 | Small once M1 exists; fixes the mis-wired `doctor --repair` (raw `deploy`) and gives users a one-command recovery for the S4 sidebar guarantee. | `1.17.0` (MINOR) |
| M3 | Item 3 | Data is already captured, so this is cheap, and it gives visibility before users start editing routing (M4). Can be built in parallel with M1/M2 (disjoint files). | `1.18.0` (MINOR) |
| M4 | Item 2 | New write surface; needs the names-only safety check first; benefits from M3's visibility. | `1.19.0` (MINOR) |
| M5 | Item 4.0 + item 4 | Largest effort and platform risk; needs the POSIX guard and gains from M1/M2 stale detection. | `1.20.0` (MINOR) |

Each milestone: bump the single version source (root `package.json`, propagated through `@agy-kit/shared` / vendor-shared; grep for stale strings), add a CHANGELOG entry in the existing format, update README/wiki, and run the full sequential suite (`build → test:shared → test:cli → test:patcher → test:plugin (alone) → test:gateway → test:ui → test:a11y → verify:sidebar:static`). Run the live `verify:sidebar` after any patcher change.

Total rough effort: about 13 to 18 developer-days.

## 5. First concrete task (start here)

**M1 / task 1.1: the compatibility ledger module and the structured sidebar report.** It is pure and testable, with no behaviour change yet.
1. Add `packages/patcher/scripts/compatibility-ledger.mjs` with `ledgerPath(options)`, `readLedger(options)`, `recordVerdict(options, entry)` (atomic, capped, lock-aware) and `lookup(ledger, version, archiveSha256)`.
2. Refactor `verify-sidebar.mjs` into `staticSidebarReport(options)` (returns `{ ok, results[], missingFlags[], version, resources }`). Keep `runStaticCheck()` as a thin console wrapper with identical output.
3. Add `compatibility-ledger.test.ts` and a sidebar-report unit test, then run `npm run build`, `npm run test:patcher`, and then `npm run test:plugin` on its own.
4. Next tasks: 1.2, wire `recordVerdict` into `reapply()`/`deploy()`; 1.3, merge in `compatibilityFor()`; 1.4, doctor auto-resolve and checks plus `patch compat`; 1.5, docs, `.gitignore`, version `1.16.0`.
