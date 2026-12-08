---
kind: reference
---
# Local adapter contract

The v1 [dispatch contract](../../packages/run/src/shared/dispatch-contract/index.ts) defines JSON messages between Orc and its adapters.
No installed command uses these schemas yet.

## Requests and responses

A request has `schema: "orc.adapter.request.v1"` and two arrays, `queries` and `commands`.
A response has `schema: "orc.adapter.response.v1"` and two arrays, `observations` and `results`.
Each query names a kind of fact and an opaque object ID.
For example, a queue adapter can identify a job without Orc parsing its ID.

Decode the whole message before writing any task state, queue entries, or observations.
The decoders reject unknown schema versions and unexpected fields in structured records.
An incompatible change needs a new schema version.

## Records and identity

| Schema | What it represents |
| --- | --- |
| `orc.task.v1` | A task waiting, assigned to an attempt, or closed with an outcome. |
| `orc.attempt.v1` | A reservation, a confirmed queue entry, a running attempt, an attempt waiting for an answer, or a finished attempt. |
| `orc.question.v1` | A versioned question that is open, answered, or withdrawn. A question asked before assignment has no attempt ID. |
| `orc.observation.v1` | A fresh or stale reading with a timestamp, or an unknown or unsupported reading with a reason. Timestamps use Unix milliseconds. |
| `orc.command-key.v1` | The home ID, task ID, attempt ID, and action ID for one intended action. |

A task ID is only unique within its home.
Use a stable home ID, not the home directory path.
A record's revision is a positive integer and is separate from the schema version.
Retry an unconfirmed action with the same command key.
A command to answer a question also carries the question ID and revision.
A new intended answer to another revision needs its own action ID.
The schema checks that a revision is present, not that it is still current.

A stale reading does not change the attempt's state by itself.
A command result returns its original key and distinguishes confirmed, rejected, unknown, and unsupported.
An unknown result does not prove that the action ran or that it is safe to start another attempt.
Adapters keep credentials out of messages and obtain them when they call a service.

## Legacy file writers

These are the writers in this repository.
Before switching a home, stop all its legacy writers, not just scheduled beat.

| Files under the home | Writers |
| --- | --- |
| `backlog/{new,taken,closed}/*.md` and `backlog/ids` | Backlog commands add, edit, plan, hold, answer, close, stop, retry, and send tasks back. Chat and the decider use backlog operations. Beat adds tasks from subscriptions, claims and starts tasks, records results, parks or retries attempts, and updates closed records. The backlog reader can also recover an interrupted file move. |
| `backlog/attention/*.json` | Beat opens and refreshes items. Attention and backlog commands, the decider, and chat record decisions or answers and withdraw items through the attention store. |
| Backlog notes, events, and PR state | The task thread appends notes. Beat and delivery code record events and PR state separately from task Markdown. |
| `runner/*.md` and per-run `task.md` | `orc runner start` writes an execution input. `orc run` copies the task input into the run directory. Neither copy is a dispatcher task record. |

The dispatcher writes task Markdown through [backlog.ts](../../packages/run/src/entities/backlog/backlog.ts), [backlog-write.ts](../../packages/run/src/entities/backlog/backlog-write.ts), and [parked-runs](../../packages/run/src/entities/parked-runs/index.ts).
The [attention store](../../packages/run/src/entities/attention/attention-store.ts) writes Inbox records.

A [custom start command](beat-runs.md#custom-start-command-inputs) receives `ORC_TASK_FILE`.
The repository does not show which external commands or editors write to that path.
Check each home's custom commands and any direct editors before switching it.
Use `orc backlog edit` for title and body changes, `orc backlog answer` for an answer, and `orc backlog close` to record a custom run's outcome.
If a writer needs a change the CLI cannot make, provide a replacement before switching.
