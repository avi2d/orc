#!/usr/bin/env bash
set -euo pipefail

repo=$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)
output=${1:?Pass a new directory for the primary captures.}
proof=$(mktemp -d "${TMPDIR:-/tmp}/orc-native-proof.XXXXXXXX")
export FM_HERDR_LAB_STATE_DIR="$proof/lab-state"
export HERDR_LAB_HELPER=${HERDR_LAB_HELPER:?Set the path to the Herdr lab helper.}
export HERDR_LAB_SESSION
HERDR_LAB_SESSION=$("$HERDR_LAB_HELPER" name "${HERDR_LAB_LABEL:-orc-native}")

cleanup() {
  local status=$?
  if "$HERDR_LAB_HELPER" teardown "$HERDR_LAB_SESSION"; then
    printf 'Lab teardown verified unchanged fleet.\n'
    if [[ -n ${GITHUB_OUTPUT:-} ]]; then printf 'fleet=verified\n' >> "$GITHUB_OUTPUT"; fi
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

run_case() {
  bun --no-env-file "$repo/tests/fixtures/situations/herdr/cli.ts" case AGT-002 "$@"
}

run_case --output "$output"
run_case --output "$proof/repeat"
for theme in graphite paper; do
  capture="thread--$theme--actual.png"
  cmp "$output/$capture" "$proof/repeat/$capture"
  printf 'Repeated capture matches: '
  sha256sum "$output/$capture"
done

mkdir -p "$proof/wrong/agents"
jq '(.steps[] | select(.action.kind == "open-thread") | .expect[] | select(.kind == "question-hidden") | .kind) = "question-inside-answer"' \
  "$repo/tests/e2e/herdr-app/cases/agents/agt-002.json" > "$proof/wrong/agents/agt-002.json"
status=0
run_case --output "$proof/rejected" --cases "$proof/wrong" || status=$?
[[ $status == 1 ]]
jq -e '.caseId == "AGT-002" and (.themes | map(.theme) == ["graphite", "paper"]) and all(.themes[];
  .result.outcome == "assertion-failed" and .result.failure == {"step": 3, "assertion": "question-inside-answer"})' \
  "$proof/rejected/result.json" >/dev/null
printf 'The runner rejects the wrong expectation that opening Thread reveals the question in both themes.\n'
