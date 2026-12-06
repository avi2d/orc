---
aside: false
pageClass: wide-page part-checks
kind: explanation
---
# Checks and review

A code change passes the project's own checks before you see it.
Orc runs the review before opening the pull request.

![Checks and review: the two gates a code change passes](../diagrams/checks.svg)

## The checks

The project names its checks in a `.no-mistakes.yaml` file at its root, under `commands`.
Orc runs only `build`, `lint`, and `typecheck` as local checks in the run's copy after [Pi](https://pi.dev) finishes.
It skips every other command except `prepare`, which runs before Pi starts.
[GitHub](https://github.com) CI runs repository tests.
When a local check fails, orc starts a fixer Pi with the failing output, then runs the local checks again.
After 3 fix attempts with a local check still red, the run ends failed and no pull request opens.
Follow the local check and GitHub CI policy in [Local checks and CI](../run/running-a-task.md#local-checks-and-ci).

## The review

Orc asks a Pi reviewer to read the task and branch diff.
With a `reviewers` map in the config, each change gets two reviews, each in its own reviewer session, as [Delivery modes](../run/delivery-modes.md#two-reviews) describes.
In the default `orc` mode, the first review reads the whole branch, and Orc can then fix its findings.
Each review after a fix reads only the fix diff and the earlier findings, as [Delivery modes](../run/delivery-modes.md#review-after-a-fix-round) describes.
If the review fails or a fix leaves checks failing, Orc does not open a pull request.
Findings marked `ask-user` go in the pull request body instead of stopping the run.

In `direct-PR` mode, Orc records the review, or both reviews with a `reviewers` map, and does not fix findings.
A failed review does not block the pull request.
In both modes, the beat reads the pull request checks after the run ends.

## Related topics

- [A run](run.md)
- [The attention queue](attention.md)
- [Delivery modes](../run/delivery-modes.md)
- [Parked runs](../run/parked-runs.md)
- [Pick a delivery mode](../pick-a-delivery-mode.md)
