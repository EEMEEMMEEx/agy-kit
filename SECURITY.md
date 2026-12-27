# Security Policy

## Supported Versions

Security updates and patches are provided for the latest minor release line of `agy-kit`:

| Version | Supported | Guidance |
| :--- | :--- | :--- |
| `2.x` (latest minor) | Yes | Current release line (single-package `src/` + `native/` layout) |
| `< 2.0.0` (v1.x) | No | Upgrade with `agy-kit update apply`; migrate existing state with `agy-kit migrate` |

## Reporting a Vulnerability

**Do not report security vulnerabilities through public GitHub issues, discussions, or pull requests.**

Report vulnerabilities privately through GitHub Private Vulnerability Reporting:

- **GitHub Security Advisories:** [Report a vulnerability](https://github.com/EEMEEMMEEx/agy-kit/security/advisories/new)

### What to Include

To help reproduce and triage the issue quickly, include:

- **Affected component:** `cli`, `core`, `installer`, `shared`, `plugin`, `patcher`, `gateway`, `patch`, `native`, or installer scripts
- **Environment:** `agy-kit` version (`agy-kit --version`), Node.js version (`node -v`), Antigravity version (when relevant), and OS/platform
- **Reproduction:** clear steps or a minimal proof-of-concept
- **Impact:** potential consequence such as arbitrary code execution, credential disclosure, privilege escalation, SSRF, local file overwrite, or symlink traversal
- **Mitigation:** any suggested fix or patch, if known

## Response & Disclosure Expectations

- **Acknowledgement:** Within **48 hours** of submission.
- **Initial Triage & Assessment:** Within **5 business days**, confirming reproducibility and severity.
- **Remediation Target:** Critical and High issues are prioritized for an immediate patch release; Moderate and Low issues are scheduled for the next maintenance release.
- **Coordinated Disclosure:** Keep vulnerability details private until a fix is released and users have had a reasonable window to update. Credit is included in release notes and advisories unless anonymity is requested.

## Security Scope & Architecture Notes

`agy-kit` runs locally on developer workstations and interacts with the Antigravity desktop application. Key security boundaries in v2:

- **Localhost Services:** The local desktop proxy (`:50999`), Model Gateway (`:51000`, dashboard `:51001`), and plugin sidecar UI are loopback-only by default (`127.0.0.1` / `localhost`) with authenticated control endpoints (`/api/kit-status`).
- **Credentials & State Isolation:** Provider API keys and gateway tokens belong in the OS credential vault or environment variables — never in repositories, diagnostics, or plaintext config. The unified schema-v2 `config.json` under the state root (`AGY_KIT_STATE_DIR`: `%LOCALAPPDATA%\agy-kit` on Windows, `~/Library/Application Support/agy-kit` on macOS, `~/.local/state/agy-kit` on Linux) rejects plaintext secret fields. Plugin configs such as `kit-config.json` live under `<AGY_KIT_APP_DATA_DIR>/plugin_data/agy-kit`.
- **Encrypted Backups:** `agy-kit backup export --encrypt` uses `AES-256-GCM` with `scrypt` (`N=16384, r=8, p=1, keyLen=32`), bounded KDF parameter validation on decrypt to prevent memory-exhaustion DoS from tampered archives, atomic writes (`0600` on non-Windows), and strict ID-matched `__REDACTED__` preservation (no positional secret leakage across unrelated provider IDs).
- **Migration & Rollback Integrity:** `agy-kit migrate` uses read-only WAL-safe SQLite snapshots (`VACUUM INTO`), atomic journaled state transitions, and crash-safe rollback bundles under `backups/rollback-v1/<id>/` until explicit `--finalize`. Tampering, unsafe path segments, or symlink traversal in migration receipts and rollback bundles is in scope.
- **Electron Patcher & Patch Engine:** `agy-kit patch` modifies local `app.asar` files under the shared `agy-kit-patch.lock` using the state-schema-3 engine in `src/features/patch/` with verified backups under `AGY_KIT_STATE_DIR/backups/patches/<deploymentId>`, drift refusal, and automatic rollback. Read-only anchor verification (`agy-patcher ast-check` from `native/patcher-cli`, with optional `--features ast-oxc`) refuses already-patched or conflicting archives while keeping `src/features/patcher/scripts/runtime-patch.mjs` as the sole write path (**S3**). Unexpected tampering or symlink traversal during patching or restoration is in scope.
- **Supply Chain & Static Analysis:** Release downloads validate `SHA256SUMS.txt` in `install.ps1` and `install.sh`. Automated CodeQL scanning, `npm audit`, Dependency Review, and Dependabot alerts are enabled on this repository.

### Out of Scope

- Vulnerabilities in upstream third-party AI model providers or the Antigravity desktop application itself (report those to the respective vendor).
- Issues requiring physical access or an existing administrative compromise of the local machine.
