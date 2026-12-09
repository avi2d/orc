---
kind: how-to
---
# Rehearse a SQLite home cutover

Use a disposable home before you switch a working home.
The SQLite beat can start new `scout` and `task` runs, deliver answers, and record their reports.
Do not switch a home that needs ship placement, custom starts, parked run resumption, subscriptions, the decider, or automatic merges from beat.
The SQLite CLI refuses commands it cannot run without the legacy store, including retry, stop, send-back, notes, and run cleanup.
`orc heavy` does not read task records, so it works the same on a switched home.

## Run the installed CLI proof

Clone this repository and make sure the commit you want to check is present.
Install [Bun](https://bun.com), [Git](https://git-scm.com), jq, Python 3 with [SQLite](https://sqlite.org), and [Pueue](https://github.com/Nukesor/pueue).
From the checkout, run:

```sh
bash scripts/prove-dispatch-cutover.sh <full-commit-sha>
```

The script builds the CLI from that commit in a temporary prefix.
If `bun` on `PATH` is an Orc heavy-queue wrapper or a version manager shim, set `BUN=/absolute/path/to/bun` to the installed Bun binary.
Put the native `python3` first on `PATH`, ahead of any heavy-queue wrapper or shim.
The script refuses wrappers before it runs Bun or Python.
It uses a private Orc home and Pueue socket, a worker fixture, and a [GitHub](https://github.com) command fixture.
It checks the import, an executor reservation, retries after lost replies, a question and answer, a report, and the merge limits.
It checks for at most one executor launch per beat and none on the idle beat.
The total depends on how many beats it takes to see the worker's question and completion.
The script prints those counts and the GitHub command count.
These counts are not a measurement of live [SSH](https://www.openssh.com) or GitHub HTTP traffic.
The script removes its temporary home and stops its private Pueue daemon when it exits.

## Stage and activate a copy

1. [Stop legacy task writers](legacy-file-writers.md) for the source home before taking a copy.
   Let active runs finish and settle pending branch updates.
2. Set `ORC_HOME` to the copy.
   Replace live commands and checkout paths with trial ones before running the beat.
3. Run `orc backlog migrate --json`.
   Check for `matched` and compare the task, question, answer, link, Inbox, and next-number totals with the source.
4. Run it again against the same copy.
   Check that the totals and source hash match.
   If the source changed, keep the old staging database for diagnosis and import a fresh frozen copy into an empty destination.
5. Run `orc backlog migrate --activate --json` and check for `"backend":"sqlite"`.
   This writes `dispatch.active` with the ID from the reconciled database.
   From this point, backlog and Inbox commands refuse a missing or mismatched database rather than reading task Markdown.

The copy still uses configuration from `backlog/dispatch.json` and `backlog/projects.json`.
The task Markdown, number reservations, and legacy Inbox files are an archive.
Do not restart an older CLI or any tool that writes those files.

## Point the trial at its executor

Create `dispatch-executors.json` in the dispatcher home.
For each machine you want the trial to use, give its name from `dispatch.json` and the command that reaches its executor.
For example:

```json
{"trial-runner":["ssh","trial-runner","orc"]}
```

The dispatcher appends `runner queue` to that command.
The executor machine must run the same Orc build as the dispatcher.
If an executor reports a finished run without saying how it started, the beat closes the task as failed.
Set up the executor's `machine.json` with a slot limit and an entry under `homes` for the reconciled home ID.
That entry names the Orc home path as seen by the executor and its slot limit.
Use a machine without a load limit, a project without custom instructions, and a fresh quota reading for an account of kind `none`.
Set a priority on the trial task and make sure its dependencies are closed.
Run `orc beat --json` to see the executor batch count.

For an explicit GitHub merge or branch update, put `dispatch-github.json` in the dispatcher home.
It names one target repository and base:

```json
{"hostname":"github.com","owner":"example","repo":"trial","base":"main"}
```

The write adapter checks the target and expected head before it requests a write.
A `yolo-green` merge also needs a complete changed-file comparison for the checked head.

## Recovery boundary

Before you approve a working home, save a frozen copy of the source and the exact executable and settings that can read it.
Keep both writers stopped until the import report matches and the activation marker names the database you intend to use.

If activation stops before the marker appears, check the frozen source hash and rerun the import.
If the marker exists, treat the home as switched until you establish otherwise.
If all SQLite task state still matches the frozen import and no external command ran, you can restore the saved legacy home and executable with all writers stopped.

After any SQLite change or external action, stop the beat and all writers.
Preserve the database with the SQLite backup API or copy it with its WAL while the home is stopped.
Keep executor receipts, run files, and the queue state with that backup.
Restore SQLite from a reconciled backup, or transfer the SQLite changes back to a separate legacy home and reconcile tasks, answers, numbers, attempts, and external actions there before enabling legacy writers.
There is no reverse-transfer command.
Removing `dispatch.active` alone does not roll back a task, an answer, or a queued run.
