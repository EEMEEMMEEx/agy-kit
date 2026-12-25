# Security Policy

## Supported Versions

Security updates and patches are provided for the latest minor release line of `agy-kit`:

| Version | Supported |
| :--- | :--- |
| `1.x` (latest minor) | Yes |
| `< 1.4.0` | No (please upgrade via `agy-kit update apply`) |

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues, discussions, or pull requests.**

Instead, report vulnerabilities privately using GitHub Private Vulnerability Reporting:

- **GitHub Security Advisories:** [Report a vulnerability](https://github.com/EEMEEMMEEx/agy-kit/security/advisories/new)

### What to Include

To help us reproduce and triage the issue quickly, please include:

- Affected component (`cli`, `shared`, `plugin`, `patcher`, `gateway`, or installer scripts)
- `agy-kit` version (`agy-kit --version`), Node.js version (`node -v`), and OS/platform
- Clear reproduction steps or a minimal proof-of-concept
- Potential impact (e.g., arbitrary code execution, credential disclosure, privilege escalation, SSRF, or local file overwrite)
- Any suggested mitigation or patch, if known

## Response & Disclosure Expectations

- **Acknowledgement:** Within **48 hours** of submission.
- **Initial Triage & Assessment:** Within **5 business days**, confirming reproducibility and severity.
- **Remediation Target:** Critical/High issues are prioritized for an immediate patch release; Moderate/Low issues are scheduled for the next maintenance release.
- **Coordinated Disclosure:** We ask reporters to keep vulnerability details private until a fix is released and users have had a reasonable window to update. Credit will be given in the release notes and advisory unless anonymity is requested.

## Security Scope & Architecture Notes

`agy-kit` runs locally on developer workstations and interacts with the Antigravity desktop application. Key security boundaries include:

- **Localhost Services:** The local desktop proxy (`:50999`), Model Gateway (`:51000`), and plugin sidecar UI are intended for loopback-only access (`127.0.0.1` / `localhost`) with authenticated control endpoints.
- **Credentials & API Keys:** Provider API keys and gateway tokens should be stored only in user-scoped local config files (`~/.gemini/antigravity/plugin_data/agy-kit/kit-config.json` or environment variables) and never committed to repositories or logged in diagnostics. Encrypted backups (`agy-kit backup export --encrypt`) use `AES-256-GCM` with `scrypt` (`N=16384, r=8, p=1, keyLen=32`), bounded KDF parameter validation on decrypt to prevent memory-exhaustion DoS on tampered archives, atomic writes (`0600` on non-Windows), and strict ID-matched `__REDACTED__` preservation (no positional secret leakage across unrelated provider IDs).
- **Electron Patcher & Backups:** `agy-kit patch` modifies local `app.asar` files under the shared `agy-kit-patch.lock` and preserves restorable backups in `ANTIGRAVITY_ADDON_STATE_DIR`. Read-only anchor verification (`agy-patcher ast-check` and optional `--features ast-oxc`) refuses already-patched or conflicting archives while keeping `packages/patcher/scripts/runtime-patch.mjs` as the sole write path (**S3**). Unexpected tampering or symlink traversal during patching/restoration is in scope.
- **Dependencies & Static Analysis:** Automated CodeQL scanning, `npm audit`, Dependency Review, and Dependabot alerts are enabled on this repository.

### Out of Scope

- Vulnerabilities in upstream third-party AI model providers or the Antigravity desktop application itself (report those to the respective vendor).
- Issues requiring physical access or existing administrative compromise of the local machine.
