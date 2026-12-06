---
kind: reference
---
# Delivery modes

Set a project's `mode` in `projects.json` to `orc` or `direct-PR`.
The mode applies only to ship tasks.
Orc defaults to `orc` for queued runs and runs you start by hand.

Orc reads an existing `no-mistakes` mode as `orc`.
It reads an existing `no-mistakes-prod-only` mode as `direct-PR` for tasks marked `internal: true` and `orc` for the rest.

## Orc delivery
An `orc` run fetches `origin` and rebases its branch onto the default branch recorded by `refs/remotes/origin/HEAD` before running the project checks.
If the rebase fails, the run does not open a PR.
Orc refuses the rebase when the run copy holds an uncommitted change to a tracked file, and the failure names the step that left it.
After the checks pass, the run reviews the branch and fixes findings in up to two rounds by default.
Set `review.maxFixRounds` in `$ORC_HOME/config.json` to a positive integer to change the limit.
When the first round runs, it sends every finding to the fixer, except findings marked `ask-user`.
Later rounds send only `error` findings.
The loop stops when no fixable `error` or `warning` remains, the round limit is reached, a finding repeats, or no finding meets the later rounds' severity bar.
Findings marked `ask-user` do not stop the loop.
The PR body lists them under findings that need a person.
The run's end reason records why the loop stopped.
The run history records each review turn as its own `review` step, numbered by attempt.
If a review turn fails, a fix does not finish, or a check fails after a fix, the run stops without opening a PR.
Otherwise, the run pushes the branch and opens or reuses a PR.
The run does not wait for a CI verdict.

## Review the branch
After local checks pass, orc writes the branch diff to `diff.md` in the session folder.
A [Pi](https://pi.dev) reviewer reads the diff and task file.
In `orc` delivery, this full-branch review is the first review of each review cycle.

## Review after a fix round
In `orc` delivery, each review after a fix round reads only the fix.
Orc writes the diff between the branch heads before and after the fix to `fix-diff.md` in the session folder.
The prompt lists the files the fix touched, one path per line.
Orc copies the findings of the review before the fix to `earlier-findings.json` in the session folder, and the prompt names that copy.
The reviewer reports an earlier finding again when the fix did not resolve it.
When orc cannot read either branch head, the fix diff or its file list, the run stops with that error instead of reviewing the whole branch.
A run that waits for a reviewer after a fix round keeps the earlier findings, the fix diff and its file list in `reviewer-wait.json`.
The resumed run rebases the branch, and its local checks can fail and start more fixes.
Its review reads the saved fix diff with the diff of those check fixes added, and the file list holds the files both touched.
[No reviewer room](#no-reviewer-room) describes the resume.
A new send-back drops them, so its first review reads the whole branch again.

A custom reviewer agent file receives the same prompt ending.
Write its body to read the diff that orc names at the end of the prompt, instead of the branch diff.
In a review after a fix round, that diff is the fix diff, and the file list names the files to read in full.

## Path rules
In `orc` delivery, orc also reads the `path_instructions` list under `review` in `.no-mistakes.yaml` in the run's worktree.
Each entry holds a `path` glob and its `instructions`.
Orc adds each entry whose glob matches a file in the review's diff to the review prompt, and the reviewer names that glob in each finding the entry raises.
In a review after a fix round, the glob matches only the files the fix touched.
An entry missing either string fails the review turn.

## Review findings
Orc decodes the findings JSON array from the reviewer's last reply.
It writes the array to the run folder as `review.json`, then `review-2.json`, `review-3.json` and so on in later turns.
An unreadable reply gets one rerun on the same session, and a second one fails the review turn.
The run's end reason names the finding count or the review failure.
The run history records the turn as the `review` step with its times and the reviewer's model.
A passed `review` step names its findings file as evidence and gives the finding count as the `review-findings` signal.
A failed `review` step gives the failure as the `review-failure` signal.

## Direct-PR review checkpoint
In `direct-PR` delivery, the review turn fixes nothing, and a review failure does not block opening the PR.
After a successful `direct-PR` review, if orc can read the branch head, it writes `review-checkpoint.json` in the run folder with the head and findings.
A resumed direct-PR run reads the previous run's checkpoint and reuses the completed review when the branch head is unchanged.
It writes `review.json` and a new checkpoint in the current run folder.
If the head changed or no completed review was recorded, orc runs the review turn.
A checkpoint write failure does not block the PR, but the next resume reviews again.

## Two reviews
The optional `reviewers` map in `config.json` gives each change two reviews, as [Configuring providers](configuring-providers.md#reviewers) shows.
Without it, the review turn runs the reviewer agent once on its usual model.
With it, orc reads the map entry for the model that first implemented the branch, or `default` when the map does not name that model.
A fixer or a later send-back implementer does not change the entry, so review 1 always comes from a family other than the implementer's.
Before each review round, in `orc` and `direct-PR` delivery alike, orc picks both reviewers:

1. Orc runs the quota command in `dispatch.json` once, as [Accounts on other providers](backlog-configuration.md#accounts-on-other-providers) describes.
2. For review 1, orc walks the `otherFamily` list in order, and for review 2 the `sameFamily` list.
3. Orc skips a model whose provider `providers` does not list, since the map counts it as switched off.
4. For each other model, orc reads the quota account that holds the provider's default credential in `config.json`.
   The review runs on that credential.
5. Orc takes the first model whose account is at or above `floorPercent`.

The account that holds the default credential is one of these:

- For a `token-file` provider, the `token-file` account whose `tokenFile` is the provider's token file.
- For a `package` provider whose `env` names `CLAUDE_CONFIG_DIR`, the `claude-config` account with that folder.
- For any other provider, its one account in the quota.

Another account on the same provider does not count, even with room.
An unreadable quota, or no account that holds the default credential, counts as no room.
The run log names each review, its chosen model, the model's place in the list and each model passed over, with the reason.

## Reviewer sessions
Each review runs the reviewer agent in a new Pi session, never in the writer's session, even when the model is the writer's own.
Each reviewer model runs Pi with its own provider's credential, from its own Pi folder `reviewer-agent-<n>` in the run folder.
Inside the [nono](https://nono.sh) sandbox, each reviewer model gets its own sandbox with its provider's Pi login.
The sandbox carries only a Pi login with a `nono` entry, so inside it orc skips a `token-file` or `package` provider and a login without a `nono` entry.
When a review's list holds no model the run's sandbox can start, orc refuses the run before any work and names that review.
No quota would free a model.
Every finding names a `topic`, in `orc` and `direct-PR` delivery alike.
Orc writes each review's findings to its own `review.json` or `review-<n>.json`.
It writes the round's findings from both reviews to `reviews-<round>.json`.
A finding both reviews raised at the same file and topic is listed once.
When review 2 fails, orc keeps review 1's findings, and the end reason and the PR body say that review 2 failed.
The fixer gets the merged findings.

## No reviewer room
When a review has no model left, orc records `NoReviewerRoom` and does not open a PR.
Orc picks both reviewers before review 1 runs, so a run that waits spends no review.
The reason names the review, the model that implemented the change and each model skipped, with its reason.
The run history records the `review` step as failed with no model, and the `review-failure` signal holds the reason.
Orc writes `reviewer-wait.json` in the run folder with the reason, the model that implemented the change and the sandbox.
The beat parks the task with that reason and reads the map again on the machine where the run stopped.
When both reviews have a model, the beat resumes the same branch.
A resumed orc run keeps the implementation, runs the checks again and then runs the pending review round.
It keeps the fix rounds the parked run spent and its ask-user findings for the PR body, so the two-round cap holds across the wait.
It does not apply again a send-back that the parked run already applied.
A new send-back runs the implementer again and starts a fresh review cycle with up to two fix rounds.
A resumed direct-PR run keeps the implementation and the checks the parked run passed, then runs the pending review round.
The resumed run picks its reviewers by the model that first implemented the branch, even when dispatch gives it another implementer model.

## Open the PR
After the review turn, a direct-PR run runs `git push --set-upstream origin <branch>` from the run's worktree.
It reuses the open PR for the branch when `gh pr list --head <branch> --state open` finds one, and otherwise runs `gh pr create`.
The PR's title is the head commit's subject.
Orc keeps the body as `pr-body.md` in the run folder and records the step as `pr`.
To resume a direct-PR run, add `--delivery direct-PR` to the resume command, because a resume without it uses `orc`.

## The PR body
The body keeps the same headings in the same order on every run.
`## Why` holds the one sentence that the diagram turn writes from the branch diff, never text from the task file.
When the turn returns no such sentence, or the sentence repeats eight consecutive words from the task file, it holds `No reason was recorded for this change; see What changed.`
When the task file cannot be read, the reason is kept.
`## What changed` lists the branch's commits.
`## How it fits` carries a `mermaid` diagram when the change alters a flow, a structure or a boundary, and the run leaves the heading out otherwise.
A further Pi turn writes the `## Why` sentence and draws that diagram after the push, and only when `gh pr create` is about to run.
A run that opens no PR, and a run that reuses an open PR, skip it.
A reply without a `mermaid` fence leaves the heading out, and so does a diagram that repeats eight consecutive words from the task file.
When the task file cannot be read, the diagram is kept.
`## How it was checked` names the local checks that passed and the review result.
A review with no findings gives the line `The review found nothing.`, and a failed review turn gives `The review turn failed, so this PR lists no review findings.`
A reviewer that could not sign in or hit a limit adds its step, account and cause.
`## Open review findings` lists each open finding with its severity, id, file and line, description and action, and the run leaves the heading out when no finding is open.
`## Findings that need a person` follows it and lists each open `ask-user` finding the same way, and the run leaves the heading out when none is open.

## Findings left open
After a successful review and any fix rounds, an `orc` run opens its PR the same way, with the remaining findings.
Findings that remain after the fix rounds do not stop the PR.
Under each remaining finding, a nested line says why the fix loop left it.
An `ask-user` finding stays out of the fixer input and remains in the PR body.
If a later review reports the same finding again, its wording and action replace the earlier report.
When a later round is available, a `warning` or `info` finding is below its severity bar, which fixes only errors.
If no fix round runs because no fixable `error` or `warning` remains, the reason line names that stop.
If no fix round is left, the reason line names the round limit.
A repeat has the same file and topic as a finding the fixer received earlier.
Only findings eligible for the next fix round can trigger the repeat stop.
The reviewer supplies a stable topic slug for each finding and keeps it across review rounds.
A finding without a topic fails decoding and follows the unreadable-reply retry rule.
The reason line names the match and the round, or the stop that left the finding open.

## After the PR opens
A direct-PR run succeeds as soon as the PR opens.
A failed local check, push, or PR creation ends the run failed.
The beat [retries a confirmed failed run once](attention-queue.md#retry-a-dead-run-once) before closing the task failed.
The beat reads the open PR and places it in the attention queue when its checks are green.
