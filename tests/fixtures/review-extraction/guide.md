# Compare the legacy and extracted reviews

Use these fixtures to compare two captures of the same change.
The script does not start a reviewer, write Orc state, or publish results.

## Check the historical cases

From the repository root, run:

```sh
bun tests/e2e/review-extraction/compare.ts history "$PWD"
```

The script prints five ranges with the changed paths and recorded PR outcomes.
In [history.json](history.json), each PR link is the source for its base, head, and published findings.
Use Git to check each merge base.
If a PR head is absent from your clone, fetch its `refs/pull/<number>/head` from `origin` and rerun the command.
Do not substitute the squash merge commit for the PR head.

The five PRs are closed, but not all were merged as filed.
The base is the target SHA the forge returned for the PR, not a claim about the target branch at the instant a model ran.
The PR with mode basis `recorded` has a separate person section and reasons from the Orc fix loop in its body.
The other modes are replay inputs, not claims about the original run.
A historical finding ID records that Orc reported it, not that the finding was correct.
An empty ID list records that Orc reported no open findings, not that the change was free of defects.

## Prepare the receipt cases

Run this with a path that does not exist in your scratch directory:

```sh
bun tests/e2e/review-extraction/compare.ts prepare /path/to/scratch/receipts
```

The script commits the base and each case to a new local Git repository.
Every branch starts from the same base.
The script prints the range for each case and runs the receipt command at base and at every head.

The receipt contract is to multiply integer cents by quantity and print the number followed by a space, `cents`, and a newline.
For 125 cents and quantity 3, the result is `375 cents`.
For quantity 0, the result is `0 cents`.
The two seeded branches break the amount or omit the unit.
The two clean branches preserve both, by changing how the same number is formatted or reordering the factors.
The examples in [receipts.json](receipts.json) are the expected output, not output captured from either reviewer.

## Compare saved captures

Run both review paths separately on the pinned input for the case.
Record each result as a JSON object with `base`, `mergeBase`, `head`, `mode`, `status`, and a `findings` array.
Use `Completed`, `Incomplete`, `Blocked`, or `Failed` for `status`.
Give each finding `file`, `topic`, `severity`, and `action`.
Use a common topic for the same defect on both sides after checking the location and behavior.
Keep distinct problems separate, even when they are in the same file.

```sh
bun tests/e2e/review-extraction/compare.ts compare /path/to/scratch/receipts \
  seeded-wrong-total /path/to/legacy.json /path/to/extracted.json
```

The script rejects a capture for another range or mode.
It reports status and differences by file and topic, and scores completed captures only for the receipt cases.
A difference is a report for the reader, not an exit failure.
Compare the historical cases against the Orc checkout instead of the receipt repository.

## Replay with scripted replies

To repeat the comparison with fixed replies instead of saved captures, follow [the replay guide](../../e2e/review-extraction/replay.md).

## Check the severity examples

Run `bun tests/e2e/review-extraction/compare.ts rules` for both vocabularies and the `ask-user` example.
The legacy capture uses the vocabulary for its delivery mode.
The extracted capture uses `blocker`, `major`, and `minor`.
The vocabulary pairs and action example are defined in [severity.ts](severity.ts).
See [Delivery modes](../../../docs/run/delivery-modes.md) for fix eligibility and PR finding sections.
