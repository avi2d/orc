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
A new command for a home the runner does not serve is `rejected` with "The runner does not serve this home".
Existing receipts remain replayable after a home is removed from the runner configuration.
Other commands return `unsupported`, and so does every query, because the adapter reads no facts.
An empty request does not call the receipt store or the runner, so it starts no [Pi](https://pi.dev) and reads no quota.

## Review input and capacity

The caller resolves the attempt to a protected checkout and supplies the reviewer accounts and their prepared Orc sandboxes.
The command cannot supply a checkout path, account, or sandbox.
The review package reads the diff and takes path rules from the pinned base commit.
The runner reads one quota snapshot and checks each candidate against the reading for its configured account.
If a required reviewer lacks quota, the runner saves a `Blocked` result without starting Pi or taking a slot.
Before the first Pi turn, the runner reserves a slot against the executor's home and machine limits.
If no slot is free, the runner saves `Blocked`, and retries replay that result even after capacity frees.
Another review needs a new `reviewRequestId`.
The review holds that slot through its Pi turns and releases it when the run ends.

## Recovery

Each turn stores its pinned range, reviewer slot, and model with the owner's host and PID.
On Linux and macOS, the executor also stores the boot ID when it can read it.
The executor recovers a running review on open if the owner is on this host and either belongs to an earlier boot or no longer exists.
Recovery saves a `Failed` result with an `agent` reason and message `interrupted` on the original key and frees the slot.
If either boot ID is unavailable, recovery checks the local PID alone.
If the stored owner cannot be decoded, the executor frees the slot and saves a `Failed` result that names the decode failure.
A live process with no known boot mismatch, another host, missing ownership, or an inconclusive liveness check leaves the receipt and slot unchanged.

## Receipts and lost confirmations

The executor's [SQLite](https://sqlite.org) receipt store binds the full command key to its input.
It returns one of five answers.

| Answer | Meaning | Adapter result |
| --- | --- | --- |
| `accepted` | This call durably created the receipt. | Runs the review, saves its result on the key, then returns `confirmed`. |
| `pending` | An earlier call accepted the key and has no saved result. | `unknown`, and the runner does not run again. |
| `saved` | The earlier result is stored. | `confirmed` with that result, and the runner does not run again. |
| `conflict` | The key is bound to different input. | `rejected`. |
| `rejected` | No receipt exists, and the runner does not serve the home. | `rejected` with the reason. |

A store that cannot verify its state returns an error, and the adapter answers `unknown` rather than accepting again.
A retry keeps the whole command unchanged.
If the reply that carried a saved result is lost, the same command returns the saved result again.
If the runner cannot save a result after accepting a command, a repeat returns `unknown`.
The adapter does not start a second review for that key.
A new review of the same attempt, even at the same commit, needs a new `reviewRequestId`.

## Related topics

- [Local adapter contract](dispatch-contract.md)
- [Conversation adapter](conversation-adapter.md)
