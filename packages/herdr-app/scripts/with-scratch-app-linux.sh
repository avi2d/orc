#!/bin/bash
set -euo pipefail
umask 077

usage() {
  printf '%s\n' 'Usage: with-scratch-app-linux.sh --output NEW_DIRECTORY [options] [-- command [argument...]]' \
    '  --tab all|board|resources|agents|settings|inbox  (default: all)' \
    '  --theme both|graphite|paper                   (default: both for captures, graphite for commands)' \
    '  --section look|alerts|updates                 (default: look)' \
    '  --size WIDTHxHEIGHT                           (default: 1400x900)' \
    '  --fixture DIRECTORY                           (default: Board and Inbox fixture data)' \
    '  --selected-task ID                            (default: none)' \
    '  --timeout SECONDS                             (commands only: SCRATCH_APP_TIMEOUT or 600, maximum 1800)'
}

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

output=
tab=all
theme=
section=look
size=1400x900
fixture=
selected=
command_timeout=${SCRATCH_APP_TIMEOUT:-600}
while (($#)); do
  case "$1" in
    -h|--help) usage; exit 0 ;;
    --) shift; (($#)) || fail "Give a command after --."; break ;;
    --output|--tab|--theme|--section|--size|--fixture|--selected-task|--timeout)
      [[ -n ${2:-} && $2 != --* ]] || fail "Give a value for $1."
      case "$1" in
        --output) output=$2 ;;
        --tab) tab=$2 ;;
        --theme) theme=$2 ;;
        --section) section=$2 ;;
        --size) size=$2 ;;
        --fixture) fixture=$2 ;;
        --selected-task) selected=$2 ;;
        --timeout) command_timeout=$2 ;;
      esac
      shift 2 ;;
    *) usage >&2; fail "Unknown option: $1" ;;
  esac
done

[[ -n $output ]] || fail 'Pass --output with the path of a new directory.'
case "$tab" in all|board|resources|agents|settings|inbox) ;; *) fail "Unknown tab: $tab" ;; esac
timeout_seconds=120
if (($#)); then
  if [[ ! $command_timeout =~ ^[1-9][0-9]{0,3}$ ]] || (( command_timeout > 1800 )); then
    fail "Give the command timeout as whole seconds from 1 to 1800."
  fi
  timeout_seconds=$command_timeout
  theme=${theme:-graphite}
  [[ $theme != both ]] || fail "Choose graphite or paper for command mode."
else
  theme=${theme:-both}
fi
case "$theme" in both|graphite|paper) ;; *) fail "Unknown theme: $theme" ;; esac
case "$section" in look|alerts|updates) ;; *) fail "Unknown Settings section: $section" ;; esac
[[ $size =~ ^([1-9][0-9]{2,3})x([1-9][0-9]{2,3})$ ]] || fail 'Give --size as WIDTHxHEIGHT in pixels.'
width=${BASH_REMATCH[1]}
height=${BASH_REMATCH[2]}
(( width <= 3840 && height <= 2160 )) || fail 'Choose a size no larger than 3840x2160.'
[[ $(uname -sm) == 'Linux x86_64' ]] || fail 'This launcher needs x86-64 Linux, including WSL2.'
[[ -z $fixture || -d $fixture/backlog ]] || fail "No backlog directory in fixture: $fixture"
fixture_app=${ORC_SCRATCH_FIXTURE_APP:-}
if [[ -n $fixture_app ]]; then
  (($#)) || fail 'A saved App profile needs a scratch command.'
  [[ -z $fixture && -z $selected ]] || fail 'A saved App profile supplies its own data and selection.'
  fixture_app=$(realpath -e -- "$fixture_app")
  [[ -f $fixture_app/mods/orc-fixture-label/mod.json ]] || fail 'Pass a built fixture App profile.'
fi

for tool in bun bwrap curl jq python3 Xvfb xdpyinfo tar sha256sum timeout file; do
  command -v "$tool" >/dev/null || fail "Install $tool before starting the scratch App."
done
[[ -r /proc/net/unix ]] || fail 'Cannot read the host UNIX socket inventory.'
lavapipe=/usr/share/vulkan/icd.d/lvp_icd.json
[[ -r $lavapipe ]] || lavapipe=/usr/share/vulkan/icd.d/lvp_icd.x86_64.json
[[ -r $lavapipe ]] || fail 'Install the Mesa lavapipe Vulkan driver.'
bwrap --unshare-user --unshare-net --unshare-ipc --unshare-pid --ro-bind /usr /usr --ro-bind /lib /lib \
  --ro-bind /lib64 /lib64 /usr/bin/true || fail 'Bubblewrap needs permission to create user, network, IPC, and PID namespaces.'

output=$(realpath -m -- "$output")
temp_parent=$(realpath -e -- "${TMPDIR:-/tmp}")
config=${XDG_CONFIG_HOME:-$HOME/.config}
state=${XDG_STATE_HOME:-$HOME/.local/state}
for path in "$HOME/.config/herdr" "$config/herdr" "$HOME/.config/herdr-app" "${HERDR_APP_HOME:-$config/herdr-app}" \
  "$HOME/.local/state/herdr-core" "$state/herdr-core" "$HOME/.orc" "${ORC_HOME:-$HOME/.orc}"; do
  live=$(realpath -m -- "$path")
  for destination in "$output" "$temp_parent"; do
    [[ $destination != "$live" && $destination != "$live/"* ]] || fail "Refusing to write inside a live home: $live"
  done
  [[ -z $fixture_app || ( $fixture_app != "$live" && $fixture_app != "$live/"* && $live != "$fixture_app/"* ) ]] ||
    fail 'Refusing to copy a live App profile.'
done
mkdir -- "$output" || fail "Choose a new output directory with an existing parent: $output"

scripts=$(dirname "$(realpath -- "$0")")
repo=$(realpath -- "$scripts/../../..")
lab=$(mktemp -d "$temp_parent/orc-app.XXXXXXXX")

fleet_snapshot() {
  local sessions
  for sessions in "$HOME/.config/herdr/sessions" "$config/herdr/sessions"; do
    if [[ -d $sessions ]]; then
      find "$sessions" -mindepth 1 -maxdepth 1 -type d -printf 'session %p\n'
    fi
  done
  awk 'NF >= 8 && $4 == "00010000" && $0 ~ /herdr/ { print "socket", $4, $5, $7, substr($0, index($0, $8)) }' /proc/net/unix
}

cleanup() {
  local result=$1
  trap - EXIT
  if [[ -f $output/fleet-before.txt ]]; then
    if ! (set -o pipefail; fleet_snapshot | LC_ALL=C sort -u > "$output/fleet-after.txt"); then
      printf '%s\n' 'Cannot read the final fleet inventory.' >&2
      result=90
    elif ! diff -u "$output/fleet-before.txt" "$output/fleet-after.txt"; then
      printf '%s\n' 'Fleet session or socket inventory changed; stop.' >&2
      result=90
    else
      printf '%s\n' 'Fleet session and socket inventories match.'
    fi
  fi
  local artifact
  if [[ -d $lab/out && ! -L $lab/out ]]; then
    for artifact in "$lab/out/"*; do
      [[ -f $artifact && ! -L $artifact ]] || continue
      cp -- "$artifact" "$output/" || { [[ $result != 0 ]] || result=1; }
    done
  fi
  rm -rf -- "$lab" || { [[ $result != 0 ]] || result=1; }
  printf 'Output files and logs: %s\n' "$output"
  exit "$result"
}
trap 'cleanup "$?"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

mkdir -p "$lab"/{archives,app,core,bin,home/.config,orc,state,runtime,out}
app_version=0.1.18
core_version=0.1.11
fetch() {
  local url=$1 digest=$2 archive=$3
  curl --proto '=https' -fsSL --retry 2 --max-time 45 "$url" -o "$archive"
  printf '%s  %s\n' "$digest" "$archive" | sha256sum -c
}
fetch "https://releases.herdr.dev/app/$app_version/herdr-app-linux-x86_64.tar.gz" \
  8a11edd79dd40b349f7286cf51910b62e21136daf8f03005a9fd2c4dc5830f83 "$lab/archives/app.tar.gz"
fetch "https://releases.herdr.dev/core/$core_version/herdr-core-linux-x86_64.tar.gz" \
  3985dab684c24ec5429b621c198d36302a4ce66a3682c8f37113a9a5faa8dc39 "$lab/archives/core.tar.gz"
tar -xzf "$lab/archives/app.tar.gz" -C "$lab/app"
tar -xzf "$lab/archives/core.tar.gz" -C "$lab/core"
install -m 700 "$(bun --no-env-file -e 'console.log(process.execPath)')" "$lab/bin/bun"

if [[ -n $fixture_app ]]; then
  mkdir -- "$lab/home/.config/herdr-app"
  cp -R -- "$fixture_app/." "$lab/home/.config/herdr-app/"
else
  if [[ -z $fixture ]]; then
    fixture=$repo/tests/fixtures/herdr-board
    cp -R -- "$repo/tests/fixtures/herdr-inbox/replies" "$lab/orc/"
  fi
  cp -RL -- "$fixture/." "$lab/orc/"
  install -m 700 "$scripts/capture-orc/orc" "$lab/bin/orc"
fi
install -m 700 "$scripts/drive-scratch-app-linux.sh" "$lab/drive.sh"
install -m 700 "$scripts/capture-scratch-app-linux.sh" "$lab/capture.sh"
install -m 700 "$scripts/capture-view.sh" "$lab/capture-view.sh"

if [[ -z $fixture_app ]]; then
  (
    cd "$repo"
    "$lab/bin/bun" --no-env-file "$scripts/build.ts" "$lab/built"
    "$lab/bin/bun" build --target=bun "$repo/packages/run/src/bin.ts" --outdir "$lab/cli"
  )
fi

fleet_snapshot | LC_ALL=C sort -u > "$lab/fleet-before.txt"
mv -- "$lab/fleet-before.txt" "$output/fleet-before.txt"
system_mounts=()
for dir in /usr /bin /lib /lib64 /etc/fonts /etc/ld.so.cache; do
  if [[ -e $dir ]]; then system_mounts+=(--ro-bind "$dir" "$dir"); fi
done

result=0
timeout_log=$lab/sandbox-timeout.log
LC_ALL=C timeout --verbose --foreground --kill-after=5s "${timeout_seconds}s" \
  /bin/bash -c 'exec "$@" 2>&3 3>&-' _ bwrap \
  --unshare-user --unshare-net --unshare-ipc --unshare-pid --die-with-parent --new-session \
  "${system_mounts[@]}" --tmpfs /tmp --proc /proc --dev /dev --bind "$lab" /lab --chdir /lab \
  --clearenv --setenv PATH /lab/bin:/usr/bin:/bin --setenv LANG C.UTF-8 --setenv HOME /lab/home \
  --setenv XDG_CONFIG_HOME /lab/home/.config --setenv XDG_DATA_HOME /lab/data --setenv XDG_STATE_HOME /lab/state \
  --setenv XDG_RUNTIME_DIR /lab/runtime --setenv XDG_CACHE_HOME /lab/cache \
  --setenv HERDR_APP_HOME /lab/home/.config/herdr-app --setenv HC_SESSION "fm-lab-${lab##*.}" \
  --setenv HC_SOCKET /lab/state/core.sock --setenv HERDR_CORE_DIRS /lab/core --setenv ORC_HOME /lab/orc \
  --setenv SCRATCH_APP_CORE_VERSION "$core_version" --setenv TZ UTC \
  --setenv HERDR_APP_NO_SOUND 1 --setenv VK_DRIVER_FILES "$lavapipe" --setenv DISPLAY :77 \
  /bin/bash /lab/drive.sh "$app_version" "$tab" "$theme" "$section" "$width" "$height" "$selected" "${fixture_app:+saved}" "$@" \
  3>&2 2>"$timeout_log" || result=$?
if grep -q '^timeout: sending signal ' "$timeout_log"; then
  printf 'Scratch App hit the %s-second sandbox time limit; copying completed output files.\n' "$timeout_seconds" >&2
elif [[ -s $timeout_log ]]; then
  cat -- "$timeout_log" >&2
fi
cleanup "$result"
