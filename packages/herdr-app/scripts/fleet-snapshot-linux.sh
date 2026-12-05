fleet_snapshot() {
  local own_session=$1 sessions
  for sessions in "$HOME/.config/herdr/sessions" "$config/herdr/sessions"; do
    if [[ -d $sessions ]]; then
      find "$sessions" -mindepth 1 -maxdepth 1 -type d -regextype posix-extended \
        \( -name "$own_session" -o ! -regex '.*/fm-lab-[a-zA-Z0-9][a-zA-Z0-9_-]*' \) -printf 'session %p\n' || return
    fi
  done
  awk -v own_session="$own_session" -v home_sessions="$HOME/.config/herdr/sessions" \
    -v config_sessions="$config/herdr/sessions" '
    function other_lab_socket(path, root, rest, parts) {
      if (index(path, root "/") != 1) return 0
      rest = substr(path, length(root) + 2)
      if (split(rest, parts, "/") < 2) return 0
      return parts[1] != own_session && parts[1] ~ /^fm-lab-[a-zA-Z0-9][a-zA-Z0-9_-]*$/
    }
    NF >= 8 && $4 == "00010000" && $0 ~ /herdr/ {
      path = substr($0, index($0, $8))
      if (!other_lab_socket(path, home_sessions) && !other_lab_socket(path, config_sessions))
        print "socket", $4, $5, $7, path
    }
  ' /proc/net/unix
}

fleet_guard() {
  local output=$1 own_session=$2
  if ! (set -o pipefail; fleet_snapshot "$own_session" | LC_ALL=C sort -u > "$output/fleet-after.txt"); then
    printf '%s\n' 'Cannot read the final fleet inventory.' >&2
    return 90
  fi
  if ! diff -u "$output/fleet-before.txt" "$output/fleet-after.txt"; then
    printf '%s\n' 'Fleet session or socket inventory changed; stop.' >&2
    return 90
  fi
  printf '%s\n' 'Fleet session and socket inventories match.'
}
