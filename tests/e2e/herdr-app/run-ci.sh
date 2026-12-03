#!/usr/bin/env bash
set -euo pipefail

repo=$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)
output="$repo/artifacts/herdr-evidence"
mkdir -p "$repo/artifacts"
status=0
bash "$repo/tests/e2e/herdr-app/prove-case.sh" "$output" || status=$?
publish=0
if [[ $status != 90 && -f $output/result.json ]]; then
  bun --no-env-file "$repo/tests/e2e/herdr-app/publish-qase.ts" "$output" "$(git -C "$repo" rev-parse HEAD)" || publish=$?
fi
if [[ $status != 0 ]]; then exit "$status"; fi
exit "$publish"
