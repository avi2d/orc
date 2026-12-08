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
`decodeTask`, `decodeAttempt`, and `decodeQuestion` decode record objects with the same strict field checks.

## Records and identity

| Schema | What it represents |
| --- | --- |
| `orc.task.v1` | A task waiting, assigned to an attempt, or closed with an outcome. |
| `orc.attempt.v1` | A reservation, a confirmed queue entry, a running attempt, an attempt waiting for an answer, or a finished attempt. |
| `orc.question.v1` | A versioned question that is open, answered, or withdrawn. A question asked before assignment has no attempt ID. |
| `orc.observation.v1` | A fresh or stale reading with a timestamp, or an unknown or unsupported reading with a reason. Timestamps use Unix milliseconds. |
| `orc.command-key.v1` | The home ID, task ID, attempt ID, and action ID for one intended action. |

## Task fields

A task carries its kind, machine constraint, internal flag, parent reference, split marker, creation time, and hold state.
The kinds are `ship`, `scout`, `task`, `parent`, and `decision`.
A decision task can be waiting or closed, but cannot be assigned.
Parent and dependency references contain both the home ID and task ID.
A split marker names its source, `intake` or `run`, and reason.
An active hold contains its reason, nullable deadline, nullable hold time, repeat flag, and versioned question references.
A task without an active hold has `hold: null`.
Question records hold the questions and their answers.
Creation times, hold times, and deadlines use Unix milliseconds.

## Identity and retry

A task ID is only unique within its home.
Use a stable home ID, not the home directory path.
A record's revision is a positive integer and is separate from the schema version.
Retry an unconfirmed action with the same command key.
The command key has a null attempt ID for actions without an attempt, including pre-assignment answers and chat posts for tasks closed without a claim.
Attempt records and assigned task states still require an attempt ID.
A command to answer a question also carries the question ID and revision.
A new intended answer to another revision needs its own action ID.
The schema checks that a revision is present, not that it is still current.

## Readings and results

A stale reading does not change the attempt's state by itself.
A command result returns its original key and distinguishes confirmed, rejected, unknown, and unsupported.
An unknown result does not prove that the action ran or that it is safe to start another attempt.
Adapters keep credentials out of messages and obtain them when they call a service.

## Related topics

- [Stop legacy task writers](legacy-file-writers.md)
- [The backlog and the beat](backlog-and-beat.md)
