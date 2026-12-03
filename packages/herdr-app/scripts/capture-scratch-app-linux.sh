#!/bin/bash
set -euo pipefail

tab=$1 section=$2 width=$3 height=$4
out=$SCRATCH_APP_OUTPUT

call_app() {
  timeout 5s "$SCRATCH_APP_BIN" "$@"
}

app_do() {
  call_app "do" "$@"
}

capture() {
  local palette=$1 target=$2 filename=$2
  if [[ $target == settings ]]; then
    app_do app.settings --section "$section"
    filename=settings-$section
  else
    app_do layout.select --stack orc-views --child "orc-$target"
  fi
  sleep 3
  local status="$out/$filename-$palette.json"
  call_app status > "$status"
  jq -e --arg target "$target" '
    .layout == "orc" and (.errors | length == 0) and
    ((.overlays | index("frame-settings") != null) == ($target == "settings"))
  ' "$status" >/dev/null
  local shot="$out/$filename-$palette.png"
  call_app shot "$shot"
  python3 - "$shot" "$width" "$height" <<'PY'
import struct
import sys

path, width, height = sys.argv[1:]
with open(path, "rb") as stream:
    header = stream.read(24)
wanted = (int(width), int(height))
if (len(header) != 24 or header[:16] != b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"
        or struct.unpack(">II", header[16:24]) != wanted):
    sys.exit(f"{path} is not a {width}x{height} PNG")
PY
}

tabs=("$tab")
if [[ $tab == all ]]; then tabs=(board agents inbox settings); fi
for target in "${tabs[@]}"; do capture "$SCRATCH_APP_THEME" "$target"; done
