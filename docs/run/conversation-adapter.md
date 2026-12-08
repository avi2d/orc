---
kind: reference
---
# Conversation adapter

`makeConversationAdapter` handles [v1 adapter requests](dispatch-contract.md) for chat messages and assistant replies.
The installed chat and beat do not use this handler yet.
The existing decider shares its [Pi](https://pi.dev) process launcher.

## Supported work

| Work | Input | Confirmed result |
| --- | --- | --- |
| Query `chat-messages` | The active Pi session ID as `objectId`. | A fresh reading with text messages in branch order, each with `id`, `role`, and `text`. |
| Execute `send-chat-message` | `sessionId` and `text`. | The `sessionId` and `messageId` recorded in Pi. |
| Execute `ask-assistant` | An open v1 `question` record, `policy`, and `prompt`. | The original `questionId`, `questionRevision`, and the assistant's `reply`. |

Chat sends require an active, persistent session with at least one user or assistant turn.
Pi receives the message without starting a model turn.

A chat reading includes user and assistant text and messages sent by this adapter.
It omits other custom entries and non-text content.
Identical reads share one observation per session in a batch.
An empty batch does not call Pi or the receipt store.
Work for a missing transport returns `unsupported`.

The assistant uses the configured decider model.
Its reply is not an accepted answer.
The dispatcher must submit the reply and its original revision to the question transition it uses for other answers.
The adapter never handles `answer-question` or changes the question, hold, or task.

## Receipts and lost confirmations

The caller supplies a receipt store backed by the dispatcher's [SQLite](https://sqlite.org) database.
A claim must durably bind the full command key to its input fingerprint before returning `claimed`.
The store returns `pending` for an existing unconfirmed claim, `confirmed` with the stored value after confirmation, and `conflict` for different input under the same key.
It keeps that first confirmed result on every subsequent read.
A release removes an unconfirmed claim, so the next claim for that key returns `claimed`.
The adapter writes no task or receipt files.

## Releasing a claim

The adapter releases the claim only when the failure shows that nothing reached the chat or the question.
The result is then `unknown` with the reason for the failure, and a retry with the same command key runs the work again.
The assistant failure reason does not include Pi's error output, the prompt, or environment values.
When the adapter cannot tell whether the message or reply was stored, it keeps the claim and returns `unknown` until it finds a result.

| Work | Released after | Kept after |
| --- | --- | --- |
| `ask-assistant` | An unreadable orc config, no `models.decider`, Pi failing to start, Pi exiting or timing out without a reply, or an empty reply. | A reply whose confirmation was lost. |
| `send-chat-message` | Pi rejecting the append, or the session being inactive or not yet saving messages when the send runs. | Pi accepting the message without recording it yet, which it does during a model turn. |

If the send confirmation is lost, the adapter looks for the original key in the Pi session and does not send again.
If the entry is not found and the receipt is still pending, the result remains `unknown`.
Once a receipt is confirmed, a retry returns the original session and message IDs even when a different session is active.

If an assistant reply was stored before the confirmation was lost, the same command returns that reply with its original revision.
If the reply was not stored, the command stays `unknown` rather than launching Pi again.
Pi runs the assistant without a session, so a failed run leaves no reply to find.
A new question revision needs a new action ID.
