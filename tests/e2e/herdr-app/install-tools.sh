#!/usr/bin/env bash
set -euo pipefail

sudo apt-get update -qq
sudo apt-get install -y --no-install-recommends bubblewrap fontconfig fonts-dejavu-core libegl1 libxkbcommon-x11-0 mesa-vulkan-drivers perl python3-pil tesseract-ocr tesseract-ocr-eng x11-utils xclip xdotool xvfb
sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0 >/dev/null
tools="${RUNNER_TEMP:?Run this inside a GitHub Actions job.}/herdr-tools"
mkdir -p "$tools"
herdr="$tools/herdr"
helper="$tools/fm-herdr-lab.sh"
curl --proto '=https' -fsSLo "$herdr" https://github.com/herdrdev/herdr/releases/download/v0.7.3/herdr-linux-x86_64
curl --proto '=https' -fsSLo "$helper" https://raw.githubusercontent.com/avi2d/firstmate-lean/cdaf33307f0269276d444ad770bd616ef63cf584/bin/fm-herdr-lab.sh
printf '%s  %s\n' 043ef43ecbabda28465dcff1eec3184518150d567b8b8f20cda9c6c88770641d "$herdr" f76b94aeb2e2d005550a2b5fa3c924292276347b049d3ebbdf24cbaf4c3522de "$helper" | sha256sum -c
chmod u+x "$herdr" "$helper"
printf '%s\n' "$tools" >> "$GITHUB_PATH"
printf 'HERDR_LAB_HELPER=%s\n' "$helper" >> "$GITHUB_ENV"
