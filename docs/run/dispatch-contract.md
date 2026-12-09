---
kind: reference
---
# Local adapter contract

The v1 [dispatch contract](../../packages/run/src/shared/dispatch-contract/index.ts) defines JSON messages between Orc and its adapters.
The executor accepts v1 requests on the existing `orc runner queue` standard input.
Installed backlog and attention commands use the legacy store until you [activate SQLite for that home](trial-sqlite-home.md).
On an activated home, `orc beat` uses the SQLite [transition rules](#transition-rules) and delivers commands to configured executors.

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

## Proposal readings

Both repository adapters answer `{kind: "proposal", objectId}`.
The object ID is the provider's proposal URL, opaque to core readers.
A fresh or stale proposal reading carries a `ProposalV1` value.
The decoder rejects a proposal value with any field beyond those below.

| Field | Value |
| --- | --- |
| `state` | `open`, `closed`, `merged`, or `locked`. |
| `headSha` | The proposal's 40-character lowercase commit SHA. |
| `targetBranch` | The target branch name. |
| `checkState` | `ERROR`, `EXPECTED`, `FAILURE`, `PENDING`, `SUCCESS`, or `null`. Only checks for `headSha` count. |
| `draft` | Whether the proposal is a draft. |
| `mergeable` | A status and a reason, as listed below. |

| Status | Reason |
| --- | --- |
| `yes` | `ready` |
| `no` | `closed`, `merged`, `locked`, `draft`, `conflicts`, `approval`, `checks`, or `restricted` |
| `unknown` | `unknown` |

A closed, merged, or locked proposal reports `no` with its state as the reason.
An open draft reports `no` with reason `draft`.
For other open proposals, the adapter maps the provider's merge restrictions.
Mergeability reports whether the forge allows merging, independently of the head check result.
A failed optional check does not prevent a `yes/ready` reading.
A `yes` observation grants no merge authority.
A successful check does not clear another restriction or prove that required checks passed.
Unavailable proposal data produces an `unknown` reading, not a fresh value with invented defaults.

### Worked examples

These worked examples define each adapter's readings.
Equivalent provider facts produce the same result when both providers identify the restriction.
GitHub `BLOCKED` alone does not identify the blocking rule and reports `no/restricted`, regardless of the head check rollup.
GitLab preserves explicit check restrictions as `no/checks`.
All examples target branch `main`.
Any head checks refer to the proposal's head commit.
The examples use GitHub's [MergeStateStatus enum](https://docs.github.com/en/graphql/reference/enums#mergestatestatus) and [PullRequestReviewDecision enum](https://docs.github.com/en/graphql/reference/enums#pullrequestreviewdecision).
GitLab facts follow the [merge request API](https://docs.gitlab.com/api/merge_requests/) fields `head_pipeline` and `detailed_merge_status`.

| Case | [GitHub](https://github.com) facts | GitLab facts | Normalized result |
| --- | --- | --- | --- |
| Ready | `OPEN`, not draft, `MERGEABLE`, `CLEAN`, approved, `SUCCESS` | `opened`, not draft, `mergeable`, `success` | `open`, `SUCCESS`, `yes/ready` |
| Failed optional checks | Ready facts with `UNSTABLE`, `FAILURE` | Ready facts with `failed` and pipelines not required to succeed | `open`, `FAILURE`, `yes/ready` |
| Pre-receive hooks allow merging | Ready facts with `HAS_HOOKS` | Ready facts | `open`, `SUCCESS`, `yes/ready` |
| Draft with green checks | Ready facts with `isDraft: true` | Ready facts with `draft: true` | `open`, `SUCCESS`, `no/draft` |
| Conflict | `CONFLICTING`, `DIRTY`, `SUCCESS` | `conflict`, `success` | `open`, `SUCCESS`, `no/conflicts` |
| Approval required | `REVIEW_REQUIRED`, `BLOCKED`, `SUCCESS` | `not_approved`, `success` | `open`, `SUCCESS`, `no/approval` |
| Required checks running | `BLOCKED`, approved, `PENDING` | `ci_still_running`, `running` | `open`, `PENDING`. GitHub `no/restricted`, GitLab `no/checks`. |
| Required check never reported | `BLOCKED`, approved, absent rollup | `ci_must_pass`, no pipeline | `open`, `null`. GitHub `no/restricted`, GitLab `no/checks`. |
| Other restriction with green checks | `BLOCKED`, approved, `SUCCESS` | `discussions_not_resolved`, `success` | `open`, `SUCCESS`, `no/restricted` |
| Other restriction with failed optional checks | `BLOCKED`, approved, `FAILURE` | `discussions_not_resolved`, `failed` | `open`, `FAILURE`, `no/restricted` |
| Mergeability pending | `UNKNOWN` | `checking` | `open`, `unknown/unknown` |
| Closed | `CLOSED` | `closed` | `closed`, `no/closed` |
| Merged | `MERGED` | `merged` | `merged`, `no/merged` |

## Executor connection

The installed `orc beat` and unversioned runner requests still use the existing path.

### SQLite beat pass

The SQLite beat takes proposed placements and one executor connection per machine.
It rechecks the task and slot reservations when it writes the attempt and enqueue command in one transaction.
It sends one batch of queries and commands to each executor with work and makes no request to an idle executor.
A lost reply leaves the reservation in place and the next pass can resend the same command key and input.
A rejected or unsupported enqueue finishes the reserved attempt as failed, records the executor's reason, frees its slot, and returns the task to waiting.
Only a `rejected` result with reason "No slot is available for this attempt" permits another placement without a new hold.
Every other rejected or unsupported enqueue creates an attention hold and an open question with the executor's reason.
The hold blocks placement until the question is answered.
A rejected or unsupported answer stays final without releasing the attempt.
Only a newer fresh attempt reading can change the observed state or replace the runner's questions.
The beat sends an answer for the question revision it observed and accepts a confirmation only for that revision.

### Set up an executor

Send the same request to `orc runner queue` locally or through an [SSH](https://www.openssh.com) command that runs Orc on the executor.
Use one executor directory per [Pueue](https://github.com/Nukesor/pueue) daemon.
Set the connection's `ORC_HOME` to that directory and write a `machine.json` there:

```json
{
  "slots": 3,
  "homes": {
    "work": { "path": "/srv/orc/work", "slots": 2 },
    "personal": { "path": "/srv/orc/personal", "slots": 1 }
  }
}
```

Each home path must exist on the executor and resolve to a distinct directory.
The home limits must add up to no more than the machine limit.
Keep `receipts.sqlite` in the executor directory on its local disk.

### Enqueue an attempt

Use an `execute` command with operation `enqueue` and an attempt ID to reserve a slot and submit a job.
The input has an absolute `checkout` path on the executor, a `provider` ID, the task `body`, and an optional report `kind`.
The executor reads the task body from [SQLite](https://sqlite.org) before launch.
The Markdown copies in the run folder are agent inputs, not task records.

The executor sets the parallel limit of its Pueue group to the machine's `slots`.
If Pueue setup fails before reservation, the executor returns `rejected` without reserving a slot or adding a job.
A command with an invalid task ID or input gets `rejected` on its own, and the other commands in the request still run.

### Retry after a lost reply

Retry with the same key and input if the reply is lost.
A confirmed receipt returns the same Pueue job ID.
If the executor cannot match an unconfirmed receipt to exactly one job, it returns `unknown`, keeps the slot reserved, and does not add another job.
A terminal Pueue observation releases the slot.
Removing a job before that observation can leave the slot reserved.
A failure after reservation can also leave the slot reserved, because the executor cannot prove whether Pueue accepted the job.

### Read an attempt and answer a question

Query `attempt` with the SHA-256 digest of the JSON array `[homeId, taskId, attemptId]` as its object ID.
Serialize the three strings with `JSON.stringify`, without added whitespace or a trailing newline.
Hash the UTF-8 bytes and encode the digest as 64 lowercase hexadecimal characters.
The action ID is not part of this digest.
To answer a question, send `answer-question` for the same home, task, and attempt with the observed question ID and revision.
Use a distinct action ID for each intended answer.
The executor confirms a new answer only while it observes a running or paused Pueue job for the attempt.
If it cannot read Pueue or finds no such job, it returns `unknown` and records nothing.
An answer that is already recorded with the same words is confirmed again without queue evidence, and an answer to a stale revision is rejected.

## Transition rules

The [rule set](../../packages/run/src/shared/dispatch-rules/index.ts) holds the checks that the CLI and the beat will share for tasks, attempts and questions.
Each rule takes records and the revision the caller read, and returns the new records or a refusal with a reason.
Callers read the records in the transaction that writes the result.

- **Reserve.** A task is reserved only when its revision is current, it is waiting, it is not a decision, it has a priority and no hold or open question, its prerequisites are met, its machine constraint matches, its quota is available and a confirmed free slot exists.
  The result assigns the task to a new reserved attempt and returns the `start-attempt` command key.
- **Reconcile.** A fresh reading of an attempt moves it only when the attempt revision is current, the reading names the same attempt, and the reading is newer than the last one.
  A queued reading means the work is in the queue, not that it runs, and applies only to a reserved attempt.
  A stale, unknown or unsupported reading leaves the attempt as it is.
  A finished attempt never changes.
  Every attempt that is not finished holds its slot.
- **Answer.** An answer applies only to the current open revision of a question on a task that is not closed.
  An answer to a closed, withdrawn or replaced question is refused.
  The same answer repeated returns the first receipt and writes no second record, and different words under the same key are refused.
  When the last held question is answered, the task's hold becomes `null`.
  An answer is delivered to the adapter only when the task is assigned.
- **Close.** A task assigned to an attempt closes only after that attempt is finished.
  Closing clears the hold and withdraws the task's open questions.

## SQLite backlog and Inbox

The installed CLI selects the SQLite entry point for a home that has a `dispatch.active` marker, which `orc backlog migrate --activate` writes.
It renders `orc.backlog.v1` and `orc.attention.v1` from the same task and question rows that command transactions update.
SQLite also holds the display fields these formats need, such as claim details, question choices and answer timestamps.
A new task ID continues from the project's stored next number in `project_task_numbers`, so an ID reserved in the legacy home is not issued again.
An answer to an assigned task records a pending delivery, not a confirmed delivery.
Closing a task withdraws its open questions in the same transaction.
The [trial page](trial-sqlite-home.md) holds the import, the switch and the recovery boundary.
There is no dual write: after the switch, the Markdown archive receives no updates.

## Related topics

- [Stop legacy task writers](legacy-file-writers.md)
- [The backlog and the beat](backlog-and-beat.md)
