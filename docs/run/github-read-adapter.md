---
kind: reference
---
# GitHub read adapter

`makeGitHubReadAdapter` returns a handler for [v1 adapter requests](dispatch-contract.md).
It does not run as part of the installed CLI or beat.

## Settings

The adapter takes a `repositories` map from project IDs to HTTPS [GitHub](https://github.com) repository URLs, such as `{"repositories":{"orc":"https://github.com/avi2d/orc"}}`.
The clone URL form `https://github.com/avi2d/orc.git` names the same repository.
It uses the hostname from each repository or item URL and the existing `gh` login for that host.
It never looks up a checkout's [Git](https://git-scm.com) remote.

## Query kinds

| Kind | Object ID | Value of a fresh reading |
| --- | --- | --- |
| `proposal` | Pull request URL | The [shared proposal value](dispatch-contract.md#proposal-readings). |
| `pull-request` | Pull request URL | `state`, `headRefOid`, `baseRefName`, `mergeable`, `mergeCommit`, `mergedAt`, and `headCi`. |
| `base-ci` | Project ID from `repositories` | `branch`, `sha`, and `checkState` at the current default branch head. |
| `upstream` | Explicitly subscribed issue or pull request URL | `kind`, `state`, and `comments` as a count. A pull request also has `reviews` as a count and `head` as a commit SHA. |

Base CI reads the current head only, without commit history.
A null `checkState` means GitHub returned no check rollup.
A null `headCi` means GitHub did not return CI for the recorded pull request head SHA.
The check rollup is an observation, not a merge check or proof that required checks passed.

Proposal readings use `isDraft`, `mergeable`, `mergeStateStatus`, and `reviewDecision` to report merge restrictions.
A conflict, missing approval, or another restriction prevents a `yes` reading.
GitHub `BLOCKED` and `BEHIND` alone cannot distinguish a missing required check from another restriction.
They report `no/restricted` unless explicit facts identify a conflict or an approval requirement.
The head check rollup does not identify the blocking rule.
An open, non-draft proposal with no conflict or approval restriction reports `yes` when GitHub returns `MERGEABLE` and `CLEAN`, `UNSTABLE`, or `HAS_HOOKS`.
GitHub describes `UNSTABLE` as mergeable with non-passing commit status and `HAS_HOOKS` as mergeable with passing commit status and pre-receive hooks.
These states report `yes/ready`, while `checkState` independently reports the head check result.
The status meanings come from GitHub's [MergeStateStatus enum](https://docs.github.com/en/graphql/reference/enums#mergestatestatus).
Unknown mergeability remains `unknown`.
The `pull-request` kind keeps its GitHub-specific value.

## Batches and failures

Each GraphQL request reads up to 20 distinct facts on one host.
Duplicate facts share a read, and the response still has one observation per query, in request order.
With no queries, the adapter makes no GitHub calls.
The adapter reads an upstream item only when the request names it.

A failed or missing fact produces an `unknown` reading.
When GitHub names the failed fact in a partial response, the other readings can still be `fresh`.
Unsupported queries and commands return `unsupported`.
The adapter never executes commands.
