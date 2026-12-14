#!/bin/sh
set -eu

is_supported_node() {
  [ "$("$1" -p "const [a,b]=process.versions.node.split('.').map(Number); a>22||(a===22&&b>=13)" 2>/dev/null || echo false)" = "true" ]
}

resolve_node_runtime() {
  case "$(uname -s)" in
    Darwin) agy_embedded="${ANTIGRAVITY_USER_DATA_DIR:-$HOME/Library/Application Support/Antigravity}/bin/agy-node" ;;
    *) agy_embedded="${ANTIGRAVITY_USER_DATA_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/Antigravity}/bin/agy-node" ;;
  esac

  if command -v node >/dev/null 2>&1; then
    node_bin=$(command -v node)
    if is_supported_node "$node_bin"; then
      printf '%s\n' "$node_bin"
      return 0
    fi
  fi

  if [ -x "$agy_embedded" ] && is_supported_node "$agy_embedded"; then
    printf '%s\n' "$agy_embedded"
    return 0
  fi

  return 1
}

download_file() {
  url=$1
  dest=$2
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL -H 'User-Agent: agy-kit-installer' "$url" -o "$dest"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$dest" --header='User-Agent: agy-kit-installer' "$url"
  else
    printf '%s\n' 'Error: curl or wget is required for remote installation.' >&2
    return 1
  fi
}

compute_sha256() {
  file=$1
  runtime=$2
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$file" | awk '{print tolower($1)}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$file" | awk '{print tolower($1)}'
  else
    "$runtime" -e "const fs=require('node:fs'),c=require('node:crypto');process.stdout.write(c.createHash('sha256').update(fs.readFileSync(process.argv[1])).digest('hex'))" "$file"
  fi
}

main() {
  agy_cmd=install
  if [ "${1-}" = '--uninstall' ]; then
    agy_cmd=uninstall
    shift
  fi

  agy_runtime=$(resolve_node_runtime || true)
  if [ -z "$agy_runtime" ]; then
    printf '%s\n' 'Error: Install Node.js 22.13 or later, or start Antigravity first.' >&2
    exit 1
  fi

  agy_root=''
  if [ -f "$0" ]; then
    agy_root=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
  fi

  if [ -n "$agy_root" ] && [ -f "$agy_root/packages/cli/bin/agy-kit.mjs" ]; then
    exec "$agy_runtime" "$agy_root/packages/cli/bin/agy-kit.mjs" "$agy_cmd" "$@"
  fi

  repo="${AGY_KIT_REPO:-EEMEEMMEEx/agy-kit}"
  case "$repo" in
    */*) ;;
    *)
      printf 'Error: Invalid AGY_KIT_REPO value: %s\n' "$repo" >&2
      exit 1
      ;;
  esac

  tmp_dir=$(mktemp -d "${TMPDIR:-/tmp}/agy-kit-install.XXXXXX")
  trap 'rm -rf "$tmp_dir"' EXIT INT TERM

  tag="${AGY_KIT_VERSION:-}"
  if [ -z "$tag" ]; then
    printf '%s\n' "[agy-kit] Resolving latest release from github.com/$repo ..."
    release_json="$tmp_dir/release.json"
    download_file "https://api.github.com/repos/$repo/releases/latest" "$release_json"
    tag=$("$agy_runtime" -e "const d=JSON.parse(require('node:fs').readFileSync(process.argv[1],'utf8'));process.stdout.write(String(d.tag_name||''))" "$release_json")
  else
    case "$tag" in
      v*) ;;
      *) tag="v$tag" ;;
    esac
  fi

  if [ -z "$tag" ]; then
    printf 'Error: Unable to resolve a release tag for %s.\n' "$repo" >&2
    exit 1
  fi
  if ! printf '%s' "$tag" | grep -Eq '^v[0-9A-Za-z][0-9A-Za-z._+-]*$'; then
    printf 'Error: Invalid release tag: %s\n' "$tag" >&2
    exit 1
  fi

  archive_name="agy-kit-$tag.tar.gz"
  base_url="https://github.com/$repo/releases/download/$tag"
  archive_path="$tmp_dir/$archive_name"
  sums_path="$tmp_dir/SHA256SUMS.txt"

  printf '%s\n' "[agy-kit] Downloading $archive_name and SHA256SUMS.txt ..."
  download_file "$base_url/$archive_name" "$archive_path"
  download_file "$base_url/SHA256SUMS.txt" "$sums_path"

  expected_hash=$(awk -v target="$archive_name" '{ name=$2; sub(/^\*/, "", name); if (name == target) { print tolower($1); exit } }' "$sums_path")
  if [ -z "$expected_hash" ]; then
    printf 'Error: SHA256SUMS.txt does not contain an entry for %s.\n' "$archive_name" >&2
    exit 1
  fi

  actual_hash=$(compute_sha256 "$archive_path" "$agy_runtime")
  if [ "$actual_hash" != "$expected_hash" ]; then
    printf 'Error: SHA-256 mismatch for %s (expected %s, got %s).\n' "$archive_name" "$expected_hash" "$actual_hash" >&2
    exit 1
  fi
  printf '%s\n' "[agy-kit] SHA-256 verified ($(printf '%.12s' "$actual_hash")...)"

  extract_dir="$tmp_dir/extract"
  mkdir -p "$extract_dir"
  tar -xzf "$archive_path" -C "$extract_dir"

  payload_dir="$extract_dir/agy-kit"
  if [ ! -d "$payload_dir" ]; then
    payload_dir="$extract_dir"
  fi

  install_dir="${AGY_KIT_HOME:-$HOME/.agy-kit}"
  rm -rf "$install_dir"
  mkdir -p "$(dirname -- "$install_dir")"
  mv "$payload_dir" "$install_dir"

  if command -v npm >/dev/null 2>&1 && [ ! -d "$install_dir/node_modules" ]; then
    printf '%s\n' "[agy-kit] Installing production dependencies into $install_dir ..."
    (cd "$install_dir" && npm ci --omit=dev --no-audit --no-fund) || printf '%s\n' 'Warning: npm ci --omit=dev failed; continuing with bundled runtime.' >&2
  fi

  rm -rf "$tmp_dir"
  exec "$agy_runtime" "$install_dir/packages/cli/bin/agy-kit.mjs" "$agy_cmd" "$@"
}

main "$@"
