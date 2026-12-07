# Troubleshooting

## First Step: Run Diagnostics

Always start with the unified diagnostic command:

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
- Alternatively, launch the Antigravity desktop app once so its bundled `agy-node` runtime is available, then re-run `install.sh` / `install.ps1`.

### 2. Antigravity Fails to Launch After an Upstream App Update

**Symptom:** Antigravity updated itself and the `app.asar` patch no longer matches.

**Fix:**
```bash
agy-kit patch restore
agy-kit update apply
```
If you only want to return to stock Antigravity immediately:
```bash
agy-kit patch restore
```

### 3. Stale `agy-kit-patch.lock` File

**Symptom:** Patch or update commands report that another patch operation is in progress even though none is running.

**Fix:**
- Verify no `agy-kit patch` or `agy-kit update` process is active.
- Remove the lock file at `~/.gemini/antigravity/agy-kit-patch.lock` (or `$ANTIGRAVITY_APP_DATA_DIR/agy-kit-patch.lock`) and re-run `agy-kit doctor`.

### 4. Gateway (`:51000`) or Proxy (`:50999`) Port Already in Use

**Symptom:** `gateway start` or `proxy start` fails with `EADDRINUSE`.

**Fix:**
- Check current service status:
  ```bash
  agy-kit gateway status
  agy-kit proxy status
  ```
- Stop stale instances cleanly:
  ```bash
  agy-kit gateway stop
  agy-kit proxy stop
  ```
- Confirm no legacy `antigravity-add-model` background process is still bound to ports `50999` or `51000`.

### 5. Duplicate Sidecar After Upgrading from `agy-powertools`

**Symptom:** Two sidecars appear or compete for state.

**Fix:**
Run `agy-kit migrate` to copy legacy data and disable the old `agy-powertools` entry in `~/.gemini/config/config.json`.

### 6. Git SHA-256 Object Format in CI or Older Git Clients

**Symptom:** `git fetch` or `actions/checkout` fails with an object-format mismatch on this repository.

**Fix:**
- Use Git `>= 2.36` (which supports SHA-256 repositories).
- In GitHub Actions workflows that check out this repo, set `GIT_DEFAULT_HASH: sha256` on the job or checkout step.
