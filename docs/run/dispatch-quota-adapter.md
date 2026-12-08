---
kind: reference
---
# Dispatch quota adapter

The [quota adapter](../../packages/run/src/shared/quota-source/index.ts) reads a saved subquo snapshot for accounts named in a [v1 adapter request](dispatch-contract.md).
The caller sends quota queries only for work that passes the local admission checks.
The current beat and `orc quota` still use the existing quota command path.

## Quota queries

A query uses `kind: "quota"` and the subquo account ID as `objectId`.
An empty request or a request with no quota queries runs no process.
If the request has any quota queries, the adapter runs `subquo read --json` once and returns one observation per query in request order.
The adapter returns `unsupported` for other query kinds and for commands.
A separate scheduler or operator runs `subquo refresh`.

## Quota readings

| Status | Meaning |
| --- | --- |
| `fresh` | The observation has `observedAt` and a value with `remainingPercent` and `validUntil`. |
| `stale` | The observation keeps `observedAt` and has a null value. |
| `unknown` | The adapter could not establish current quota for the account. |

Timestamps use Unix milliseconds.
The deadline is the earliest of the snapshot's `validUntil`, 120 seconds after `observedAt`, or the first known window reset.
The reading expires at the deadline, not after it.
The percent is the smallest known limit across the account's applicable all-model windows.
An applicable window with no percent or reset makes quota unknown.

Use `quotaPercentAt` to check an observation against the time of use.
A fresh percent reports quota, not permission to run.
The caller still checks the quota floor and the other admission rules.
Untimed `orc.quota.v1` output cannot establish freshness for this adapter.

## Related topics

- [Accounts and quota](../concepts/accounts-and-quota.md)
- [Local adapter contract](dispatch-contract.md)
