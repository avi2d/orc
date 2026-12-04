#!/usr/bin/env bash
set -euo pipefail

repo=$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)
publisher="$repo/tests/e2e/herdr-app/publish-qase.ts"
if [[ -z ${QASE_TESTOPS_API_TOKEN:-} ]]; then
  exec bun --no-env-file "$publisher"
fi
export -n QASE_TESTOPS_API_TOKEN

if [[ ! ${GITHUB_REPOSITORY:-} =~ ^[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+$ ||
  ! ${GITHUB_RUN_ID:-} =~ ^[1-9][0-9]*$ || ! ${GITHUB_RUN_ATTEMPT:-} =~ ^[1-9][0-9]*$ ]]; then
  printf 'Qase CI reporting needs the GitHub repository, run, and attempt.\n' >&2
  exit 1
fi

jobs="repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/attempts"
check_run=
for ((attempt=GITHUB_RUN_ATTEMPT; attempt>=1; attempt--)); do
  check_run=$(gh api "$jobs/$attempt/jobs?per_page=100" --paginate \
    --jq '.jobs[] | select(.name == "herdr-app") | .check_run_url | split("/") | last')
  [[ -z $check_run ]] || break
done
if [[ ! $check_run =~ ^[1-9][0-9]*$ ]]; then
  printf 'No unique Herdr App job found in this workflow run.\n' >&2
  exit 1
fi

scratch=$(mktemp -d "${RUNNER_TEMP:?}/orc-qase.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
gh run download "$GITHUB_RUN_ID" --repo "$GITHUB_REPOSITORY" --name "artifacts-$check_run" --dir "$scratch"
unset GH_TOKEN
commit=$(git -C "$repo" rev-parse HEAD)
QASE_TESTOPS_API_TOKEN="$QASE_TESTOPS_API_TOKEN" bun --no-env-file "$publisher" "$scratch/herdr-evidence" "$commit"
