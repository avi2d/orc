fleet_snapshot() {
  local sessions
  for sessions in "$HOME/.config/herdr/sessions" "$config/herdr/sessions"; do
    if [[ -d $sessions ]]; then
      find "$sessions" -mindepth 1 -maxdepth 1 -type d -regextype posix-extended \
        ! -regex '.*/fm-lab-[a-zA-Z0-9][a-zA-Z0-9_-]*' -printf 'session %p\n'
    fi
  done
  awk -v home_sessions="$HOME/.config/herdr/sessions" -v config_sessions="$config/herdr/sessions" '
    function lab_socket(path, root, rest, parts) {
      if (index(path, root "/") != 1) return 0
      rest = substr(path, length(root) + 2)
      if (split(rest, parts, "/") < 2) return 0
      return parts[1] ~ /^fm-lab-[a-zA-Z0-9][a-zA-Z0-9_-]*$/
    }
    NF >= 8 && $4 == "00010000" && $0 ~ /herdr/ {
      path = substr($0, index($0, $8))
      if (!lab_socket(path, home_sessions) && !lab_socket(path, config_sessions))
        print "socket", $4, $5, $7, path
    }
  ' /proc/net/unix
}


fleet_guard() {
  (set -o pipefail; fleet_snapshot | LC_ALL=C sort -u > "$1/fleet-after.txt") || return 90
  diff -u "$1/fleet-before.txt" "$1/fleet-after.txt" || return 90
}
