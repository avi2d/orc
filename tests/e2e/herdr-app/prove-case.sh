#!/usr/bin/env bash
set -euo pipefail

unset QASE_TESTOPS_API_TOKEN
repo=$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)
output=${1:?Pass a new directory for the primary captures.}
proof=$(mktemp -d "${TMPDIR:-/tmp}/orc-native-proof.XXXXXXXX")
export FM_HERDR_LAB_STATE_DIR="$proof/lab-state"
export HERDR_LAB_HELPER=${HERDR_LAB_HELPER:?Set the path to the Herdr lab helper.}
export HERDR_LAB_SESSION
HERDR_LAB_SESSION=$("$HERDR_LAB_HELPER" name orc-native)

cleanup() {
  local status=$?
  if "$HERDR_LAB_HELPER" teardown "$HERDR_LAB_SESSION"; then
    printf 'Lab teardown verified unchanged fleet.\n'
    rm -rf -- "$proof"
  else
    status=90
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
"$HERDR_LAB_HELPER" provision "$HERDR_LAB_SESSION"
if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then printf 'Native case: ORC-1\n' >> "$GITHUB_STEP_SUMMARY"; fi

run_case() {
  bun --no-env-file "$repo/tests/fixtures/situations/herdr/cli.ts" case ORC-1 "$@"
}

run_case --output "$output"

status=0
run_case --output "$proof/rejected" --reject-wrong-assertion || status=$?
[[ $status == 1 ]]
jq -e '.caseId == "ORC-1" and (.themes | map(.theme) == ["graphite", "paper"]) and all(.themes[];
  .outcome == "assertion-failed" and (.frames[-1] |
    .step == 3 and .frame == 1 and ([.checks[] | select(.passed | not) | [.element, .visible]] == [["Question under the answer", false]])))' \
  "$proof/rejected/result.json" >/dev/null
printf 'The runner rejects the wrong expectation that opening Thread reveals the question in both themes.\n'
