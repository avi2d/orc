---
kind: reference
---
# Pick a delivery mode

Set the project's `mode` in `projects.json` for queued ship tasks.
For a ship run you start by hand, pass `--delivery orc` or `--delivery direct-PR`.

- `orc`, the default, rebases onto the default branch, runs the checks, and [reviews and fixes findings](run/delivery-modes.md#orc-delivery) before opening a pull request.
  A failed review, an unfinished fix, or a failed check after a fix stops the run before a pull request opens.
- `direct-PR` runs the checks and records one review without fixing its findings.
  A failed review does not block the pull request, but failed checks do.

See [Delivery modes](run/delivery-modes.md) for how Orc reads older settings.
