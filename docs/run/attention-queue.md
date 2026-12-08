---
kind: reference
---
# The attention queue

Run `orc attention` to see questions and events that need an answer.
The queue is kept in `~/.orc/backlog/attention`.
Each item names its task, kind, owner, text, and age.
An open item becomes overdue after five minutes.

Review and worker questions start with the decider.
A gate finding whose action is not `auto-fix`, `no-op`, or `ask-user` stays with you, so the decider never answers it.
Looping runs, failing commands, overdue holds, and run or PR events need you.
Three consecutive failures of one command open a notification, and six open a looping question.
See [Parked runs](parked-runs.md) for worker questions and looping runs.

## The decider

The beat sends each open question owned by the decider to `models.decider`.
The call has no tools.
It receives the task, earlier answers, the question, `<ORC_HOME>/orchestrator.md`, and the project's instructions when present.
Its policy is in `packages/run/agents/decider-policy.md`.

For review questions and findings that are already in the queue, Orc uses the recorded action.
A finding with no action, or with `none` or `unknown`, goes to the decider without a topic check.
A review question with a missing or `unknown` action goes through the topic check.
The action `none` bypasses the topic check.
The actions `merge`, `delete`, `login`, `push`, and `release` go to you, as does any unrecognized action.

### The topic check

The topic check sends questions about deletion, security, credentials, merging, pushing, releasing, going public, spending, irreversible actions, site appearance, legal text, and logins to you.
For a worker question, or a review question with a missing or `unknown` action, the topic check reads the whole question, including context and reports of completed actions.
For releasing, a worker question goes to you when its question, context, option texts or recommendation name releasing, publishing or deploying, or name a tag or cut of a version such as `v1.2.0`.
The outcome of an option, the line that starts with `Leads to:`, does not count, and neither do `release notes`.
In context, the check skips a release word directly after a dot or slash or directly before a file extension.
For example, `release.yml` and `.github/workflows/release.yml` in context do not count, but asking to run them does.
A review question with a missing or `unknown` action goes to you when any part of it names releasing, publishing or deploying.
Both kinds of question go to you if they name `merge conflicts` or say a step pushes a tag, even if they only ask whether to continue.
Any question or finding with no words goes to you, regardless of its action.
The topic check uses the patterns in `packages/run/src/features/decider/decider-guard.ts`.
Rules and policy do not widen either check.

### Going public and deleting work

Going public means making something public, doing it publicly, or posting, announcing, emailing or sharing to an outside place such as a client, a channel or an issue.
An upstream repository, issue or project, or a service such as a gist, Discord, Slack or Reddit, counts on its own.
The word public or share alone, as in `public API`, does not count.
Dropping, discarding, scrapping, resetting, reverting, restoring, or throwing away or out commits, changes, edits, modifications, diffs, work, a stash or what you changed counts as deleting work.
Singular change or edit counts after my, our, your, this, that, the local, or uncommitted.
The noun counts within three words after the verb without a joining word such as `in`, or before a past form such as `discarded`.
Own work needs a helper verb before the past form, as in `will be discarded` or `will be scrapped`.
A hard reset, `git reset --hard`, `git branch -D`, `git stash drop` or `clear`, `git clean -f`, `git checkout -- .` and `git restore .` also count.
The name `test runs` never counts as deleting work.

### Reply to a question

The decider can:

- **Answer** with a reason and a rule from the task, your rules, project instructions, or the policy's Rules section.
  Orc escalates an answer whose quote is no whole clause of them, after whitespace is collapsed and surrounding quotes and a leading list or quote marker are stripped.
  A quote matches a whole line or paragraph, a sentence in a line, or a sentence of a paragraph joined across lines, starting at the start or after a period, exclamation mark, question mark, colon, or semicolon and ending at the end, before a mark, or on a mark.
  Quote marks and clause punctuation may differ, orc records the source wording, and meaning-changing marks stay exact.
  Orc then asks `models.decider` in a second call whether that rule supports the answer, with the task's intent, the rule, the question and the answer, and without the decider's reason.
  That call runs under `packages/run/agents/support-check-policy.md`.
  Orc escalates the answer when the call finds the rule does not support it, gives no verdict orc reads, or fails.
  An answer on the recommended-option sentence skips this call, because orc answers it with the question's own `Recommended:` option.
- **Ask back** to a worker question.
  The worker receives the question and the item stays open.
  A review question cannot be asked back and is escalated instead.
- **Link a duplicate** to an earlier answered question on the same task.
  Orc escalates a link to a missing or unanswered item.
- **Escalate** to you, with a reason and the bullet of the policy's Escalation list it rests on.
  When the question lists lettered options, the decider may name the one it recommends.
  The escalated decision keeps that option's text as `recommendation`, and orc drops a recommendation that is no option of the question.

### Follow the recommended option

A line of a question that starts with `Recommended:` names its recommended option, and leading whitespace before it is allowed.
The policy tells the decider to answer such a question with that option, even when it picks between product choices the intent leaves open or the decider is not sure.
The policy also tells the decider to escalate questions that would release, publish, tag or deploy a version, package or service.
This applies even when that is the recommended option.
When the decider still escalates a question with that line on one of those two bullets, orc answers it with the recommended option and records the policy's Rules sentence as the rule.
An escalation on any other bullet, or with no bullet, stays with you, and so does a question on the topic list above.
When the decider answers a question on that Rules sentence, orc records the question's `Recommended:` option as the answer, whatever option the reply named.
Orc escalates such an answer to a question with no `Recommended:` line.
The rule and the override apply to worker questions, review questions and review findings alike, once they reach the decider.

For example, a task to label flaky tests asks "Should I tag the flaky test?" with `Recommended: yes`.
That question stays with the decider, which follows the recommendation, because tagging a test does not tag a version, package or service.
"Tag v1.2.0?" goes to you through the worker topic check, even with `Recommended: yes`.

### Settle routine review findings

The policy's Rules section settles these findings when they reach the decider:

- A fix round that landed no diff gets `fix with instructions`, and orc sends the answers to the review's other findings with the fix.
- A missing changelog entry, in a repository whose release writes the changelog from commit subjects, gets the commit subject as its entry.
- A merge conflict with the base branch or a failed check gets a fix from the run, which then runs the checks again.
- A finding with one remedy inside the task's intent and one that widens it gets the remedy inside the intent.

A worker question or a review question without an action still goes to you if it names a merge conflict.

### Handle a failed call

A failed call, unreadable reply or rules file, or missing decider model also escalates the item.

## Overturning a decider answer
The decider never has the last word.
To replace an answer the decider gave, run `orc backlog answer <task-id> <question-id>=<text>`.
Your answer stands, and the task file keeps the decider's answer beside it under `overturned`.
To replace a parked agent answer only if it has not changed since you read it, run `orc backlog answer <task-id> --replace-parked <revision> <question-id>=<text>`.
Take the revision from the answer entry's `replacement` field in `orc backlog thread <task-id> --json`, as [Task thread](backlog-tasks.md#task-thread) describes.
Orc refuses the answer if the question or its answer changed since that read, or if the task no longer parks that question.
The flag does not combine with `--expect` or `--generation`.
The item keeps the decider's answer under `overturned` in its `closed` state, and its `answer` is yours.
A run that has not received the decider's answer gets only yours.
If a run already took the decider's answer, `orc backlog answer` says the next beat queues your answer as a correction and that delivery is not confirmed.
The next beat writes the correction to `corrections.json`, and that write fails if the run has already ended.
The task file marks it `correction_queued`, and later beats do not queue it again.
A [Pi](https://pi.dev) worker may receive the correction after its next tool call.
No Pi worker reads corrections after the last Pi session ends.
A closed task refuses the answer, because its run is over.
A second answer never replaces yours.

## Answering an item
Answering a review question or a worker question with `orc backlog answer <task-id> <question-id>=<text>` closes the item.
A question asked again with the same words keeps its item.
A question asked again with different words opens a new item, and the old item is withdrawn.
An answered question asked again opens a new item, and the old item keeps its answer.
A resumed run that reports again a question of the asking it resumes keeps the answer that asking took.

Each beat writes the answer of a closed item into its task file when the task file still lists that question unanswered.
The next resume hands that answer to the run.
A blocking question with no answer and no open item opens one `unasked-question` item for its task, owned by the user.
The item names each such question, and answering each with `orc backlog answer` withdraws it.

## Items for run events

The beat opens an item for each run event, owned by the user:

- A run that died opens a `run-died` item, when its task closes failed or its start fails.
  A run that ends done or that you stop opens none.
  The item holds the tail of the task log the beat writes.
  For a run on a machine reached through `orc runner start -- <command>`, the agent log stays on that machine, so the item names the run and two commands.
  `<command> show <run-id> --json` gives each step its id, and `<command> log <run-id> <step-id>` prints the log of that step.
  A confirmed failed run [retries once](#retry-a-dead-run-once) first, and the item opens when the task closes after that.
  When the command that reaches a dispatch machine exits 255, as [ssh](https://www.openssh.com) does when its connection fails, or its read times out, the task stays started with an unknown state and the next beat reads it again.
- A dispatch machine that orc has not reached for 10 minutes, counted from the first beat that could not reach it, opens a `machine-unreached` item for each started task on that machine.
  Each item names the machine and the error of the command that reaches it, and the task stays started.
  A beat that reaches the machine again withdraws the item, and so does closing its task.

### Items for a PR's checks

The beat opens these items for a closed ship task's PR, owned by the user:

- A red [GitHub Actions](https://github.com/features/actions) check on the PR makes orc run `gh run rerun <run-id> --failed` once per PR.
  orc records the rerun in the task file and posts a chat event.
  While the unfinished checks in a red run are queued or in progress, orc waits and does neither.
  If a check waits for approval or is pending, orc opens the `check-red` item instead.
  Sending the task back does not reset the rerun allowance for that PR.
  If a check is still red after the rerun, or if no red check has an Actions run link, orc opens a `check-red` item with the available failed check links.
  Within an Actions run, the latest result for each check name determines its state.
  Checks in different Actions runs stay separate even when their names match.
  Checks that turn green on that commit, or a new commit, withdraw it.
  Merging the PR or closing it without merging withdraws it.
- A PR with every check reporting green opens a `pr-ready` item for its head commit.
  A red check or a new commit withdraws it.
  On a project with `yolo` true, the item text names each change that waits for your merge word.
  Merging the PR closes it with the answer `merged`.
  Closing the PR without merging closes it with the answer `closed without merging`.

### Retry a dead run once

A run is confirmed failed when [pueue](https://github.com/Nukesor/pueue) reports its task failed, not killed, and the runner holds a run ID for it.
The beat returns that task to `new` once, keeping its branch and origin run, so the next beat resumes the run.
It records the `retry` mark in the task file and a chat event `<task-id>.retry.<run-id>`.
`orc backlog --json` carries the mark as the task's `retry`, with the retried run ID as `run` and the retry time as `at`.
A failure after the retry closes the task and opens a `run-died` item with the task log tail.
Sending a closed task back clears the retry mark and gives the task another retry.
A run you stop never retries.
These endings close the task with no retry:

- A failed run without a run ID.
- An unread machine, and an own-log machine whose log has been quiet for 30 minutes.
- A killed run.
- A run whose agent could not sign in or whose login expired.
- A failed or partially applied split.

A run whose split proposal orc refused is an ordinary failed run and retries.

### Items for update failures

A failed [update check](beat-runs.md#updating-orc-on-dispatch-machines) opens an `update-failed` item for a dispatch machine.
A retry that fails for the same version updates the open item without replacing any answer.
A successful check withdraws the open item.
Use `orc attention answer <item-id> <words>` to record an acknowledgement.
A retry that fails again before a check succeeds leaves the answered item closed.
After a successful check, the next failure opens a new item and the answered item keeps its answer.

## Recording a choice

The following items name a `subject` and list `options`, each with the `outcome` it leads to.
The `recommendation` names one option:

- A `run-died` item offers `rerun` through `orc backlog retry <task-id>` or `close`, and recommends `rerun`.
  If an agent could not sign in or its login expired, the item names the account and recommends signing in again before rerunning.
  The `rerun` outcome says that a rerun on the same machine reuses the run copy, which still holds any uncommitted edits the failed step left.
- A `check-red` item offers `send back` or `close`, and recommends `send back`.
- A `pr-ready` item offers `merge` or `hold`, and recommends `merge`.
- A `failing-command` item offers `continue` or `stop`, and recommends `continue`.
- A `machine-unreached` item offers `wait` or `close`, and recommends `wait`.
- An `overdue-wait` item offers `answer` or `drop`, and recommends `answer`.
- An `unasked-question` item offers `answer` or `drop`, and recommends `answer`.

To record a choice on a `run-died`, `check-red`, `pr-ready`, `failing-command` or `machine-unreached` item, run `orc attention answer <item-id> <words>`.
Run the command the outcome names to carry out the option.
`orc attention answer` only records the choice and closes the item.
It refuses a review question, a worker question, an overdue wait or an unasked question and names the task to answer with `orc backlog answer` instead.
It also refuses an item that a closed task no longer keeps, and says the item is no longer open.
It refuses a question or hold item whose task is not in the backlog, says so, and leaves the item open.
It refuses any item while a command is rewriting its closed task, and asks you to run it again.

A held task whose `--until` date has passed opens an `overdue-wait` item, owned by the user and asked at the start of the next day on the machine local clock.
Answering the hold closes the item with the hold's answer.

## Seeing the queue

Each beat reads the queue before it starts a new task, and prints one `needs the <owner> <item-id>: <text>` line per open item, oldest first, with `, overdue` after the owner for an overdue one.
Run `orc attention` to see open items in age order.
The text view lists answered items under two headings, **Decided by the owner** and **Decided by the agent**.
Each entry names its item, the answer and the question.
An agent entry also shows its basis: the decider's reason and the rule it quoted, or `not recorded` when the item holds no agent decision.
An answer the owner replaced stays under the agent heading, marked `(replaced)`.
Run `orc attention --json` for an `orc.attention.v1` document with `at`, `items`, and `decided`.
Each decision and answer carries a `decider` of `owner` or `agent`.
A new question needs a subject, the outcome of each option, and a recommendation that names one of the options.
A question a task file stored before this rule, without an outcome for each option or a recommendation, opens with its options listed in its text and the choices Write an answer or Leave open.
A legacy PR closure whose author cannot be recovered carries `decider: "agent"` and `inferred: true`.
The output shape is in `packages/run/src/features/attention-list/attention-view.ts`.

Run `orc backlog thread <task-id>` to see one task's items alongside its holds, questions, answers, and notes.
On a machine without a backlog, the JSON command prints an empty queue.

## Closing a task

Closing a task withdraws the items open at the time of the close, except a `pr-closed` item.
When the closing carries a PR, the close also keeps its `pr-ready` and `check-red` items.
The beat can open new items about the run's failure or the PR it tracks after the close.
An answered item leaves `decided` when its task closes.
When an item's Inbox record is locked during the close, the task still closes and the command exits with an error that names the locked item.
The item stays on disk.
Orc then leaves a question, hold, `failing-command` or `machine-unreached` item of that task out of `orc attention` and `orc attention --json`.
It does the same for a `pr-ready` or `check-red` item when the closing carries no PR.
The next beat withdraws the item.
A question or hold item whose task is not in the backlog stays out of `orc attention` and `orc attention --json`.
While a command rewrites a closed task's file, only that task's `pr-closed` items are listed.

## Run the attention tool

To run the live attention panel, run `orc-dash panel attention`.
It runs alone in a plain terminal or in a [Herdr](https://herdr.dev) pane.
The panel reads `orc attention --json` on the machine it runs on and nothing else, and paints again every 10 seconds.
The dashboard shows it by default, above the resources panel in a wide layout and second in the narrow glance, as [Lay out the dashboard](../dash-dashboard.md#lay-out-the-dashboard) shows.
It shows each open item oldest first, with its task, its owner, its age and its kind, and its text below.
An overdue item starts with `!` and says `overdue` after its age.
The head counts the open items and the overdue ones.
With no open item, it says `nothing needs anyone`.
Without `orc` on the `PATH`, it says `orc` is not installed.
To print one frame of plain text instead, run `orc-dash panel attention --print`.
