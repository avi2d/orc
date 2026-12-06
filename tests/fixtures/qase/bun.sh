#!/usr/bin/env bash
set -euo pipefail
printf 'published evidence from %s\n' "$( < "$3/origin")"
