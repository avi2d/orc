#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "${TEST_QASE_CI_LOG:?}"
if [[ -n ${QASE_TESTOPS_API_TOKEN:-} ]]; then
  printf 'GitHub must not receive the Qase token.\n' >&2
  exit 1
fi
if [[ $1 == api && $2 == --method && $3 == POST ]]; then
  exit 0
elif [[ $1 == api ]]; then
  endpoint=$2
  shift 2
  query=
  while (($#)); do
    case $1 in
      --jq) query=$2; shift ;;
    esac
    shift
  done
  case $endpoint in
    */attempts/2/jobs?*)
      started=2026-12-06T11:00:00Z
      conclusion=success
      case ${TEST_QASE_CI_SCENARIO:?} in
        missing-job) printf '{"jobs":[]}' | jq -r "$query"; exit 0 ;;
        skipped) conclusion=skipped ;;
        failed-job) conclusion=failure ;;
        cancelled-job) conclusion=cancelled ;;
        timed-out-job) conclusion=timed_out ;;
        copied-success|copied-failure)
          started=2026-12-06T10:00:00Z
          if [[ $TEST_QASE_CI_SCENARIO == copied-failure ]]; then conclusion=failure; fi ;;
      esac
      job=$(jq -nc --arg conclusion "$conclusion" --arg started "$started" \
        '{name:"herdr-app", check_run_url:"https://api.github.com/repos/example/orc/check-runs/202", run_attempt:2, started_at:$started, conclusion:$conclusion}')
      if [[ $TEST_QASE_CI_SCENARIO == ambiguous-job ]]; then
        jq -nr --argjson job "$job" '{jobs:[$job,$job]}' | jq -r "$query"
      else
        jq -nr --argjson job "$job" '{jobs:[$job]}' | jq -r "$query"
      fi ;;
    */attempts/1/jobs?*)
      conclusion=success
      case ${TEST_QASE_CI_SCENARIO:?} in
        earlier-skipped) conclusion=skipped ;;
        copied-failure) conclusion=failure ;;
      esac
      jq -nc --arg conclusion "$conclusion" \
        '{jobs:[{name:"herdr-app", check_run_url:"https://api.github.com/repos/example/orc/check-runs/101", run_attempt:1, started_at:"2026-12-06T10:00:00Z", conclusion:$conclusion}]}' | jq -r "$query" ;;
    */attempts/2)
      case ${TEST_QASE_CI_SCENARIO:?} in
        attempt-query-error) printf 'attempt query failed\n' >&2; exit 1 ;;
        invalid-attempt-start) printf '{"run_started_at":null}' ;;
        *) printf '{"run_started_at":"2026-12-06T11:00:00Z"}' ;;
      esac | jq -r "$query" ;;
    */artifacts?name=artifacts-202)
      case ${TEST_QASE_CI_SCENARIO:?} in
        missing-artifact|earlier-skipped|copied-success|copied-failure) printf '{"total_count":0}' ;;
        query-error) printf 'artifact query failed\n' >&2; exit 1 ;;
        *) printf '{"total_count":1}' ;;
      esac | jq -r "$query" ;;
    */artifacts?name=artifacts-101) printf '{"total_count":1}' | jq -r "$query" ;;
    *) printf 'unexpected GitHub API request\n' >&2; exit 1 ;;
  esac
elif [[ $1 == run && $2 == download ]]; then
  if [[ ${TEST_QASE_CI_SCENARIO:?} == download-error ]]; then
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
  if [[ $TEST_QASE_CI_SCENARIO != diagnostics-only ]]; then
    touch "$directory/herdr-evidence/complete"
  fi
  printf '%s\n' "$artifact" > "$directory/herdr-evidence/origin"
else
  printf 'unexpected GitHub command\n' >&2
  exit 1
fi
