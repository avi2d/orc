#!/bin/bash
set -euo pipefail

app_version=0.1.18
core_version=0.1.11

scratch_app_archive() {
  local url=$1 digest=$2 archive=$3 source=$4
  if [[ -n $source ]]; then
    cp -- "$source/${archive##*/}" "$archive"
  else
    curl --proto '=https' -fsSL --retry 2 --max-time 45 "$url" -o "$archive"
  fi
  printf '%s  %s\n' "$digest" "$archive" | sha256sum -c
}

scratch_app_archives() {
  local destination=$1 source=${2:-}
  scratch_app_archive "https://releases.herdr.dev/app/$app_version/herdr-app-linux-x86_64.tar.gz" \
    8a11edd79dd40b349f7286cf51910b62e21136daf8f03005a9fd2c4dc5830f83 "$destination/app.tar.gz" "$source"
  scratch_app_archive "https://releases.herdr.dev/core/$core_version/herdr-core-linux-x86_64.tar.gz" \
    3985dab684c24ec5429b621c198d36302a4ce66a3682c8f37113a9a5faa8dc39 "$destination/core.tar.gz" "$source"
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
  umask 077
  destination=${1:?Pass a new directory for the pinned scratch App archives.}
  mkdir -- "$destination"
  scratch_app_archives "$destination"
fi
