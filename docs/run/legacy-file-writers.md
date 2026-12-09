---
kind: how-to
---
# Stop legacy task writers

Before switching a home to another task store, stop every writer that can change its task records.

## Stop repository writers

To stop every writer for that home, not just scheduled beat:

1. Stop each writer in the table below.

| Files under the home | Writers |
| --- | --- |
| `backlog/{new,taken,closed}/*.md` and `backlog/ids` | Backlog commands add, edit, plan, hold, answer, close, stop, retry, and send tasks back. Chat and the decider use backlog operations. Beat adds tasks from subscriptions, claims and starts tasks, records results, parks or retries attempts, and updates closed records. The backlog reader can also recover an interrupted file move. |
| `backlog/attention/*.json` | Beat opens and refreshes items. Attention and backlog commands, the decider, and chat record decisions or answers and withdraw items through the attention store. |
| Backlog notes, events, and PR state | The task thread appends notes. Beat and delivery code record events and PR state separately from task Markdown. |
| `runner/*.md` and per-run `task.md` | `orc runner start` writes an execution input. `orc run` copies the task input into the run directory. Neither copy is a dispatcher task record. |

2. Stop every caller of the code that writes task Markdown: [backlog.ts](../../packages/run/src/entities/backlog/backlog.ts), [backlog-write.ts](../../packages/run/src/entities/backlog/backlog-write.ts), and [parked-runs](../../packages/run/src/entities/parked-runs/index.ts).
3. Stop every caller of the [attention store](../../packages/run/src/entities/attention/attention-store.ts), which writes Inbox records.

## Check external writers

A [custom start command](beat-runs.md#custom-start-command-inputs) receives `ORC_TASK_FILE`.
The repository does not show which external commands or editors write to that path.

To find and replace those writers:

1. Check each home's custom commands and any direct editors before switching it.
2. Use `orc backlog edit` for title and body changes, `orc backlog answer` for an answer, and `orc backlog close` to record a custom run's outcome.
3. If a writer needs a change the CLI cannot make, provide a replacement before switching.

## Related topics

- [Rehearse a SQLite home cutover](trial-sqlite-home.md)
- [Legacy backlog import report](legacy-backlog-import.md)
- [Local adapter contract](dispatch-contract.md)
- [The backlog and the beat](backlog-and-beat.md)
