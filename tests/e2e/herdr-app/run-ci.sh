#!/usr/bin/env bash
set -euo pipefail

unset QASE_TESTOPS_API_TOKEN
repo=$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)
output="$repo/artifacts/herdr-evidence"
mkdir -p "$repo/artifacts"
exec bash "$repo/tests/e2e/herdr-app/prove-case.sh" "$output"
