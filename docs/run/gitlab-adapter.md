---
kind: reference
---
# GitLab delivery adapter

`makeGitLabAdapter` returns a handler for [v1 adapter requests](dispatch-contract.md).
The installed CLI and beat do not call this adapter.

## Settings

| Field | Value |
| --- | --- |
| `projectUrl` | An HTTPS project URL without credentials, a query, or a `.git` suffix. Nested groups are supported. |
| `checkout` | The path to a trusted [Git](https://git-scm.com) checkout that contains the commit to publish. Git uses the checkout's configured credentials. |
| `targetBranch` | The only branch that the adapter accepts as a merge request target. |
| `sourceBranchPrefix` | The prefix for Orc-owned branches, such as `orc/`. |

The token callback supplies the GitLab API token at request time.
Neither the token nor Git credentials belong in the v1 request.
Each source branch starts with the configured prefix and a home ID, such as `orc/home-a/task-1`.
A home ID in a branch uses lowercase ASCII letters, digits, hyphens, and underscores, and starts with a letter or digit.
The adapter writes only to the source branch.

## Publication

The `publish` command takes `sourceBranch`, `targetBranch`, `headSha`, and `title`.
The adapter creates the source branch only if it is absent.
It refuses to replace a different commit, even with a fast-forward.
When a matching merge request exists, the adapter confirms it instead of opening another.
A confirmed result contains the merge request URL as `objectId` and the published commit as `headSha`.
If a reply is lost, the next request with the same command key checks the remote branch and merge request before it writes again.
GitLab creates merge requests by branch name, not by commit.
Keep other writers out of the source branches.
If a branch moves during creation, the adapter cannot confirm publication of the requested commit.

## Checks and merge restrictions

The `proposal` query takes an `objectId` from publication and returns the [shared proposal value](dispatch-contract.md#proposal-readings).
The adapter reports a check state only if the pipeline SHA matches the merge request head.
Otherwise `checkState` is null.

| Pipeline status | `checkState` |
| --- | --- |
| `success` | `SUCCESS` |
| `failed`, `canceled` | `FAILURE` |
| `created`, `manual`, `scheduled` | `EXPECTED` |
| `pending`, `preparing`, `waiting_for_resource`, `running` | `PENDING` |
| Absent, `skipped`, or unrecognized | `null` |

GitLab's `detailed_merge_status` supplies the merge restriction.
For example, `not_approved` becomes `{status: "no", reason: "approval"}`, and `conflict` becomes `{status: "no", reason: "conflicts"}`.
Only an open, non-draft proposal with `mergeable` reports `yes`.
A status that does not establish permission or a known restriction remains `unknown`.
A successful pipeline does not clear a draft or an approval requirement.
The adapter does not merge or grant merge authority.
Empty batches make no external calls.
Unavailable or unreadable results are `unknown`.
Unimplemented operations are `unsupported`.

## Related topics

- [Local adapter contract](dispatch-contract.md)
- [GitLab merge requests API](https://docs.gitlab.com/api/merge_requests/)
