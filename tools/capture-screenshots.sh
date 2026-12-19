#!/usr/bin/env bash
# Capture the four screenshots in screenshots/ from the game itself.
#
# Each image is one frame rendered by game/src/renderer.js and game/src/hud.js in headless Chrome,
# driven by the deterministic ?shot= modes in game/src/shots.js. Nothing is edited, composited or
# borrowed: the harness starts the entry's own static server, photographs the page at 1280x720 and
# re-encodes the PNG as JPEG so every file stays under the gate's 256 KiB limit.
#
#   tools/capture-screenshots.sh [port]
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
port="${1:-8137}"
node="${MAKEFUN_NODE:-node}"
chrome="${CHROME:-/usr/bin/google-chrome}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

"$node" "$here/serve.ts" --port "$port" >"$work/serve.log" 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true; rm -rf "$work"' EXIT
sleep 2

shoot() {
  local mode="$1" name="$2"
  "$chrome" --headless=new --disable-gpu --no-sandbox --hide-scrollbars \
    --window-size=1280,720 --force-device-scale-factor=1 --virtual-time-budget=3000 \
    --screenshot="$work/$name.png" "http://127.0.0.1:$port/?shot=$mode" 2>/dev/null
  python3 -I "$here/tools/to-jpeg.py" "$work/$name.png" "$here/screenshots/$name.jpg"
}

shoot cover    1-chase-canyon
shoot cockpit  2-cockpit-approach
shoot landing  3-runway-landing
shoot missions 4-mission-select

ls -l "$here/screenshots"
