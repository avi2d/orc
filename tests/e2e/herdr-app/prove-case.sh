#!/usr/bin/env bash
set -euo pipefail

unset QASE_TESTOPS_API_TOKEN
repo=$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)
output=${1:?Pass a new directory for the primary captures.}
mode=${2:-}
if [[ $# -gt 2 || ( -n $mode && $mode != --all ) ]]; then
  printf 'Usage: prove-case.sh NEW_DIRECTORY [--all]\n' >&2
  exit 2
fi
proof=$(mktemp -d "${TMPDIR:-/tmp}/orc-native-proof.XXXXXXXX")
export FM_HERDR_LAB_STATE_DIR="$proof/lab-state"
export HERDR_LAB_HELPER=${HERDR_LAB_HELPER:?Set the path to the Herdr lab helper.}
export HERDR_LAB_SESSION
HERDR_LAB_SESSION=$("$HERDR_LAB_HELPER" name "${HERDR_LAB_LABEL:-orc-native}")
ready_to_publish=false

cleanup() {
  local status=$?
  if "$HERDR_LAB_HELPER" teardown "$HERDR_LAB_SESSION"; then
    printf 'Lab teardown verified unchanged fleet.\n'
    rm -rf -- "$proof"
    if [[ $ready_to_publish == true ]]; then touch "$output/complete" || status=90; fi
  else
    status=90
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
uptime_ms() {
  local uptime
  read -r uptime _ </proc/uptime
  printf '%s\n' "$(( 10#${uptime/./} * 10 ))"
}

started=$(uptime_ms)
"$HERDR_LAB_HELPER" provision "$HERDR_LAB_SESSION"
printf 'Herdr lab start: %s ms\n' "$(( $(uptime_ms) - started ))"
export ORC_SCRATCH_FIXTURE_ARCHIVES="$proof/archives"
started=$(uptime_ms)
bash "$repo/packages/herdr-app/scripts/scratch-app-archives-linux.sh" "$ORC_SCRATCH_FIXTURE_ARCHIVES"
printf 'Scratch App archives: %s ms\n' "$(( $(uptime_ms) - started ))"
cli="$repo/tests/fixtures/situations/herdr/cli.ts"
if [[ ${GITHUB_ACTIONS:-} == true || $mode == --all ]]; then
  case_ids=$(bun --no-env-file "$cli" cases)
else
  case_ids=ORC-1
fi

mkdir -- "$output"
proof_status=0
while IFS= read -r id; do
  [[ $id =~ ^ORC-[1-9][0-9]*$ ]]
  if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then printf 'Native case: %s\n' "$id" >> "$GITHUB_STEP_SUMMARY"; fi
  status=0
  bun --no-env-file "$cli" case "$id" --output "$output/$id" || status=$?
  [[ $status -le 1 && -f $output/$id/result.json ]] || exit 90
  if [[ $status != 0 ]]; then proof_status=$status; fi
done <<< "$case_ids"

status=0
bun --no-env-file "$cli" case ORC-1 --output "$proof/rejected" --reject-wrong-assertion || status=$?
[[ $status == 1 ]]
jq -e '.caseId == "ORC-1" and (.themes | map(.theme) == ["graphite", "paper"]) and all(.themes[];
  .outcome == "assertion-failed" and (.frames[-1] |
    .step == 3 and .frame == 1 and ([.checks[] | select(.passed | not) | [.element, .visible]] == [["Question under the answer", false]])))' \
  "$proof/rejected/result.json" >/dev/null
printf 'The runner rejects the wrong expectation that opening Thread reveals the question in both themes.\n'
ready_to_publish=true
exit "$proof_status"
