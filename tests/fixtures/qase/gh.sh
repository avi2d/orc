#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "${TEST_QASE_CI_LOG:?}"
if [[ $1 == api ]]; then
  case $2 in
    */attempts/2/jobs?*)
      case ${TEST_QASE_CI_SCENARIO:?} in
        missing-job) exit 0 ;;
        ambiguous-job) printf '202|2026-12-06T10:00:00Z|success\n203|2026-12-06T10:00:00Z|success\n' ;;
        failed-job) printf '202|2026-12-06T11:00:00Z|failure\n' ;;
        copied-failure|mismatched-failure) printf '202|2026-12-06T10:00:00Z|failure\n' ;;
        new-success) printf '202|2026-12-06T11:00:00Z|success\n' ;;
        *) printf '202|2026-12-06T10:00:00Z|success\n' ;;
      esac ;;
    */attempts/1/jobs?*)
      case ${TEST_QASE_CI_SCENARIO:?} in
        copied-failure) printf '101|2026-12-06T10:00:00Z|failure\n' ;;
        *) printf '101|2026-12-06T10:00:00Z|success\n' ;;
      esac ;;
    */artifacts?name=artifacts-202)
      case ${TEST_QASE_CI_SCENARIO:?} in
        missing-artifact|failed-job|new-success|copied-failure|mismatched-failure) printf '0\n' ;;
        query-error) printf 'artifact query failed\n' >&2; exit 1 ;;
        *) printf '1\n' ;;
      esac ;;
    */artifacts?name=artifacts-101) printf '1\n' ;;
    *) printf 'unexpected GitHub API request\n' >&2; exit 1 ;;
  esac
elif [[ $1 == run && $2 == download ]]; then
  if [[ ${TEST_QASE_CI_SCENARIO:?} == download-error && $* == *artifacts-202* ]]; then
    printf 'download failed\n' >&2
    exit 1
  fi
  directory=""
  artifact=""
  while (($#)); do
    case $1 in
      --dir) directory=$2; shift ;;
      --name) artifact=$2; shift ;;
    esac
    shift
  done
  mkdir -p "$directory/herdr-evidence"
  touch "$directory/herdr-evidence/complete"
  printf '%s\n' "$artifact" > "$directory/herdr-evidence/origin"
else
  printf 'unexpected GitHub command\n' >&2
  exit 1
fi
