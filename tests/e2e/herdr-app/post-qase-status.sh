#!/usr/bin/env bash
set -euo pipefail

gh api --method POST "repos/${GITHUB_REPOSITORY:?}/statuses/${SOURCE_COMMIT:?}" \
  -f state="${STATE:?}" -f context=qase -f target_url="${TARGET_URL:?}" \
  -f description="Qase evidence publication"
