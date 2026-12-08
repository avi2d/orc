---
kind: reference
---
# Review adapter

`makeReviewAdapter` handles [v1 adapter requests](dispatch-contract.md) that start a review of one task attempt.
No installed command uses this handler yet.
The review itself stays with the runner the caller passes in.
The adapter owns the request envelope and the delivery receipts.

## Supported work

| Work | Input | Confirmed result |
| --- | --- | --- |
| Execute `review.run` | `reviewRequestId` and a `review` JSON object. | The JSON object the runner returned. |

The command key needs an attempt ID, and its action ID is `review.run:<reviewRequestId>`.
A command without an attempt ID, with another action ID, or with unexpected fields is `rejected`.
Other commands return `unsupported`, and so does every query, because the adapter reads no facts.
An empty request does not call the receipt store or the runner, so it starts no [Pi](https://pi.dev) and reads no quota.

## Receipts and lost confirmations

The caller supplies a receipt store backed by the dispatcher's [SQLite](https://sqlite.org) database.
It binds the full command key to the `review` input and returns one of four answers.

| Answer | Meaning | Adapter result |
| --- | --- | --- |
| `accepted` | This call durably created the receipt. | Runs the review, saves its result on the key, then returns `confirmed`. |
| `pending` | An earlier call accepted the key and has no saved result. | `unknown`, and the runner does not run again. |
| `saved` | The earlier result is stored. | `confirmed` with that result, and the runner does not run again. |
| `conflict` | The key is bound to different input. | `rejected`. |

A store that cannot verify its state returns an error, and the adapter answers `unknown` rather than accepting again.
A retry keeps the whole command unchanged.
If the reply that carried a saved result is lost, the same command returns the saved result again.
If the acceptance or the save is lost, the key stays `pending` and the result stays `unknown`.
A persistent `unknown` is never a reason to retry the same key.
A new review of the same attempt, even at the same commit, needs a new `reviewRequestId`.

## Related topics

- [Local adapter contract](dispatch-contract.md)
- [Conversation adapter](conversation-adapter.md)
