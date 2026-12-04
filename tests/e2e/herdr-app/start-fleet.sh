#!/usr/bin/env bash
set -euo pipefail

session=ci-fleet
HERDR_SESSION="$session" perl -MPOSIX=setsid -e 'setsid() >= 0 or exit 1; exec @ARGV' \
  herdr server --session "$session" >/dev/null 2>&1 &
for _ in $(seq 1 300); do
  if herdr status --json --session "$session" | jq -e '.server.running' >/dev/null 2>&1; then exit 0; fi
  sleep 0.2
done
printf 'The stand-in fleet session did not start.\n' >&2
exit 1
