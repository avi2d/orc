#!/bin/bash
set -euo pipefail

app_version=$1 tab=$2 theme=$3 section=$4 width=$5 height=$6 selected=$7
shift 7
app=/lab/app/herdr-app/herdr-app
app_socket=$HERDR_APP_HOME/herdr-app.sock
out=/lab/out

call_app() {
  timeout 5s "$app" "$@"
}

app_do() {
  call_app "do" "$@"
}

verify_sockets() {
  python3 - "$app_pid" "$app" "$app_socket" "$HERDR_CORE_DIRS/herdr-core" "$HC_SOCKET" <<'PY'
import glob
import os
import sys

app_pid, app, app_socket, core, core_socket = sys.argv[1:]
with open("/proc/net/unix") as stream:
    rows = [line.split() for line in stream]

for path, executable, processes in [
    (app_socket, app, [f"/proc/{app_pid}"]),
    (core_socket, core, glob.glob("/proc/[0-9]*")),
]:
    listening = {f"socket:[{row[6]}]" for row in rows if len(row) == 8 and row[7] == path and row[3] == "00010000"}
    for process in processes:
        try:
            if os.readlink(process + "/exe") != executable:
                continue
            if any(os.readlink(fd) in listening for fd in glob.glob(process + "/fd/*")):
                print(f"{path} is held by {executable} (PID {process.split('/')[-1]})")
                break
        except OSError:
            continue
    else:
        sys.exit(f"No listener at {path} owned by {executable}")
PY
}

export ORC_LAUNCHED_MAIN=/lab/cli/bin.js ORC_BUNDLED_APP_DIR=/lab/built ORC_CAPTURE_REAL=/lab/bin/orc-real
cat > "$ORC_CAPTURE_REAL" <<'SH'
#!/bin/bash
exec /lab/bin/bun --no-env-file /lab/cli/bin.js "$@"
SH
chmod 700 "$ORC_CAPTURE_REAL"
mkdir -p "$HERDR_APP_HOME" /tmp/.X11-unix
chmod 1777 /tmp/.X11-unix
printf '{}\n' > "$HERDR_APP_HOME/keys.json"
"$ORC_CAPTURE_REAL" app install
if [[ -d /lab/overlay ]]; then cp -R /lab/overlay/. "$HERDR_APP_HOME/"; fi
cmp /lab/built/layouts/orc.json "$HERDR_APP_HOME/layouts/orc.json" >/dev/null || [[ -e /lab/overlay/layouts/orc.json ]]
shared=$HERDR_APP_HOME/shared.json
[[ -f $shared ]] || printf '{}\n' > "$shared"
jq --arg task "$selected" '."frame.welcomed" = "finished" | if $task != "" then ."orc.board.selected" = $task else . end' \
  "$shared" > "$shared.tmp"
mv "$shared.tmp" "$shared"
jq -n --arg version "$app_version" '{last_run: $version, presented: []}' > "$HERDR_APP_HOME/update-notes.json"
jq -n --argjson w "$width" --argjson h "$height" '{state: "windowed", bounds: [30, 30, $w, $h]}' > "$HERDR_APP_HOME/window.json"

Xvfb "$DISPLAY" -screen 0 "$((width + 100))x$((height + 100))x24" -nolisten tcp -noreset -ac > "$out/xvfb.log" 2>&1 &
xvfb_ready() { timeout 1s xdpyinfo > "$out/display.txt" 2>/dev/null; }
for _ in {1..30}; do xvfb_ready && break; sleep .1; done
xvfb_ready || { echo "Xvfb did not start; see xvfb.log." >&2; exit 1; }

app_pid=
verified=
cleanup() {
  if [[ -n $app_pid && $verified == "$app_pid" ]]; then app_do window.close >/dev/null 2>&1 || :; fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

start_app() {
  local palette=$1 appearance=dark
  [[ $palette != paper ]] || appearance=light
  jq -n --arg appearance "$appearance" --arg theme "$palette" \
    '{appearance: $appearance, theme: $theme, telemetry: false}' > "$HERDR_APP_HOME/settings.json"
  "$app" > "$out/app-$palette.log" 2>&1 &
  app_pid=$!
  for _ in {1..120}; do
    if [[ -S $app_socket && -S $HC_SOCKET ]] && verify_sockets > "$out/sockets-$palette.txt" 2>&1; then
      verified=$app_pid
      return
    fi
    kill -0 "$app_pid" 2>/dev/null || break
    sleep .15
  done
  echo "The App or core did not open a private socket; see app-$palette.log." >&2
  return 1
}

run_theme() {
  local palette=$1
  shift
  start_app "$palette"
  app_do layout.switch --name orc
  app_do app.theme --name "$palette"
  export SCRATCH_APP_BIN=$app SCRATCH_APP_PID=$app_pid SCRATCH_APP_OUTPUT=$out SCRATCH_APP_THEME=$palette
  "$@"
  app_do window.close
  for _ in {1..50}; do kill -0 "$app_pid" 2>/dev/null || break; sleep .1; done
  if kill -0 "$app_pid" 2>/dev/null; then
    echo "The App did not exit after window.close; see app-$palette.log." >&2
    return 1
  fi
  wait "$app_pid"
  verified=
}

if (($# == 0)); then
  set -- /bin/bash /lab/capture.sh "$tab" "$section" "$width" "$height"
fi
if [[ $theme == both ]]; then
  run_theme graphite "$@"
  run_theme paper "$@"
else
  run_theme "$theme" "$@"
fi
