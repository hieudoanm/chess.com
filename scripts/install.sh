#!/usr/bin/env bash
set -euo pipefail

BASE_URL="https://github.com/hieudoanm/companion.chess.com/releases/download/latest"

ts() { date '+%Y-%m-%dT%H:%M:%S%z'; }

log()   { printf '[%s] [INFO ] %s\n' "$(ts)" "$*"; }
warn()  { printf '[%s] [WARN ] %s\n' "$(ts)" "$*" >&2; }
error() { printf '[%s] [ERROR] %s\n' "$(ts)" "$*" >&2; }
die()   { error "$*"; exit 1; }

usage() {
  cat <<'EOF'
Usage: install.sh [--chrome|--firefox] [DEST]

  --chrome     Download and unpack the MV3 extension (chess-unlocked-v3.zip)
               for Chrome/Edge/Chromium (default)
  --firefox    Download the MV2 extension (chess-unlocked-v2.xpi) for Firefox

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

download() { # url dest
  log "Downloading $1"
  curl -fsSL --retry 3 --retry-delay 2 "$1" -o "$2"
  log "Downloaded $(wc -c < "$2" | tr -d ' ') bytes"
}

# --- Chrome/Edge/Chromium (MV3 .zip, unpacked) ------------------------------
install_chrome() {
  local dir="$DEST"
  [ -z "$dir" ] && dir="$HOME/.local/share/chess-unlocked/chrome-extension"
  mkdir -p "$dir"
  local tmp
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  download "$BASE_URL/chess-unlocked-v3.zip" \
    "$tmp/chess-unlocked-v3.zip"
  unzip -q -o "$tmp/chess-unlocked-v3.zip" -d "$dir"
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
  local dir="$DEST"
  [ -z "$dir" ] && dir="$HOME/Downloads"
  mkdir -p "$dir"
  download "$BASE_URL/chess-unlocked-v2.xpi" \
    "$dir/chess-unlocked-v2.xpi"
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
