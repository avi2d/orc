#!/usr/bin/env bash
set -euo pipefail
if [[ -z ${QASE_TESTOPS_API_TOKEN:-} ]]; then
  printf 'publication skipped without token\n'
  exit 0
fi
printf 'published evidence from %s\n' "$( < "$3/origin")"
printf 'commit=%s run=%s attempt=%s event=%s ref=%s\n' "$4" "$GITHUB_RUN_ID" "$GITHUB_RUN_ATTEMPT" "$GITHUB_EVENT_NAME" "$GITHUB_REF"
printf 'publication_attempt=%s\n' "${QASE_PUBLISH_ATTEMPT:-}"
