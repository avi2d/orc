---
kind: reference
---
# GitHub write adapter

`runGitHubWriteAdapter` takes a configured [GitHub](https://github.com) repository, a checkout with [Git](https://git-scm.com) and the [GitHub CLI](https://cli.github.com/), and a JSON [local adapter request](dispatch-contract.md).
It returns an `orc.adapter.response.v1` result with the original key for each command.
On a [SQLite trial home](trial-sqlite-home.md), `orc merge` uses this adapter for changed-file facts, branch updates, and merges.
The beat does not send repository writes.

## Write commands

| Operation | Input | Confirmed value |
| --- | --- | --- |
| `publish` | `branch`, `head`, `title`, and `body` | `proposalId` and the published `head`. |
| `update-branch` | `proposalId` and `expectedHead` | `proposalId` and `head`. The head is the checked commit on acceptance, or the observed child commit on retry. |
| `merge` | `proposalId` and `expectedHead` | `proposalId` and the checked `head`. GitHub merged the proposal or had already merged that head. |

Commits use full SHA values.
The configured repository supplies the destination base.
The caller assigns a branch to one attempt across all homes before publishing.
The adapter reads the remote branch and searches proposals by repository, source branch, and base.
If the same commit is already on the remote branch, the adapter skips the push.
If the proposal already exists for that commit, the adapter returns its ID.
If the branch points to a different commit, the adapter refuses to push.
A push to a missing branch can only create the branch, not replace a ref that appeared since the read.

## Retries and refusals

An `unknown` result does not confirm success or failure.
A publication retry uses the same command and reads the remote branch and proposals again.
An update retry reads the observed head's immutable commit parents when that head differs from `expectedHead`.
If those parents include `expectedHead`, the adapter confirms the observed head without sending another update.
An unrelated head is rejected, and unreadable parents leave the result unknown.
The parent check runs only when the observed head differs from `expectedHead`, so a lost reply that left the head unchanged is not confirmed.
A merge still requires an exact match with `expectedHead`.
GitHub rejects an update or merge if the head changes between the read and the write.
The adapter tells a final GitHub reply from a lost or ambiguous one by the HTTP status and the error body.
A branch update answered with 422 and a merge conflict message is rejected with the reason `conflicted`.
A merge answered with 405 and a "branch is not up to date" message is rejected with the reason `behind`.
A merge answered with 405 and any other "not mergeable" message is rejected with the reason `not mergeable`.
A lost reply, a network failure, an HTTP 5xx, and any other error leave the result unknown.
A confirmed branch update does not confirm that checks on the new head passed.

## Merge facts

A query with kind `merge-files` takes the proposal ID as its `objectId`.
A fresh result names both commit SHAs and supplies the changed paths, previous paths, file statuses, and version-change flags.
GitHub caps comparison results at 300 files, so a result at that limit is unknown.
The adapter also returns unknown when it cannot read a complete file list.

Orc must use facts for the head it intends to merge.
Orc still decides whether checks pass, whether the project allows automatic merges, and whether a change needs the owner's approval.
The adapter does not grant permission to merge.

## Related topics

- [Local adapter contract](dispatch-contract.md)
- [Merging a task's PR](merging-a-tasks-pr.md)
