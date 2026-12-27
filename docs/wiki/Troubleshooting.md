# Troubleshooting

## First Step: Run Diagnostics

Start with the unified diagnostic command:

```bash
agy-kit doctor
```

To automatically fix common configuration and wiring issues:

```bash
agy-kit doctor --repair
```

## Common Issues

### 1. Node.js Version Too Old or Not Found

**Symptom:** `Error: Install Node.js 22.13 or later, or start Antigravity first.`

**Fix:**
- Install Node.js `>= 22.13.0` (Node 22 LTS or newer) and ensure `node` is on `PATH`.
- Alternatively, launch the Antigravity desktop app once so its bundled `agy-node` runtime is available, then re-run `install.sh` or `install.ps1`.

### 2. Antigravity Fails to Launch After an Upstream App Update

**Symptom:** Antigravity updated itself and the `app.asar` patch no longer matches.

**Fix:** Check drift first, then re-apply the local patch:

```bash
agy-kit patch reapply --check
agy-kit patch reapply
```

Or run the full update orchestration:

```bash
agy-kit patch restore
agy-kit update apply
```

To return to stock Antigravity immediately, run `agy-kit patch restore`.

### 3. Stale Lock File

**Symptom:** Patch, update, or migration commands report that another operation is in progress even though none is running.

**Fix:**
- Confirm no `agy-kit patch`, `agy-kit update`, or `agy-kit migrate` process is active.
- Remove the shared patch lock at `<AppData>/agy-kit-patch.lock` (default `~/.gemini/antigravity/agy-kit-patch.lock`; override with `AGY_KIT_APP_DATA_DIR`).
- For keyed operations, remove only the stale lock under `<StateRoot>/run/<scope>.lock` (`AGY_KIT_STATE_DIR`).
- Re-run `agy-kit doctor` after clearing the stale lock.

### 4. Gateway (`:51000`) or Proxy (`:50999`) Port Already in Use

**Symptom:** `gateway start` or `proxy start` fails with `EADDRINUSE`.

**Fix:**
- Check service status:
  ```bash
  agy-kit gateway status
  agy-kit proxy status
  ```
- Stop stale instances cleanly:
  ```bash
  agy-kit gateway stop
  agy-kit proxy stop
  ```
- Confirm no legacy background process is still bound to ports `50999`, `51000`, or the dashboard port `51001`.

### 5. Duplicate Sidecar or Interrupted Legacy Migration

**Symptom:** Two sidecars appear, compete for state, or a migration stopped before completion.

**Fix:**
- Preview pending migration actions: `agy-kit migrate --dry-run`.
- Resume an interrupted migration: `agy-kit migrate --resume`.
- Roll back to v1 state before finalizing: `agy-kit migrate --rollback-v1 --dry-run`, then `agy-kit migrate --rollback-v1`. If live v2 gateway data diverged, pass `--confirm-db-snapshot-loss` only when you accept losing those writes.
- After verifying the migration, remove the rollback bundle with `agy-kit migrate --finalize`.
- Run `agy-kit doctor` to confirm the old plugin entry is disabled.

### 6. Backup Import Skips Secrets or Fails to Decrypt

**Symptom:** Imported settings keep existing secret values, or an encrypted backup cannot be read.

**Fix:**
- Redacted exports contain `__REDACTED__` for secret fields; import skips them by default. Pass `--overwrite-redacted` to replace local secrets with the backup values.
- Use the same passphrase passed to `agy-kit backup export --encrypt --passphrase <pw>`; a wrong passphrase fails authenticated decryption.
- Preview the import with `agy-kit backup import <file> --dry-run`.

### 7. Git SHA-256 Object Format in CI or Older Git Clients

**Symptom:** `git fetch` or `actions/checkout` fails with an object-format mismatch on this repository.

**Fix:**
- Use Git `>= 2.36` (which supports SHA-256 repositories).
- In GitHub Actions workflows that check out this repo, set `GIT_DEFAULT_HASH: sha256` on the job or checkout step.
