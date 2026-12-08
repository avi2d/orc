---
kind: reference
---
# Running a task

In a clean project checkout, run `orc run <task-file>`.
A ship run creates an isolated worktree, asks [Pi](https://pi.dev) to make the change, runs the project's local checks, and opens a PR.

## Before you run

Install `git`, `gh`, `pi`, and `node` on the host `PATH`.
Install [`nono`](https://nono.sh) to sandbox a run you start by hand with `--sandbox nono`.

Configure the provider and models as [Configuring providers](configuring-providers.md) describes.
If the provider uses a Pi login, check it with `pi auth check --provider <id>`.
A key held only in the keychain or an environment variable is not available to the run.
A login Pi's `/login` stores in `~/.pi/agent/auth.json` works, so write a key held only in an environment variable to that file first.
nono reads that login with only `PATH`, `HOME`, `USER`, `LOGNAME`, `LANG`, `LC_ALL`, `LC_CTYPE` and `TERM` set.
In the sandbox, Pi and the checks get those same variables beside the temp folder, [git](https://git-scm.com) config and Pi folder orc sets for the run.
On the host they get a short list that adds the shell, the temp folder, `XDG_RUNTIME_DIR` and the proxy and the certificate variables.
No `ORC_` variable reaches Pi or the checks.
With the nono sandbox, if nono cannot read the key during the run, its proxy answers Pi with `503 Service Unavailable`, and orc names that error in the result.

Orc refuses a checkout with uncommitted changes or unsafe local git configuration.
Set `ORC_REFUSE_MARKERS` to comma-separated names to reject a marker in the checkout or its parent.

## Local checks and CI

For a ship run, commit a `.no-mistakes.yaml` at the project root with at least one command.
For example:

```yaml
commands:
  lint: bun run lint
```

Orc runs only `build`, `lint`, and `typecheck` as local checks.
In the first checks round, orc prints a warning on stderr naming skipped commands.
The `prepare` command runs before Pi starts and is not skipped.
Without local checks, orc records the round as `skipped`.
Orc reviews the branch before it opens the PR.
[GitHub](https://github.com) CI runs repository tests.
Keep test runners out of those commands and `prepare`.
In Pi sessions, `prepare` and local checks, stand-ins first on `PATH`, and under `--sandbox none` a `BASH_ENV` guard for runners called by path, refuse a test run when it starts, directly or through a script, as [Test runs in agent sessions](heavy-queue.md#test-runs-in-agent-sessions) lists.
A `node` runner started from a Yarn script is not confirmed as refused, as [What is not blocked](heavy-queue.md#what-is-not-blocked) says.

## Base updates and PR checks

The default `orc` delivery rebases the branch onto the default branch before running checks.
`direct-PR` leaves the base unchanged.
The beat reads PR checks after the run.
When a pull request run exists, Orc tells workers not to start or rerun CI by hand.

## Choose the run

A ship run uses `orc` delivery by default.
To record one review without fixing its findings, add `--delivery direct-PR`.
For a report instead of a PR, add `--kind scout --sandbox none` or `--kind task --sandbox none`.
See [Delivery modes](delivery-modes.md) and [Task kinds](task-kinds.md).

Orc creates `orc/<run-id>` unless you give `--branch <name>`.
The name must pass `git check-ref-format --branch`.
An existing branch is allowed unless another Orc home owns it.
Deleting the local branch permits another home to claim the name.
An ownership refusal names the owning home and its owner file.
A run you start by hand with `orc run` runs without a per-agent sandbox by default.
Pass `--sandbox nono` to sandbox it.
Queued tasks always pass `--sandbox none`, so Pi and the checks run on the host without a per-agent sandbox.
Their safety boundary is the isolated space around the whole agent system, as [Running without a sandbox](running-without-a-sandbox.md) describes.

Before Pi starts, orc runs the project's `prepare` command in the same sandbox.
If it fails, read `prepare.log` in the run folder.
Pi and the checks use `BUN_OPTIONS=--no-install`.
To give Pi project instructions, add `--instructions <file>`.
Without it, the run sends Pi no project instructions.

## Watch the run

Run `orc runs` to list runs and `orc show <run-id>` to inspect the steps.
See [Seeing runs](seeing-runs.md) for logs and JSON output.
The run folder under `$ORC_HOME/runs/<run-id>` holds the task, agent log, session, evidence, and report.
See [A run](../concepts/run.md) for which runs keep the Pi folder.
When `ORC_HOME` is unset, the folder is under `~/.orc/runs`.
At 300 turns or 5 compactions, an implementation session records a `long-session` warning and writes `handover.md` in the run folder.
The handover names the commits made and why the run stopped, so a later run on the branch can continue from it.

A ship run stops Pi after 45 minutes without output when no tool is running.
Set `ORC_IDLE_TIMEOUT_SECONDS` to a positive whole number to change that limit.
A running tool is not interrupted by the idle limit.

## Resume a run

In the same checkout, run `orc run --branch <name>`.
Orc checks the task, instructions, and branch worktree against the previous attempt's checkpoint before reusing its progress.
If the run used `--instructions <file>`, pass the same file again.
Include `--delivery direct-PR` again to resume that delivery mode.
A resume uses the recorded sandbox and refuses a different `--sandbox` value.

### When a resume stops

After a caught error, Orc permits a retry when it can verify that the failed step left the copy unchanged.
This includes a rebase conflict that Orc aborts and a local failure before PR publication starts.
A failed PR operation or rebase push remains blocked when its remote result is unknown.
If a step did not record its result, Orc names the step and stops instead of running it again.
Inspect the run and its worktree before starting another attempt on a new branch.
Orc keeps the worktree if it holds uncommitted changes or the last step did not record its result.

### Runs started before checkpoints

Orc looks for the newest commit in the recorded evidence from this or an earlier attempt on the same branch.
If the copy is clean and its commit matches, Orc saves a checkpoint and continues.
A resume stops if the result is unknown or the commit does not match, such as when a rebase changed the commit without recording it.
The refusal shows how to start the task again on a new branch.

## Results

A ship run succeeds when Pi completes, the branch has a new commit, the configured local checks pass, and Orc opens or reuses a PR.
In `orc` mode, the review and any fixes must also finish.
The beat reads the PR checks and opens an attention item when they are green.
A stopped or failed run exits with status 1 and records the reason.
See [Merging a task's PR](merging-a-tasks-pr.md) for what follows.

## Model and worktree details

Orc loads the implementer agent from the project's `.orc/agents/implementer.md`, then `$ORC_HOME/agents/implementer.md`, then the bundled file.
The fixer agent loads the same way from `fixer.md`.
The reviewer agent file is the project's `.orc/agents/reviewer.md`, then `$ORC_HOME/agents/reviewer.md`, then the bundled `packages/run/agents/reviewer.md`.
The bundled reviewer prints only its findings JSON array, with nothing before or after it and no code fence.
Each finding has `topic`, `id`, `file`, `line`, `severity`, `action`, and `description`.
An implementer or fixer model comes from its file, its role's model flag, or `config.json`, in that order.
The implementer and the fixer must use a configured provider, and both must use the same provider.
The reviewer runs only in direct-PR and orc delivery, on the fixer model unless its file names a model, and it must use the same provider.
With a `reviewers` map in `config.json`, each of the two reviews takes its model from the map instead, as [Delivery modes](delivery-modes.md#two-reviews) describes.
Orc runs the reviewer with read, grep, find, and ls, regardless of the tools named in its agent file.
Orc refuses models absent from Pi or with a context window of 150,000 tokens or less.
Pi compacts context at 150,000 tokens in the nono sandbox.
For `--sandbox none` with a Pi login provider, Pi uses your own compaction settings.
With the nono sandbox, orc pins each agent model window in `models.json` as that provider model override `contextWindow`.

Orc puts its worktrees under `$ORC_HOME/worktrees/<project>-<hash>/<branch>`, where `<hash>` is the first 8 hex digits of the SHA-256 of the checkout path.
A resumed run can reuse the worktree recorded by its previous attempt.
A fresh run can use an existing branch that no other Orc home owns.
Orc records the owning home beside the branch lock in Git's common directory.
