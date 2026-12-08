---
kind: reference
---
# Review adapter

`makeReviewAdapter` handles [v1 adapter requests](dispatch-contract.md) that start a review of one task attempt.
`serveReview` supplies the Orc runner and uses the executor's SQLite receipts.
No installed command uses this handler yet.

## Supported work

| Work | Input | Confirmed result |
| --- | --- | --- |
| Execute `review.run` | `reviewRequestId` and a `review` object with pinned `base` and `head` commit IDs. | A `review-result.v1` object. |

The command key needs an attempt ID, and its action ID is `review.run:<reviewRequestId>`.
A command without an attempt ID, with another action ID, or with unexpected fields is `rejected`.
Other commands return `unsupported`, and so does every query, because the adapter reads no facts.
An empty request does not call the receipt store or the runner, so it starts no [Pi](https://pi.dev) and reads no quota.

## Review input and capacity

The caller resolves the attempt to a protected checkout and supplies the reviewer accounts and their prepared Orc sandboxes.
The command cannot supply a checkout path, account, or sandbox.
The review package reads the diff and takes path rules from the pinned base commit.
The runner reads one quota snapshot and checks each candidate against the reading for its configured account.
If a required reviewer lacks quota, the runner saves a `Blocked` result without starting Pi or taking a slot.
Before the first Pi turn, the runner reserves a slot against the executor's home and machine limits.
The review holds that slot through its Pi turns and releases it when the run ends.
If the executor process dies before releasing it, the receipt remains pending and the slot stays reserved.

## Receipts and lost confirmations

The executor's [SQLite](https://sqlite.org) receipt store binds the full command key to its input.
It returns one of four answers.

| Answer | Meaning | Adapter result |
| --- | --- | --- |
| `accepted` | This call durably created the receipt. | Runs the review, saves its result on the key, then returns `confirmed`. |
| `pending` | An earlier call accepted the key and has no saved result. | `unknown`, and the runner does not run again. |
| `saved` | The earlier result is stored. | `confirmed` with that result, and the runner does not run again. |
| `conflict` | The key is bound to different input. | `rejected`. |

A store that cannot verify its state returns an error, and the adapter answers `unknown` rather than accepting again.
A retry keeps the whole command unchanged.
If the reply that carried a saved result is lost, the same command returns the saved result again.
If the runner cannot save a result after accepting a command, a repeat returns `unknown`.
The adapter does not start a second review for that key.
A new review of the same attempt, even at the same commit, needs a new `reviewRequestId`.

## Related topics

- [Local adapter contract](dispatch-contract.md)
- [Conversation adapter](conversation-adapter.md)
