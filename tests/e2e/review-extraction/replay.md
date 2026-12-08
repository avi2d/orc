# Replay both review paths with scripted replies

Run from the Orc repository root.
Use a scratch path that does not exist.

```sh
scratch=$(mktemp -d)
bun --no-env-file tests/e2e/review-extraction/compare.ts replay history "$PWD" "$scratch/history"
bun --no-env-file tests/e2e/review-extraction/compare.ts replay receipts "$scratch/receipts"
```

The history command needs the five PR heads listed in the [fixture guide](../../fixtures/review-extraction/guide.md).
The receipts command creates its own Git repository and checks the worked receipt examples before replaying the reviews.

The replay runs Orc's legacy review round with scripted Pi replies and quota.
It uses a canned result for the extracted side.
The extracted column checks the comparison, not the extracted reviewer's behavior.
The replay does not start Pi, run fixes, or write to an Orc home.
For historical cases in `orc` mode, the legacy round reads path rules from the case's head.
The extracted review design reads its rules from base, but the stub does not read any rules.

Each row shows the three pinned SHAs, the two outcomes, the reviewer slots, their reply counts, and finding differences by file and topic.
Scores count true, false, and missed findings in that order.
Only complete reviews of receipt cases get a score.
Historical PRs record what was published, not which findings were correct.

For each case, read `comparison.json` for the full score and the published finding IDs when available.
Compare `legacy.json` and `extracted-scripted.json` for the input range and the original finding text.
