#!/usr/bin/env bash
#
# install-local.sh — Build (if needed) and install chess-unlocked from this
# checkout.
#
# Unlike install.sh (which downloads a prebuilt release), this script always
# installs artifacts produced by the local working tree, making it suitable
# for development and testing local changes.
#
# Usage:
#   ./scripts/install-local.sh [--chrome|--firefox] [DEST]
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BROWSER_DIR="$REPO_ROOT/packages/extensions/browsers"

ts() { date '+%Y-%m-%dT%H:%M:%S%z'; }

log()   { printf '[%s] [INFO ] %s\n' "$(ts)" "$*"; }
warn()  { printf '[%s] [WARN ] %s\n' "$(ts)" "$*" >&2; }
error() { printf '[%s] [ERROR] %s\n' "$(ts)" "$*" >&2; }
die()   { error "$*"; exit 1; }

usage() {
  cat <<'EOF'
Usage: install-local.sh [--chrome|--firefox] [DEST]

  --chrome     Build the MV3 extension and unpack chess-unlocked-v3.zip
               for Chrome/Edge/Chromium (default)
  --firefox    Build the MV2 extension and install chess-unlocked-v2.xpi
               for Firefox

DEST is the extension directory for --chrome, or the download directory for
--firefox.
EOF
  exit "${1:-0}"
}

# --- Parse arguments -------------------------------------------------------
MODE=chrome
DEST=""
for arg in "$@"; do
  case "$arg" in
    --chrome)  MODE=chrome ;;
    --firefox) MODE=firefox ;;
    -h|--help) usage 0 ;;
    --*)       die "Unknown flag: $arg" ;;
    *)         [ -z "$DEST" ] && DEST="$arg" || die "Unexpected argument: $arg" ;;
  esac
done

log "Detected OS: $(uname -s) ($(uname -m)), mode: $MODE"

# --- Build the extension ----------------------------------------------------
build_extension() {
  command -v pnpm >/dev/null 2>&1 || die "pnpm not found; install pnpm 12+"
  command -v make >/dev/null 2>&1 || die "make not found"
  log "Installing workspace dependencies (if needed)"
  (cd "$REPO_ROOT" && pnpm install --frozen-lockfile)
  log "Building extension package (vite + dist + artifacts)"
  (cd "$BROWSER_DIR" && make package)
  local xpi="$BROWSER_DIR/download/chess-unlocked-v2.xpi"
  local zip="$BROWSER_DIR/download/chess-unlocked-v3.zip"
  [[ -f "$xpi" ]] || die "Expected $xpi after make package"
  [[ -f "$zip" ]] || die "Expected $zip after make package"
}

# --- Chrome/Edge/Chromium (MV3 .zip, unpacked) ------------------------------
install_chrome() {
  build_extension
  local dir="$DEST"
  [ -z "$dir" ] && dir="$HOME/.local/share/chess-unlocked/chrome-extension"
  mkdir -p "$dir"
  unzip -q -o "$BROWSER_DIR/download/chess-unlocked-v3.zip" -d "$dir"
  log "Unpacked extension to $dir"
  cat <<EOF

Next steps (Chrome/Edge/Chromium):
  1. Open chrome://extensions (or edge://extensions, brave://extensions)
  2. Enable "Developer mode"
  3. Click "Load unpacked" and pick:
       $dir
EOF
}

# --- Firefox (MV2 .xpi) -----------------------------------------------------
install_firefox() {
  build_extension
  local dir="$DEST"
  [ -z "$dir" ] && dir="$HOME/Downloads"
  mkdir -p "$dir"
  cp "$BROWSER_DIR/download/chess-unlocked-v2.xpi" "$dir/chess-unlocked-v2.xpi"
  log "Installed $dir/chess-unlocked-v2.xpi"
  cat <<EOF

Next steps (Firefox):
  1. Open about:debugging#/runtime/this-firefox
  2. Click "Load Temporary Add-on…" and pick:
       $dir/chess-unlocked-v2.xpi
  For a permanent install, the .xpi must be signed — self-hosted unsigned
  extensions are not accepted by release Firefox.
EOF
}

case "$MODE" in
  chrome)  install_chrome ;;
  firefox) install_firefox ;;
esac
