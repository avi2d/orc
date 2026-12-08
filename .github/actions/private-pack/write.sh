#!/usr/bin/env bash
set -euo pipefail

if [[ -z "$PACK" ]]; then
  printf 'configured=false\n' >> "$GITHUB_OUTPUT"
  exit 0
fi

umask 077
file="$(mktemp "$RUNNER_TEMP/orc-private-pack.XXXXXX")"
printf '%s' "$PACK" > "$file"
printf 'CHECKS_SECRETS_PACK=%s\n' "$file" >> "$GITHUB_ENV"
printf 'configured=true\n' >> "$GITHUB_OUTPUT"
