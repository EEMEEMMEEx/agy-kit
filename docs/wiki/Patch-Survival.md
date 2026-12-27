# Keeping the patch across Antigravity updates

This page records the update-survival options, why one was chosen, and the local-only commands that implement them. It applies to the **standalone Electron Antigravity desktop app** on Windows, which this repository patches at `%LOCALAPPDATA%\Programs\antigravity\resources` with restore data under `AGY_KIT_STATE_DIR` (default `%LOCALAPPDATA%\agy-kit`).

The v2 declarative patch engine (`src/features/patch/`, state schema 3) stores state under `AGY_KIT_STATE_DIR/state/patch/<deploymentId>/state.json` and backups under `AGY_KIT_STATE_DIR/backups/patches/<deploymentId>/`. The patcher scripts used by `--reapply` keep per-deployment restore data under `AGY_KIT_STATE_DIR/deployments/<id>`.

The Antigravity updater replaces `resources\app.asar`, `app.asar.unpacked` and possibly `bin\language_server.exe` as one install. It does not preserve a patched archive, so any update removes the hooks until the patch is applied again. The updater keeps the app version in the archive's `package.json`; the patch state records that version plus SHA-256 fingerprints of the archive, unpacked directory and language-server binary.

## Approaches compared

| Approach | Pros | Cons | Risk | Verdict |
| --- | --- | --- | --- | --- |
| Fixed offsets or line-number edits | Smallest patch, fastest to write | Any minified build shift breaks or corrupts bytes; no reliable anchor | High: silent corruption or crash | Rejected. The patcher uses a TypeScript AST and VM syntax check, not offsets. |
| Anchored AST matching (`runtime-patch.mjs`) | Tolerates line shifts, reformatting and minor vendored additions; refuses unknown layouts before writing; never evaluates vendor code | Upstream refactors of `app.whenReady`, `startLanguageServer` or `baseLsArgs` need a new adapter | Low: failure is explicit and pre-write | **Keep and extend** with a compatibility table, post-patch self-test, and state-schema-3 engine (`src/features/patch/`). |
| Manual `--reapply` after each update | Simple, explicit, no background process; restores from the verified pristine backup for repeat patches and preserves earlier backups | Easy to forget; patch is absent between the update and the next run | Low | **Recommended baseline**, implemented as `install.ps1 --reapply` / `--auto` and `agy-kit patch reapply`. |
| Per-user logon trigger (Startup folder) running `--auto` | Automatic after an update at the next logon; no administrator rights; never starts/stops Antigravity; local log; idempotent skip when already patched | If the app is already running, it blocks with exit code `3` and writes nothing; an update installed mid-session waits until the app closes and the next logon or a manual reapply | Low-medium: only verified state is written; running-process guard; no network | **Recommended trigger**, implemented with `--install-autostart`. |
| Background watcher or repeating scheduled task | Detects an update shortly after the app closes, without waiting for logon | Long-lived process or elevated task; needs lock/race handling for an app relaunch; more moving parts and log noise | Medium | Not default. Use only if updates must be caught mid-session; `--auto` is safe to call from a task or watcher later. |
| Launch shim or wrapper that checks then starts Antigravity | Checks immediately before launch | Changes the user's launch path; a shim must launch the app, which this tool deliberately never does; shortcuts and file associations can bypass it | High | Rejected: conflicts with the "never stop or launch Antigravity" constraint. |
| Disable, block or write-protect the vendor updater | Patch cannot be overwritten | Leaves the user on a vulnerable/unsupported version; vendor updater and installer mutexes may break; unrelated update flows fail | High | Rejected. Never disable updates as a patch-preservation trick. |
| External overlay / side-load instead of editing `app.asar` | Cleanest separation from vendor files | The standalone app loads `app.asar` directly; injecting another overlay needs a launcher, fuse/command-line changes or app edits; not supported by this installer | High | Rejected for code. Use external user data for settings/models instead. |
| User-level settings/models outside the app directory | Updates replace only the app directory; models, keys and provider config survive | Data is not included in the app backup; back it up with `agy-kit backup` | Low | **Already implemented**: `~/.gemini/antigravity`, `~/.gemini/config`, `plugin_data`. Self-test asserts the paths are outside the app directory. |
| Version compatibility table + post-patch self-test | Makes supported layouts explicit, warns on untested versions, verifies the installed archive and hooks after replacement and rolls back on failure | Static checks are not a live chat/GUI test; a future layout still needs maintenance | Low | **Recommended**, implemented in `src/features/patcher/scripts/compatibility.mjs` and `selfTest()` in `src/features/patcher/scripts/deploy.mjs`; recorded by `compatibility-ledger.mjs`. |

## Recommendation

Use the hybrid already implemented here:

1. **Anchored AST patching** with fail-closed preflight and transactional swap/rollback.
2. **Idempotent `--reapply` / `--auto`** for manual recovery and for automation.
3. **A per-user logon trigger** (Startup folder, no admin) that runs `--auto` hidden, skips when current, and re-applies after an update.
4. **Backup preservation**: every distinct app-version backup stays under `deployments/<id>/backups`; the v2 patch engine stores verified backups under `backups/patches/<deploymentId>/`. Reapply never deletes an older version's backup. Only an explicit `patch restore` removes the managed state and backups.
5. **External user data** (already outside the app): custom models, identities, provider config and plugin data are never under `resources` and are not touched by reapply.
6. **Version table + self-test** after every apply; a failed self-test rolls the swap back. The v2 engine also refuses drift, verifies backups, and never patches twice.

Backups are full copies of the pre-patch resources (about 249 MB for the audited 2.41.1 install, dominated by `language_server.exe`). Keeping every version is intentional; remove old backup directories manually only if disk space matters and the corresponding app version is no longer needed.

A background watcher was deliberately not made the default: the extra resident process and app-relaunch race are not worth it when a logon trigger plus one manual command already covers normal updates. The one-shot command is safe to reuse from a Task Scheduler repetition or a future watcher if needed.

## Version compatibility table

The table is informational; every run still validates the actual anchors. A newer minor release with the same layout is accepted with an `untested` compatibility warning; an unknown layout fails with `UNSUPPORTED_RUNTIME` before any file changes. `agy-kit patch compat show` displays the local verification ledger.

| Antigravity | Layout | Anchored hooks | Status / evidence |
| --- | --- | --- | --- |
| `<= 2.31.x` | Inline endpoint literals in `dist/languageServer.js` | `startLanguageServer(port, csrf, options)`; literal `--api_server_url` / `--cloud_code_endpoint` in the startup args array | Recognized; historical 2.0.6 / 2.17.0 verification notes |
| `2.32.x - 2.33.x` | `dist/lsDefaults.js` `baseLsArgs` with four options and plain `--csrf_token` entries | Top-level `require('./lsDefaults')`; literal `baseLsArgs(opts)` return array; exported HTTPS endpoint constants | Verified on 2.32.1 / 2.33.0 (earlier adapter) |
| `2.34.x - 2.39.x` | `dist/lsDefaults.js` `baseLsArgs` with three options and conditional CSRF spread | Same shared-defaults checks; only the vetted `csrfToken` spread; unknown spreads/endpoint overrides refused | Verified on 2.35.2 |
| `2.40.1 - 2.43.x` | `dist/lsDefaults.js` `baseLsArgs` with optional `httpServerPort` and `csrfToken` spreads | Shared-defaults checks plus vetted `httpServerPort` / `String(opts.httpServerPort)` spread | Verified on 2.40.1, 2.41.1 (2026-12-15), 2.42.0 (2026-12-21, 12/12 self-tests + live CDP 4-entry sidebar check), 2.43.0 (2026-12-24, 12/12 self-tests), and 2.43.1 (2026-12-25, 12/12 self-tests + live CDP 4-entry sidebar check) |
| Other / `2.44+` | Unknown | Still validated by anchored AST preflight | `untested` warning; deploy only if all anchors validate |

On 2026-12-15 the installed standalone **2.41.1** archive was verified read-only against its original backup (`SHA-256 e9b27e4583b0809d7a9b209b09553bb65b31beb0e8b9ebc1857ca0a85fe1f123`). The live patched archive hash matched the recorded patch state (`82204c9639eb34a765c830cd2e8e02980bcc73c6d126d3e13e471bdaf21554ff`) and the post-patch self-test passed.

## Drift states and exit codes

`reapply` (aliases: `--reapply`, `--auto`) first runs the read-only self-test:

| Status | Meaning | Reapply action |
| --- | --- | --- |
| `patched` + self-test PASS | Current archive, unpacked files and binary match verified state; backup verifies | Skip, no writes, exit `0` |
| `unpatched` | Recognized app, no patch state | Create a verified original backup, patch, self-test |
| `updated` | App version differs from recorded state (Antigravity replaced files) | Preserve older backups, create a new backup for the new version, patch from the new vendor files, self-test |
| `restored` | Same version, current bytes equal the saved original | Reapply from the clean vendor files |
| `drifted` | Same version changed outside the installer | Refuse (`REAPPLY_REFUSED`), no writes |
| `unmanaged` | Runtime hooks exist without valid state | Refuse, no writes |
| `invalid` | State/manifest invalid | Refuse, no writes |

Additional exit codes: `3` = Antigravity or its language server is running (or process identity is unverifiable) so nothing was written; `1` = anchor failure, self-test failure, invalid backup, or usage error. A running-process block only warns to close Antigravity; it never stops or launches it.

## What the post-patch self-test checks

`deploy.mjs --self-test` and the automatic post-apply check are read-only and do not require compiled addon files:

- patch state signature and schema, `state.patched` SHA-256 fingerprints (archive, unpacked tree, binary), and installed version;
- the original backup inside the deployment's `backups/<backupId>` against its recorded SHA-256 fingerprints;
- every `app.asar` member against its recorded integrity hash and size;
- exactly one runtime marker and valid JavaScript in `dist/main.js`, `dist/languageServer.js` and `dist/preload.js`, with each expected hook present;
- the packaged preload contains the sidebar flag guard (`enable-plugins`, `enable-sidebar-redesign`, `enable-sidecars`), covering **New Conversation**, **Automations** and **Plugins**;
- all packaged `dist/modelPatch` modules exist, parse, and resolve every relative `require`;
- the optional fixed-port marker requires port `50999`;
- the compatibility classification for the installed app version;
- user models/settings and restore data resolve outside the app directory.

On apply, the self-test runs after the swap while the previous files are still in staging. If it fails, the swap is rolled back automatically and the command reports `SELF_TEST_FAILED`. If anchors are missing, `runtime-patch.mjs` fails during preflight with `UNSUPPORTED_RUNTIME` and `Automatic rollback: no application files were changed`; nothing was written and no backup was removed.

## External user data (already outside the app)

These paths survive Antigravity updates and are not touched by reapply:

| Data | Default path |
| --- | --- |
| Custom models and Google account credentials | `~/.gemini/antigravity/custom_models.json` |
| Native custom model identities | `~/.gemini/antigravity/custom_model_identities.json` |
| App/plugin settings | `~/.gemini/config/config.json` |
| Agy Kit plugin data and provider config | `~/.gemini/antigravity/plugin_data/agy-kit` (migrated legacy plugin data is consolidated here) |
| Patch restore data (backups, state) | `%LOCALAPPDATA%\agy-kit\deployments\<id>` on Windows (or under `AGY_KIT_STATE_DIR`); v2 patch engine state lives in `state/patch/<deploymentId>/` with backups in `backups/patches/<deploymentId>/` |

`AGY_KIT_STATE_DIR` overrides the restore-data root and `AGY_KIT_APP_DATA_DIR` overrides the app data root. Back both up with `agy-kit backup export` rather than relying on the app-directory backup.

## Commands (Windows / PowerShell 7)

Run from the repository root. The first time, build the patcher:

```powershell
npm install
npm run build
```

Read-only drift/status checks:

```powershell
.\install.ps1 --check
.\install.ps1 --check --json
node .\bin\agy-kit.mjs patch self-test --json
agy-kit patch reapply --check
```

Manual reapply after closing Antigravity (never stops/launches it):

```powershell
.\install.ps1 --reapply
# alias:
.\install.ps1 --auto
# direct equivalents:
node .\src\features\patcher\scripts\reapply.mjs --auto
agy-kit patch reapply
```

`--reapply`/`--auto` is patch-only and cannot be combined with `--all`, `--plugin` or `--gateway`; run a normal `.\install.ps1 --all` separately if a full reinstall is wanted. `--reapply` intentionally skips when the app patch is already current; to deploy a new Agy Kit addon build while the Antigravity version is unchanged, run `.\install.ps1 --patch` (or `--all`), which starts from the verified pristine backup and repacks it.

The running-process guard is Windows-only. On macOS/Linux close Antigravity manually before reapply; the command prints that warning and applies the patch without attempting to stop or launch the app.

Install the per-user logon trigger (hidden Startup-folder launcher, no admin):

```powershell
.\install.ps1 --reapply --install-autostart
.\install.ps1 --reapply --autostart-status
.\install.ps1 --reapply --remove-autostart

# Equivalent CLI commands
agy-kit patch reapply --install-autostart
agy-kit patch reapply --autostart-status
agy-kit patch reapply --remove-autostart
```

The launcher writes `agy-kit-patch-reapply.vbs` in the current user's Startup folder and appends to `<StateRoot>\reapply.log` (Windows default `%LOCALAPPDATA%\agy-kit\reapply.log`). It runs the same local Node entry point with `--auto --quiet --log ...`; it performs no network call and contains no telemetry. Re-run `--install-autostart` if the repository, Node.js or Antigravity install moves, because the launcher embeds their absolute paths.

Optional administrator alternative when a Task Scheduler entry is preferred over the Startup folder (not required; a standard user cannot create an `ONLOGON` task). Run from an elevated PowerShell:

```powershell
$action = 'powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "C:\path\to\agy-kit\install.ps1" --auto --quiet'
schtasks /Create /TN "Agy Kit Patch Reapply" /SC ONLOGON /RL LIMITED /F /TR $action
schtasks /Query /TN "Agy Kit Patch Reapply" /FO LIST
schtasks /Delete /TN "Agy Kit Patch Reapply" /F
```

## Verification

```powershell
npm run test:patcher
npm run test:cli
npm run release:check
```

Covered by automated tests: compatibility classification, drift/update/unpatched states, skip idempotency, backup preservation across updates, anchor failure without writes, running-process and unavailable-process-check blocks, post-swap self-test rollback, logon launcher content/removal, and `install.ps1` flag routing.

Quick read-only post-update verification covering all four sidebar entries (`New Conversation`, `Automations`, `Plugins`, `Agy Kit`) without launching Antigravity:

```powershell
.\install.ps1 --check
npm run verify:sidebar:static
# With Antigravity running through the Agy Kit launcher, the live DOM check is:
npm run verify:sidebar
```
