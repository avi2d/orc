---
kind: reference
---
# Legacy backlog import report

The [backlog importer](../../packages/run/src/features/importing-backlog/index.ts) reads a frozen copy of `backlog/` and loads it into a staging `dispatch.sqlite`.
`orc backlog migrate --json` stages and reconciles the copy without switching it.
Use the [cutover rehearsal](trial-sqlite-home.md) to test activation.

## What the importer reads

- Task records under `new/`, `taken/`, and `closed/`.
  The importer uses the existing task reader without its file-move recovery.
  Settle any taken or started task and recover interrupted moves with the legacy tools before making the copy.
  The importer will not invent an attempt for a legacy run or choose between duplicate task files.
- The current hold and parked questions, including answers.
  An unanswered question in a closed task or answered hold is stored as withdrawn, not reopened.
  A live hold's `until` date becomes the deadline when that whole day has passed on the importing machine's local clock, as the [attention queue](attention-queue.md) counts it.
  The importer writes the details that the dispatch records do not carry into the [SQLite](https://sqlite.org) `task_display` and `question_display` tables, which the SQLite backlog and attention commands read.
  These details include claims, starts, close and post times, parked branches, earlier holds, answer provenance, and question options, owners and recommendations.
  A closed decision gets an answered `decision` question, and a hold with no questions gets a `release-hold` question, as the SQLite commands write them.
- Parent and dependency links.
  The importer retains their task IDs even if the referenced task is absent from the copy.
- Task IDs and reservations in `ids/`.
  The next number is one greater than the greatest number counted for each project, including reservations that no longer have a task file.
  An old `task-N` record counts for its declared project.
  Projects with no imported number start at 1.

Inbox files under `attention/` are included in the import.
Notes, dispatch settings, and per-run Markdown inputs are not imported.
Settle any pending branch update under `logs/` before importing.
See [Stop legacy task writers](legacy-file-writers.md) before taking the copy.

## Read the report

| Status | Meaning |
| --- | --- |
| `matched` | Two reads of the source agree, and the tasks, questions, display details, Inbox items, and next numbers read back from SQLite match the import. The report includes the source hash, counts, and the next number per project. The question and answer counts cover the dispatch question rows, including `decision` and `release-hold` questions. |
| `blocked` | The report names the discrepancy. Do not switch to the staged database. Resolve the problem in the legacy home or take a new copy and stage it in a fresh database. |

Import into a fresh staging database, not a live home.
Importing the same copy again verifies the existing rows without replacing them.
A changed copy, a changed destination row, or an occupied destination blocks the import.
Failed imports leave no partial task data.
A matching report is evidence for the later cutover, not the cutover itself.
