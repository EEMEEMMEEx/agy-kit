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

blood_platform_tag() {
  agy_blood_os=$(uname -s 2>/dev/null || printf 'Linux')
  case "$agy_blood_os" in
    Darwin) agy_blood_os='darwin' ;;
    MINGW*|MSYS*|CYGWIN*|Windows_NT) agy_blood_os='win32' ;;
    *) agy_blood_os='linux' ;;
  esac
  agy_blood_arch=$(uname -m 2>/dev/null || printf 'x86_64')
  case "$agy_blood_arch" in
    x86_64|amd64|AMD64) agy_blood_arch='x64' ;;
    arm64|aarch64|ARM64) agy_blood_arch='arm64' ;;
    i386|i686|x86) agy_blood_arch='ia32' ;;
    armv7*|arm*) agy_blood_arch='arm' ;;
    *) agy_blood_arch='x64' ;;
  esac
  printf '%s-%s\n' "$agy_blood_os" "$agy_blood_arch"
}

blood_binary_name() {
  case "$1" in
    win32-*) printf 'agy-kit.exe\n' ;;
    *) printf 'agy-kit\n' ;;
  esac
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

# Normalizes an install directory: collapses trailing separators without
# corrupting filesystem roots such as "/" or "C:\".
normalize_install_dir() {
  agy_norm=${1-}
  while :; do
    case "$agy_norm" in
      /) break ;;
      */) agy_norm=${agy_norm%/} ;;
      *) break ;;
    esac
  done
  case "$agy_norm" in
    [A-Za-z]:*)
      while :; do
        case "$agy_norm" in
          [A-Za-z]:) break ;;
          *\\) agy_norm=${agy_norm%\\} ;;
          *) break ;;
        esac
      done
      case "$agy_norm" in
        [A-Za-z]:) agy_norm="$agy_norm\\" ;;
      esac
      ;;
  esac
  printf '%s\n' "$agy_norm"
}

assert_not_symlink() {
  agy_path=$1
  if [ -L "$agy_path" ]; then
    printf 'Error: AGY_KIT_HOME (%s) is a symbolic link. Point AGY_KIT_HOME at a real directory instead.\n' "$agy_path" >&2
    exit 1
  fi
}

directory_is_empty() {
  [ -d "$1" ] || return 1
  agy_entries=$(ls -A "$1" 2>/dev/null) || return 1
  [ -z "$agy_entries" ]
}

# A directory may be replaced only when it carries the agy-kit marker or looks
# like a legacy agy-kit payload (CLI entrypoint + package.json name).
is_agy_kit_installation() {
  agy_candidate=$1
  if [ -e "$agy_candidate/.agy-kit-install" ]; then
    return 0
  fi
  [ -f "$agy_candidate/packages/cli/bin/agy-kit.mjs" ] || return 1
  [ -f "$agy_candidate/package.json" ] || return 1
  "$agy_runtime" -e "const fs=require('node:fs');try{const p=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));process.exit(p&&p.name==='agy-kit'?0:1)}catch(e){process.exit(1)}" "$agy_candidate/package.json"
}

# Refuses to touch an existing directory that is not an agy-kit installation.
# Runs before anything is deleted or moved.
assert_replaceable_install_dir() {
  agy_target=$1
  if [ ! -e "$agy_target" ]; then
    return 0
  fi
  if directory_is_empty "$agy_target"; then
    return 0
  fi
  if is_agy_kit_installation "$agy_target"; then
    return 0
  fi
  printf 'Error: AGY_KIT_HOME (%s) already exists and is not an agy-kit installation.\n' "$agy_target" >&2
  printf '%s\n' '       Refusing to delete it. Set AGY_KIT_HOME to another directory, or remove it manually and re-run.' >&2
  exit 1
}

write_install_marker() {
  agy_payload=$1
  agy_version=$2
  agy_stamp=$(date -u '+%Y-%m-%dT%H:%M:%SZ' 2>/dev/null || printf 'unknown')
  {
    printf '%s\n' '# agy-kit installation marker. Do not edit.'
    printf '%s\n' 'name=agy-kit'
    printf 'version=%s\n' "$agy_version"
    printf 'installed_at=%s\n' "$agy_stamp"
  } > "$agy_payload/.agy-kit-install"
}

# Transactional swap: stage the payload as <dir>.new.<id>, move the previous
# installation to <dir>.old.<id>, activate the new payload, then drop .old.
# Any failure after the previous installation moved aside restores it.
replace_install_dir() {
  agy_payload=$1
  agy_target=$2
  agy_id="$$-$(date +%s)"
  agy_parent=$(dirname -- "$agy_target")
  agy_new="$agy_target.new.$agy_id"
  agy_old="$agy_target.old.$agy_id"

  mkdir -p "$agy_parent"
  rm -rf "$agy_new" "$agy_old"

  if ! mv "$agy_payload" "$agy_new"; then
    rm -rf "$agy_new"
    printf 'Error: unable to stage the new installation at %s.\n' "$agy_new" >&2
    exit 1
  fi

  if [ -e "$agy_target" ] || [ -L "$agy_target" ]; then
    # Revalidate immediately before moving in case the target changed during download/extraction.
    assert_not_symlink "$agy_target"
    assert_replaceable_install_dir "$agy_target"
    if ! mv "$agy_target" "$agy_old"; then
      rm -rf "$agy_new"
      printf 'Error: unable to move the existing installation aside (%s); nothing was changed.\n' "$agy_old" >&2
      exit 1
    fi
    if ! mv "$agy_new" "$agy_target"; then
      printf 'Error: unable to activate the new installation at %s; rolling back.\n' "$agy_target" >&2
      if mv "$agy_old" "$agy_target"; then
        rm -rf "$agy_new"
      else
        printf 'Error: rollback failed. The previous installation is preserved at %s and the new payload at %s.\n' "$agy_old" "$agy_new" >&2
      fi
      exit 1
    fi
    if [ ! -L "$agy_old" ] && { directory_is_empty "$agy_old" || is_agy_kit_installation "$agy_old"; }; then
      rm -rf "$agy_old"
    else
      printf 'Warning: preserved unexpected backup directory at %s.\n' "$agy_old" >&2
    fi
  else
    if ! mv "$agy_new" "$agy_target"; then
      rm -rf "$agy_new"
      printf 'Error: unable to move the new installation into %s.\n' "$agy_target" >&2
      exit 1
    fi
  fi
}

main() {
  agy_cmd=install
  dry_run=0
  allow_temp_download=0
  json_mode=0
  payload_override=''
  target_home=''
  state_dir=''

  if [ "${1-}" = '--uninstall' ]; then
    agy_cmd=uninstall
    shift
  elif [ "${1-}" = 'Uninstall' ]; then
    agy_cmd=uninstall
    shift
  elif [ "${1-}" = 'Install' ]; then
    agy_cmd=install
    shift
  fi

  # Extract bootstrap flags while keeping all remaining arguments in order.
  saved_args_count=$#
  idx=0
  set -- "$@" --__agy_end__
  while [ "$1" != '--__agy_end__' ]; do
    tok="$1"
    shift
    case "$tok" in
      --dry-run)
        dry_run=1
        ;;
      --allow-temp-download)
        allow_temp_download=1
        ;;
      --json)
        json_mode=1
        set -- "$@" "$tok"
        ;;
      --payload-dir)
        payload_override="${1-}"
        [ "$1" != '--__agy_end__' ] && shift
        ;;
      --payload-dir=*)
        payload_override="${tok#--payload-dir=}"
        ;;
      --home)
        target_home="${1-}"
        [ "$1" != '--__agy_end__' ] && shift
        ;;
      --home=*)
        target_home="${tok#--home=}"
        ;;
      --state-dir)
        state_dir="${1-}"
        [ "$1" != '--__agy_end__' ] && shift
        ;;
      --state-dir=*)
        state_dir="${tok#--state-dir=}"
        ;;
      *)
        set -- "$@" "$tok"
        ;;
    esac
    idx=$((idx + 1))
    [ "$idx" -gt $((saved_args_count + 2)) ] && break
  done
  [ "${1-}" = '--__agy_end__' ] && shift

  agy_root=''
  if [ -f "$0" ]; then
    agy_root=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
  fi

  local_blood_cli=''
  local_cli=''
  agy_blood_tag=$(blood_platform_tag)
  agy_blood_bin=$(blood_binary_name "$agy_blood_tag")
  if [ -n "$payload_override" ]; then
    if [ "${AGY_USE_NODE_CLI:-0}" != '1' ]; then
      if [ -x "$payload_override/bin/blood/$agy_blood_tag/$agy_blood_bin" ]; then
        local_blood_cli="$payload_override/bin/blood/$agy_blood_tag/$agy_blood_bin"
      fi
    fi
    if [ -f "$payload_override/bin/agy-kit.mjs" ]; then
      local_cli="$payload_override/bin/agy-kit.mjs"
    elif [ -f "$payload_override/packages/cli/bin/agy-kit.mjs" ]; then
      local_cli="$payload_override/packages/cli/bin/agy-kit.mjs"
    elif [ -z "$local_blood_cli" ]; then
      printf 'Error: --payload-dir (%s) does not contain bin/blood/%s/%s, bin/agy-kit.mjs or packages/cli/bin/agy-kit.mjs.\n' "$payload_override" "$agy_blood_tag" "$agy_blood_bin" >&2
      exit 1
    fi
  elif [ -n "$agy_root" ]; then
    if [ "${AGY_USE_NODE_CLI:-0}" != '1' ]; then
      if [ -x "$agy_root/bin/blood/$agy_blood_tag/$agy_blood_bin" ]; then
        local_blood_cli="$agy_root/bin/blood/$agy_blood_tag/$agy_blood_bin"
      elif [ -x "$agy_root/target/blood/$agy_blood_bin" ]; then
        local_blood_cli="$agy_root/target/blood/$agy_blood_bin"
      fi
    fi
    if [ -f "$agy_root/packages/cli/bin/agy-kit.mjs" ]; then
      local_cli="$agy_root/packages/cli/bin/agy-kit.mjs"
    elif [ -f "$agy_root/bin/agy-kit.mjs" ]; then
      local_cli="$agy_root/bin/agy-kit.mjs"
    fi
  fi

  if [ "$dry_run" -eq 1 ] && [ -z "$local_cli" ] && [ -z "$local_blood_cli" ] && [ "$allow_temp_download" -eq 0 ]; then
    repo="${AGY_KIT_REPO:-EEMEEMMEEx/agy-kit}"
    tag="${AGY_KIT_VERSION:-latest (remote resolution deferred)}"
    case "$tag" in
      latest*) ;;
      v*) ;;
      *) tag="v$tag" ;;
    esac
    raw_dir="${AGY_KIT_HOME:-${target_home:-$HOME}/.agy-kit}"
    target_install_dir=$(normalize_install_dir "$raw_dir")
    archive_pattern="https://github.com/$repo/releases/download/<tag>/agy-kit-<tag>.tar.gz"
    if [ "$json_mode" -eq 1 ]; then
      printf '{"ok":true,"mode":"remote-dry-run","dryRun":true,"networkAttempted":false,"writesPerformed":false,"cliPlan":"DEFERRED","reason":"requires local payload or --payload-dir","action":"%s","repo":"%s","version":"%s","targetInstallDir":"%s","archivePattern":"%s","checksumStep":"SHA256SUMS.txt"}\n' \
        "$agy_cmd" "$repo" "$tag" "$target_install_dir" "$archive_pattern"
    else
      printf '%s\n' '[agy-kit] Remote bootstrap dry-run (no network, no download, no writes)'
      printf '  Action: %s\n' "$agy_cmd"
      printf '  Repo: %s\n' "$repo"
      printf '  Version: %s\n' "$tag"
      printf '  Target AGY_KIT_HOME: %s\n' "$target_install_dir"
      printf '  Archive URL: %s\n' "$archive_pattern"
      printf '%s\n' '  Verification: SHA256SUMS.txt'
      printf '%s\n' '  CLI Plan: DEFERRED (requires local payload or --payload-dir)'
    fi
    exit 0
  fi

  agy_runtime=$(resolve_node_runtime || true)

  if [ -n "$local_blood_cli" ]; then
    if [ -n "$agy_runtime" ] && [ -z "${AGY_NODE_BIN:-}" ]; then
      AGY_NODE_BIN="$agy_runtime"
      export AGY_NODE_BIN
    fi
    if [ "$dry_run" -eq 1 ]; then
      set -- --dry-run "$@"
    fi
    if [ -n "$target_home" ]; then
      set -- --home "$target_home" "$@"
    fi
    if [ -n "$state_dir" ]; then
      set -- --state-dir "$state_dir" "$@"
    fi
    exec "$local_blood_cli" "$agy_cmd" "$@"
  fi

  if [ -z "$agy_runtime" ]; then
    printf '%s\n' 'Error: Install Node.js 22.13 or later, or start Antigravity first.' >&2
    exit 1
  fi

  if [ -n "$local_cli" ]; then
    if [ "$dry_run" -eq 1 ]; then
      set -- --dry-run "$@"
    fi
    if [ -n "$target_home" ]; then
      set -- --home "$target_home" "$@"
    fi
    if [ -n "$state_dir" ]; then
      set -- --state-dir "$state_dir" "$@"
    fi
    exec "$agy_runtime" "$local_cli" "$agy_cmd" "$@"
  fi

  repo="${AGY_KIT_REPO:-EEMEEMMEEx/agy-kit}"
  case "$repo" in
    */*) ;;
    *)
      printf 'Error: Invalid AGY_KIT_REPO value: %s\n' "$repo" >&2
      exit 1
      ;;
  esac

  install_dir=$(normalize_install_dir "${AGY_KIT_HOME:-$HOME/.agy-kit}")
  assert_not_symlink "$install_dir"
  assert_replaceable_install_dir "$install_dir"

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

  write_install_marker "$payload_dir" "$tag"
  if [ -e "$install_dir" ] && [ -n "$(ls -A "$install_dir" 2>/dev/null || true)" ]; then
    printf '%s\n' "[agy-kit] Replacing existing installation at $install_dir ..."
  fi
  replace_install_dir "$payload_dir" "$install_dir"

  if command -v npm >/dev/null 2>&1 && [ ! -d "$install_dir/node_modules" ]; then
    printf '%s\n' "[agy-kit] Installing production dependencies into $install_dir ..."
    (cd "$install_dir" && npm ci --omit=dev --no-audit --no-fund) || printf '%s\n' 'Warning: npm ci --omit=dev failed; continuing with bundled runtime.' >&2
  fi

  rm -rf "$tmp_dir"
  exec "$agy_runtime" "$install_dir/packages/cli/bin/agy-kit.mjs" "$agy_cmd" "$@"
}

main "$@"
