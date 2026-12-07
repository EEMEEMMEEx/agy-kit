#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js (>= 22.12) was not found in PATH. Install Node.js 22.12+ and retry." >&2
  exit 1
fi
exec node "$SCRIPT_DIR/scripts/deploy.mjs" "$@"
