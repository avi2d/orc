#!/bin/bash
set -euo pipefail

if [ "$#" != 1 ] || ! [[ "$1" =~ ^[0-9a-f]{40}$ ]]; then
  printf 'Usage: %s <full PR head commit SHA>\n' "$0" >&2
  exit 2
fi
commit=$1
script=$0
case "$script" in
  /*) ;;
  *) script="$PWD/$script" ;;
esac
require_tools() {
  for program in "$@"; do
    if ! command -v "$program" >/dev/null; then
      printf 'Install %s before running this proof.\n' "$program" >&2
      exit 2
    fi
  done
}
require_tools file realpath

native_executable() {
  local resolved
  [[ "$1" = /* && -f "$1" && -x "$1" ]] || return 1
  resolved=$(realpath "$1") || return 1
  case "$(uname -s):$(LC_ALL=C file -b "$resolved")" in
    Linux:ELF\ *|Darwin:Mach-O\ *) printf '%s\n' "$resolved" ;;
    *) return 1 ;;
  esac
}
refuse_bun() {
  printf 'Use BUN=/absolute/path/to/bun with a native Bun binary, not a wrapper or shim.\n' >&2
  exit 2
}
bun_path=$(native_executable "${BUN:-$(type -P bun || :)}") || refuse_bun
[[ "${bun_path##*/}" = bun ]] || refuse_bun
if ! python_path=$(native_executable "$(type -P python3 || :)"); then
  printf 'Put a native python3 first on PATH, not a wrapper or shim.\n' >&2
  exit 2
fi
require_tools git jq pueue pueued

root=$(mktemp -d "${TMPDIR:-/tmp}/orc-proof.XXXXXX")
trap 'rm -rf -- "$root"' EXIT
root=$(realpath "$root")

env -i PATH="$PATH" LANG=C LC_ALL=C SHELL=/bin/sh HOME="$root/user" \
  GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_NO_LAZY_FETCH=1 \
  /bin/bash -s -- "$root" "$commit" "${script%/*}/.." "$bun_path" "$python_path" <<'PROOF'
set -euo pipefail
root=$1
commit=$2
repo=$3
bun_path=$4
python_path=$5
export XDG_CONFIG_HOME="$root/xdg-config" XDG_DATA_HOME="$root/xdg-data" XDG_CACHE_HOME="$root/xdg-cache" TMPDIR="$root/tmp"
export ORC_HOME="$root/home" ORC_BEAT_UPDATE=off PUEUE_CONFIG_PATH="$root/pueue.yml"
export HEAVY_QUEUE_BYPASS="cutover proof uses the executor group only"
export PROBE="$root" ORC="$root/bin/orc"
export PRIVATE_PUEUE="$(command -v pueue)"
daemon=
cleanup() {
  rc=$?
  trap - EXIT
  if [ -n "$daemon" ]; then
    if [ -S "$root/queue.sock" ]; then
      if [ "$rc" != 0 ]; then
        pueue status --json | jq -c '.tasks | map({id, group, status})' >&2 || :
        pueue log --group orc-executor >&2 || :
        pueue kill --group orc-executor >/dev/null 2>&1 || :
      fi
      pueue shutdown >/dev/null 2>&1 || :
    fi
    kill "$daemon" 2>/dev/null || :
    wait "$daemon" 2>/dev/null || :
  fi
  if [ "$rc" != 0 ] && [ -f "$root/pueued.log" ]; then
    tail -30 "$root/pueued.log" >&2
  fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

mkdir -p "$HOME" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_CACHE_HOME" "$TMPDIR" "$ORC_HOME/backlog" "$root/bin" "$root/repo" "$root/executor" "$root/queue" "$root/src"
test "$(git -C "$repo" rev-parse --verify "$commit^{commit}")" = "$commit"
git -C "$repo" archive --format=tar "$commit" | tar -xf - -C "$root/src"
ln -s "$bun_path" "$root/bin/bun"
export PATH="$root/bin:$PATH"
"$bun_path" install --cwd="$root/src" --frozen-lockfile --ignore-scripts --no-env-file
"$bun_path" run --cwd="$root/src" --no-env-file packages/run/scripts/compile.ts "$ORC"
printf 'revision=%s platform=%s\n' "$commit" "$(uname -s)"
"$ORC" --version
cat >"$root/bin/pueue" <<'EOF'
#!/bin/sh
set -eu
test -S "$PROBE/queue.sock"
if [ "$1" = add ]; then
  test "$2" = --group
  test "$3" = orc-executor
fi
exec "$PRIVATE_PUEUE" --config "$PUEUE_CONFIG_PATH" "$@"
EOF
chmod +x "$root/bin/pueue"
cat >"$PUEUE_CONFIG_PATH" <<EOF
shared:
  pueue_directory: "$root/queue"
  use_unix_socket: true
  unix_socket_path: "$root/queue.sock"
EOF
pueued --config "$PUEUE_CONFIG_PATH" >"$root/pueued.log" 2>&1 &
daemon=$!
for ((i=0; i<20; i++)); do
  if test -S "$root/queue.sock" && pueue status --json >/dev/null 2>&1; then break; fi
  sleep 0.1
done
pueue status --json | jq -e '.tasks == {}' >/dev/null
git -C "$root/repo" init -q
git -C "$root/repo" -c user.name=Proof -c user.email=proof@example.invalid commit --allow-empty -qm initial
jq -n '{providers:[{id:"acme-go",credential:"pi-login",nono:{upstream:"https://llm.example.invalid/v1"}}],models:{implementer:"acme-go/coder-1",fixer:"acme-go/coder-1"}}' > "$ORC_HOME/config.json"
jq -n --arg repo "$root/repo" '{projects:[{name:"trial",checkouts:{local:$repo}}]}' > "$ORC_HOME/backlog/projects.json"
cat > "$root/bin/quota" <<'EOF'
#!/bin/sh
printf '%s\n' '{"schema":"orc.quota.v1","accounts":[{"name":"default","remainingPercent":100}]}'
EOF
cat > "$root/bin/dispatch-reach" <<'EOF'
#!/bin/sh
printf '%s\n' executor >> "$PROBE/calls"
if test -e "$PROBE/offline"; then exit 255; fi
reply=$(ORC_HOME="$PROBE/executor" "$ORC" "$@")
if [ -f "$PROBE/lose-enqueue" ] && printf '%s\n' "$reply" | jq -e 'any(.results[]; .outcome.status == "confirmed" and .outcome.value.queueId != null)' >/dev/null; then
  mv "$PROBE/lose-enqueue" "$PROBE/lost-enqueue"
  exit 255
fi
if [ -f "$PROBE/lose-finish" ] && printf '%s\n' "$reply" | jq -e 'any(.observations[]; .reading.status == "fresh" and .reading.value.state == "finished")' >/dev/null; then
  mv "$PROBE/lose-finish" "$PROBE/lost-finish"
  exit 255
fi
printf '%s\n' "$reply"
EOF
cat > "$root/bin/pi" <<'EOF'
#!/bin/sh
set -eu
if [ "$1" = auth ]; then exit 0; fi
if [ "$1" = --mode ]; then
  cat >/dev/null
  printf '%s\n' '{"id":"orc-models","type":"response","command":"get_available_models","success":true,"data":{"models":[{"provider":"acme-go","id":"coder-1","contextWindow":262144}]}}'
  exit 0
fi
test "$1" = -p
cat >/dev/null
dir=
while [ "$#" -gt 0 ]; do
  if [ "$1" = --orc-ask-dir ]; then dir=$2; break; fi
  shift
done
test -n "$dir"
printf '%s\n' '{"question":"Which plan?","blocks":true}' > "$dir/one.tmp"
mv "$dir/one.tmp" "$dir/one.ask.json"
i=0
while [ ! -f "$dir/one.reply.json" ]; do
  i=$((i+1))
  if [ "$i" -gt 120 ]; then exit 1; fi
  sleep 0.5
done
jq -er 'select(.kind=="answer") | .words' "$dir/one.reply.json" > worker-answer
printf '# Trial report\n\nThe worker received %s.\n' "$(head -1 worker-answer)" > agent-report.md
printf '%s\n' '{"type":"session","id":"0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b"}'
EOF
cat > "$root/bin/no-network" <<'EOF'
#!/bin/sh
printf '%s\n' "unexpected ${0##*/}" >> "$PROBE/calls"
exit 2
EOF
chmod +x "$root/bin/quota" "$root/bin/dispatch-reach" "$root/bin/pi" "$root/bin/no-network"
for command in gh ssh curl wget glab systemctl launchctl; do
  ln -s no-network "$root/bin/$command"
done
jq -n --arg quota "$root/bin/quota" '{machines:[{name:"local",slots:1,start:["orc","runner","start"]}],quota:{provider:"acme-go",command:[$quota],accounts:[{name:"default",kind:"none"}]}}' > "$ORC_HOME/backlog/dispatch.json"
: > "$root/calls"
printf '# Trial\n\nAsk the operator which plan to use.\n' | "$ORC" backlog add trial - --kind scout --priority 0
md="$ORC_HOME/backlog/new/trial-1.md"
before=$(cksum "$md")
staged=$("$ORC" backlog migrate --json)
printf '%s\n' "$staged" | jq -ec 'select(.status=="matched" and .tasks==1 and .backend=="legacy")'
test ! -e "$ORC_HOME/dispatch.active"
test "$before" = "$(cksum "$md")"
cp "$md" "$root/legacy.md"
printf '\nA writer changed the staged source.\n' >> "$md"
if "$ORC" backlog migrate --activate --json > "$root/changed.out" 2>&1; then exit 1; fi
grep -F 'legacy snapshot differs from the previous import' "$root/changed.out"
test ! -e "$ORC_HOME/dispatch.active"
cp "$root/legacy.md" "$md"
result=$("$ORC" backlog migrate --activate --json)
printf '%s\n' "$result" | jq -ec 'select(.status=="matched" and .tasks==1 and .backend=="sqlite")'
test "$(printf '%s\n' "$staged" | jq -r .sourceHash)" = "$(printf '%s\n' "$result" | jq -r .sourceHash)"
if "$ORC" runs cleanup --apply > "$root/cleanup.out" 2>&1; then exit 1; fi
grep -F 'cannot use a SQLite backlog yet' "$root/cleanup.out"
home_id=$(printf '%s\n' "$result" | jq -er .homeId)
jq -n --arg home "$ORC_HOME" --arg key "$home_id" '{slots:1,homes:{($key):{path:$home,slots:1}}}' > "$root/executor/machine.json"
jq -n --arg reach "$root/bin/dispatch-reach" '{local:[$reach]}' > "$ORC_HOME/dispatch-executors.json"
db="$ORC_HOME/dispatch.sqlite"
sql() {
  "$python_path" - "${2:-$db}" "$1" <<'PY'
import sqlite3,sys
with sqlite3.connect("file:"+sys.argv[1]+"?mode=ro", uri=True) as db:
    for row in db.execute(sys.argv[2]):
        print(*row, sep="|")
PY
}
marker="$ORC_HOME/dispatch.active"
printf 'not a home ID\n' > "$marker"
if "$ORC" backlog --json > "$root/invalid.out" 2>&1; then exit 1; fi
grep -F 'has no valid home ID' "$root/invalid.out"
printf '00000000-0000-4000-8000-000000000000\n' > "$marker"
if "$ORC" backlog --json > "$root/mismatch.out" 2>&1; then exit 1; fi
grep -F 'does not belong to this switched home' "$root/mismatch.out"
printf '%s\n' "$home_id" > "$marker"
mv "$db" "$db.saved"
if "$ORC" backlog --json > "$root/missing.out" 2>&1; then exit 1; fi
grep -F 'cannot open dispatch.sqlite' "$root/missing.out"
test ! -e "$db"
mv "$db.saved" "$db"
printf 'orc is not allowed to read this unrelated legacy task\n' > "$ORC_HOME/backlog/new/trial-999.md"
"$ORC" backlog --json | jq -ec '.tasks | map(.id) | select(. == ["trial-1"])'
test "$(printf '%s\n' '{"schema":"orc.adapter.request.v1","queries":[],"commands":[]}' | "$ORC" runner queue | jq -r .schema)" = orc.adapter.response.v1
executor_calls() {
  awk '$0 == "executor" { n++ } END { print n+0 }' "$root/calls"
}
beat() {
  before_beat=$(executor_calls)
  tick=$("$ORC" beat --json)
  after_beat=$(executor_calls)
  printf '%s\n' "$tick" | jq -ec --argjson count "$((after_beat-before_beat))" '
    select(.schema == "orc.dispatch.beat.v1" and .executorBatches == $count and $count <= 1)'
}
touch "$root/offline"
beat | jq -ec 'select(.executorBatches==1)'
test "$(sql 'select status from attempts')" = reserved
test "$(pueue status --json | jq '.tasks | length')" = 0
rm "$root/offline"
touch "$root/lose-enqueue"
beat | jq -ec 'select(.executorBatches==1)'
test -f "$root/lost-enqueue"
test "$(sql 'select status from attempts')" = reserved
test "$(pueue status --json | jq '.tasks | length')" = 1
question=
for ((i=0; i<30; i++)); do
  beat > "$root/tick"
  question=$(sql "select question_id from questions where status='open'")
  if [ -n "$question" ]; then break; fi
  if [ "$(sql 'select status from attempts')" = finished ]; then exit 1; fi
  sleep 0.5
done
test "$question" = ask-1
question_polls=$((i+1))
"$ORC" backlog --json | jq -ec '.tasks[] | select(.id=="trial-1") | .parked.questions'
"$ORC" backlog answer trial-1 "$question=Plan A"
touch "$root/lose-finish"
beat | jq -ec 'select(.executorBatches==1)'
for ((i=0; i<30; i++)); do
  beat > "$root/tick"
  if [ "$(sql 'select status from attempts')" = finished ]; then break; fi
  sleep 0.5
done
test -f "$root/lost-finish"
printf 'dispatch attempt=%s\n' "$(sql "select status, json_extract(record,'$.state.outcome') from attempts")"
test "$(sql "select status, json_extract(record,'$.state.outcome') from attempts")" = 'finished|succeeded'
finish_polls=$((i+1))
test "$(sql "select revision, json_extract(record,'$.state.words') from questions")" = '1|Plan A'
queue=$(pueue status --json | jq -ec '[.tasks[]] | select(length == 1) | .[0] | select(.group == "orc-executor" and .status.Done.result == "Success") | {id, group, result: .status.Done.result}')
printf 'queue=%s\n' "$queue"
test "$(printf '%s\n' "$queue" | jq -r .id)" = "$(sql "select queue_id from attempts where started = 1 and outcome = 'succeeded' and started_at is not null" "$root/executor/receipts.sqlite")"
receipt=$(sql 'select question, revision, words from answers' "$root/executor/receipts.sqlite")
test "$receipt" = 'ask-1|1|Plan A'
printf 'executor answer=%s\n' "$receipt"
test "$before" = "$(cksum "$md")"
report=$("$ORC" backlog --json | jq -er '.tasks[] | select(.status=="closed" and .outcome=="done") | .report')
test "$report" = "$(printf '%s\n' "$ORC_HOME"/runs/*/agent-report.md)"
grep -Fx 'The worker received Plan A.' "$report"
calls=$(executor_calls)
beat | jq -ec 'select(.executorBatches==0)'
test "$calls" = "$(wc -l < "$root/calls" | tr -d ' ')"
printf 'beat transport: at most 1 local executor launch per beat, 0 on idle\n'
printf 'polling: %s beats for the question, %s for completion; %s local executor launches in total\n' "$question_polls" "$finish_polls" "$calls"

merge_home="$root/merge-home"
mkdir -p "$merge_home/backlog/closed"
cp "$ORC_HOME/backlog/dispatch.json" "$merge_home/backlog/dispatch.json"
cp "$ORC_HOME/backlog/projects.json" "$merge_home/backlog/projects.json"
cat > "$merge_home/backlog/closed/trial-7.md" <<'EOF'
---
id: trial-7
title: Merge policy trial
project: trial
machine: null
created: 2026-10-27T10:00:00.000Z
depends_on: []
beat: trial-beat
taken_for: local
account: default
taken_at: 2026-10-27T10:30:00.000Z
started_at: 2026-10-27T10:31:00.000Z
start_log: trial.log
outcome: done
reason: Finished
pr: https://github.com/example/orc/pull/7
closed_at: 2026-10-27T11:00:00.000Z
---
Do not land this fixture.
EOF
printf '%s\n' '{"hostname":"github.com","owner":"example","repo":"orc","base":"main"}' > "$merge_home/dispatch-github.json"
rm "$root/bin/gh"
cat > "$root/bin/gh" <<'EOF'
#!/bin/sh
set -eu
case "$*" in
  "pr view "*)
    printf '%s\n' forge-read >> "$PROBE/calls"
    if [ "$MERGE_CASE" = red ]; then conclusion=FAILURE; else conclusion=SUCCESS; fi
    jq -nc --arg result "$conclusion" '{state:"OPEN",headRefOid:"0123456789abcdef0123456789abcdef01234567",baseRefName:"main",statusCheckRollup:[{__typename:"CheckRun",name:"test",status:"COMPLETED",conclusion:$result,startedAt:"2026-10-27T10:00:00Z"}]}'
    ;;
  "api --hostname github.com repos/example/orc/pulls/7")
    printf '%s\n' forge-read >> "$PROBE/calls"
    head=0123456789abcdef0123456789abcdef01234567
    if [ "$MERGE_CASE" = moved ]; then head=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa; fi
    jq -nc --arg head "$head" '{number:7,state:"open",merged:false,
      head:{sha:$head,ref:"trial-7",repo:{full_name:"example/orc"}},
      base:{sha:"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",ref:"main",repo:{full_name:"example/orc"}}}'
    ;;
  *"/compare/bbbbbbb"*)
    printf '%s\n' forge-read >> "$PROBE/calls"
    if [ "$MERGE_CASE" = capped ]; then
      jq -nc '{files:[range(300) | {filename:("doc-" + tostring),status:"modified"}]}'
    else
      printf '%s\n' '{"files":[{"status":"modified","filename":".github/workflows/ci.yml","patch":"+ on: push"}]}'
    fi
    ;;
  *"/compare/main..."*)
    printf '%s\n' forge-read >> "$PROBE/calls"
    jq -nc '{behind_by:1,base_commit:{sha:"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"},merge_base_commit:{sha:"cccccccccccccccccccccccccccccccccccccccc"},files:[range(300) | {filename:("doc-" + tostring)}]}'
    ;;
  *"/compare/ccccccc"*)
    printf '%s\n' forge-read >> "$PROBE/calls"
    printf '%s\n' '[{"filename":"base-only"}]'
    ;;
  *"/update-branch "*)
    test "$MERGE_CASE" = capped
    head=$(jq -er .expected_head_sha)
    printf '%s\n' "forge-update $* head=$head" >> "$PROBE/calls"
    ;;
  *) printf '%s\n' "unexpected gh $*" >> "$PROBE/calls"; exit 1 ;;
esac
EOF
chmod +x "$root/bin/gh"
merge() {
  ORC_HOME="$merge_home" "$ORC" merge trial-7 --basis "$1" --no-wait
}
refuse_merge() {
  if MERGE_CASE=$1 merge "$2" >"$root/merge.out" 2>&1; then
    printf 'Unexpected merge success for %s\n' "$1" >&2
    exit 1
  fi
  if ! grep -F "$3" "$root/merge.out"; then
    tail -20 "$root/merge.out" >&2
    exit 1
  fi
}
archive=$(cksum "$merge_home/backlog/closed/trial-7.md")
ORC_HOME="$merge_home" "$ORC" backlog migrate --activate --json | jq -ec 'select(.status=="matched" and .backend=="sqlite")'
refuse_merge no-yolo yolo-green 'has no yolo true'
test "$(awk '$1 ~ /^forge/ { n++ } END { print n+0 }' "$root/calls")" = 0
projects="$merge_home/backlog/projects.json"
jq '.projects[0].yolo = true' "$projects" > "$root/yolo.json"
mv "$root/yolo.json" "$projects"
refuse_merge restricted yolo-green "changes the workflow file .github/workflows/ci.yml, which waits for the owner's merge word"
refuse_merge capped yolo-green 'GitHub did not return the complete comparison'
refuse_merge moved yolo-green 'The comparison is not for the checked head'
refuse_merge red owner-word 'the check test is red'
if grep -E '^(forge-update|unexpected)' "$root/calls"; then exit 1; fi
MERGE_CASE=capped merge owner-word | grep -F 'requested branch update for trial-7'
grep -Fx 'forge-update api --hostname github.com -X PUT repos/example/orc/pulls/7/update-branch --input - head=0123456789abcdef0123456789abcdef01234567' "$root/calls"
if grep -q '^unexpected' "$root/calls"; then exit 1; fi
test "$(sql "select json_extract(record, '$.pendingUpdate.head') from task_display" "$merge_home/dispatch.sqlite")" = 0123456789abcdef0123456789abcdef01234567
test ! -e "$merge_home/backlog/logs/trial-7.merge"
test "$archive" = "$(cksum "$merge_home/backlog/closed/trial-7.md")"
printf 'merge: no yolo, workflow change, incomplete comparison, moved head and red check refused; owner update pinned to the checked head\n'
awk '
  $1 == "forge-read" { reads++ }
  $1 == "forge-update" { updates++ }
  END {
    printf "forge command counter: %d mock reads, %d mock branch update, 0 merges\n", reads, updates
    if (reads != 14 || updates != 1) exit 1
  }
' "$root/calls"
printf 'Task, answer, attempt, queue, report, merge limits and command counts reconciled.\n'
PROOF
