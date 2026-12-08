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
scratch_root=$(mktemp -d "${RUNNER_TEMP:?}/orc-qase.XXXXXXXX")
trap 'rm -rf -- "$scratch_root"' EXIT
downloaded=false
execution=
for ((attempt=GITHUB_RUN_ATTEMPT; attempt>=1; attempt--)); do
  job=$(gh api "$jobs/$attempt/jobs?per_page=100" --paginate \
    --jq '.jobs[] | select(.name == "herdr-app") | [(.check_run_url | split("/") | last), .started_at, .conclusion] | join("|")')
  if [[ $job =~ ^[1-9][0-9]*\|[^\|]*\|skipped$ ]]; then
    printf 'Herdr App was skipped. Nothing to publish to Qase.\n'
    exit 0
  fi
  if [[ ! $job =~ ^([1-9][0-9]*)\|([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z)\|(success|failure|cancelled|timed_out)$ ]]; then
    printf 'No unique Herdr App job in attempt %s. Nothing was published to Qase.\n' "$attempt" >&2
    exit 1
  fi
  check_run=${BASH_REMATCH[1]}
  job_execution="${BASH_REMATCH[2]}|${BASH_REMATCH[3]}"
  if [[ -z $execution ]]; then execution=$job_execution; fi
  if [[ $job_execution != "$execution" ]]; then
    printf 'Herdr App ran again without evidence. Nothing was published to Qase.\n' >&2
    exit 1
  fi
  artifact_count=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/artifacts?name=artifacts-$check_run" --jq '.total_count')
  if [[ $artifact_count == 0 ]]; then continue; fi
  mkdir -p "$scratch_root/$attempt"
  gh run download "$GITHUB_RUN_ID" --repo "$GITHUB_REPOSITORY" --name "artifacts-$check_run" --dir "$scratch_root/$attempt"
  downloaded=true
  break
done
if [[ $downloaded != true ]]; then
  printf 'Could not download Herdr App evidence from any attempt. Rerun the whole workflow.\n' >&2
  exit 1
fi
scratch="$scratch_root/$attempt"
unset GH_TOKEN
if [[ ! -f $scratch/herdr-evidence/complete ]]; then
  printf '%s\n' 'Herdr App produced no publishable evidence. Nothing was published to Qase.' \
    'Check herdr-diagnostics in the Herdr App artifact for any diagnostics.' >&2
  exit 1
fi
commit=${QASE_SOURCE_COMMIT:-$(git -C "$repo" rev-parse HEAD)}
if [[ ! $commit =~ ^[0-9a-f]{40}$ ]]; then
  printf 'Qase CI reporting needs the source commit.\n' >&2
  exit 1
fi
QASE_TESTOPS_API_TOKEN="$QASE_TESTOPS_API_TOKEN" bun --no-env-file "$publisher" "$scratch/herdr-evidence" "$commit" --all
