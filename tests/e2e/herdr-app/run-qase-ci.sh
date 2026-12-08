#!/usr/bin/env bash
set -euo pipefail

repo=$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)
publisher="$repo/tests/e2e/herdr-app/publish-qase.ts"
if [[ -z ${QASE_TESTOPS_API_TOKEN:-} ]]; then
  exec bun --no-env-file "$publisher"
fi
export -n QASE_TESTOPS_API_TOKEN

export QASE_PUBLISH_ATTEMPT="${GITHUB_RUN_ATTEMPT:?}"
export GITHUB_RUN_ID="${SOURCE_RUN_ID:?}"
export GITHUB_RUN_ATTEMPT="${SOURCE_RUN_ATTEMPT:?}"
export GITHUB_EVENT_NAME="${SOURCE_EVENT:?}"
export GITHUB_REF="refs/heads/${SOURCE_BRANCH:?}"
if [[ ! ${GITHUB_REPOSITORY:-} =~ ^[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+$ ||
  ! $GITHUB_RUN_ID =~ ^[1-9][0-9]*$ || ! $GITHUB_RUN_ATTEMPT =~ ^[1-9][0-9]*$ ]]; then
  printf 'Qase CI reporting needs the GitHub repository, run, and attempt.\n' >&2
  exit 1
fi
commit=${QASE_SOURCE_COMMIT:-}
if [[ ! $commit =~ ^[0-9a-f]{40}$ ]]; then
  printf 'Qase CI reporting needs the source commit.\n' >&2
  exit 1
fi

jobs="repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/attempts"
job=$(gh api "$jobs/$GITHUB_RUN_ATTEMPT/jobs?per_page=100" --paginate \
  --jq '.jobs[] | select(.name == "herdr-app") | [(.check_run_url | split("/") | last), .started_at, .conclusion] | join("|")')
if [[ $job =~ ^[1-9][0-9]*\|[^\|]*\|skipped$ ]]; then
  printf 'Herdr App was skipped. Nothing to publish to Qase.\n'
  exit 0
fi
timestamp='[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z'
if [[ ! $job =~ ^([1-9][0-9]*)\|($timestamp)\|(success|failure|cancelled|timed_out)$ ]]; then
  printf 'No unique Herdr App job in attempt %s. Nothing was published to Qase.\n' "$GITHUB_RUN_ATTEMPT" >&2
  exit 1
fi
check_run=${BASH_REMATCH[1]}
job_started=${BASH_REMATCH[2]}
attempt_started=$(gh api "$jobs/$GITHUB_RUN_ATTEMPT" --jq '.run_started_at')
if [[ ! $attempt_started =~ ^$timestamp$ ]]; then
  printf 'No source attempt start time. Nothing was published to Qase.\n' >&2
  exit 1
fi
if [[ $job_started < $attempt_started ]]; then
  printf 'Herdr App did not run in this attempt. Nothing to publish to Qase.\n'
  exit 0
fi

scratch=$(mktemp -d "${RUNNER_TEMP:?}/orc-qase.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
artifact_count=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/artifacts?name=artifacts-$check_run" --jq '.total_count')
if [[ $artifact_count == 0 ]]; then
  printf 'Herdr App ran without evidence. Nothing was published to Qase.\n' >&2
  exit 1
fi
gh run download "$GITHUB_RUN_ID" --repo "$GITHUB_REPOSITORY" --name "artifacts-$check_run" --dir "$scratch"
unset GH_TOKEN
if [[ ! -f $scratch/herdr-evidence/complete ]]; then
  printf '%s\n' 'Herdr App produced no publishable evidence. Nothing was published to Qase.' \
    'Check herdr-diagnostics in the Herdr App artifact for any diagnostics.' >&2
  exit 1
fi
QASE_TESTOPS_API_TOKEN="$QASE_TESTOPS_API_TOKEN" bun --no-env-file "$publisher" "$scratch/herdr-evidence" "$commit" --all
