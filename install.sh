#!/bin/sh
set -eu

agy_root=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
agy_cmd=install
if [ "${1-}" = '--uninstall' ]; then
  agy_cmd=uninstall
  shift
fi

case "$(uname -s)" in
  Darwin) agy_embedded="${ANTIGRAVITY_USER_DATA_DIR:-$HOME/Library/Application Support/Antigravity}/bin/agy-node" ;;
  *) agy_embedded="${ANTIGRAVITY_USER_DATA_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/Antigravity}/bin/agy-node" ;;
esac

is_supported_node() {
  [ "$("$1" -p "const [a,b]=process.versions.node.split('.').map(Number); a>22||(a===22&&b>=13)" 2>/dev/null || echo false)" = "true" ]
}

agy_runtime=''
if command -v node >/dev/null 2>&1; then
  node_bin=$(command -v node)
  if is_supported_node "$node_bin"; then
    agy_runtime=$node_bin
  fi
fi

if [ -z "$agy_runtime" ] && [ -x "$agy_embedded" ]; then
  if is_supported_node "$agy_embedded"; then
    agy_runtime=$agy_embedded
  fi
fi

if [ -z "$agy_runtime" ]; then
  printf '%s\n' 'Error: Install Node.js 22.13 or later, or start Antigravity first.' >&2
  exit 1
fi

exec "$agy_runtime" "$agy_root/packages/cli/bin/agy-kit.mjs" "$agy_cmd" "$@"
