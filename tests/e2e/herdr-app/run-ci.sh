#!/usr/bin/env bash
set -euo pipefail

unset QASE_TESTOPS_API_TOKEN
repo=$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)
scratch=$(mktemp -d "${RUNNER_TEMP:?}/orc-native.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
output="$scratch/herdr-evidence"
status=0
bash "$repo/tests/e2e/herdr-app/prove-case.sh" "$output" || status=$?

if [[ -d $output ]]; then
  mkdir -p "$repo/artifacts"
  if [[ $status == 0 ]] || { [[ $status == 1 && -f $output/result.json ]] &&
    jq -e 'any(.themes[]; .outcome != "passed")' "$output/result.json" >/dev/null; }; then
    mv -- "$output" "$repo/artifacts/herdr-evidence"
  else
    mv -- "$output" "$repo/artifacts/herdr-diagnostics"
  fi
fi
exit "$status"
