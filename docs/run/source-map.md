---
kind: reference
---
# Where things are in the run package

Each path below sits in the run package or the workspace tests that cover it.

## app

| Path | What it holds |
| --- | --- |
| `packages/run/src/app/args.ts` | The flag parsing for the orc command |
| `packages/run/src/app/login-args.ts` | The `orc login` argument parsing |
| `packages/run/src/app/dispatch-args.ts` | The flag parsing for `orc backlog`, `orc attention`, `orc beat`, `orc runner`, `orc merge` and `orc heavy` |
| `packages/run/src/app/dispatch-cli.ts` | The `orc backlog`, `orc attention`, `orc beat`, `orc runner`, `orc merge` and `orc heavy` commands, and the choice of the legacy or SQLite backend by the home's `dispatch.active` marker |
| `packages/run/src/app/dispatch-backlog-view.ts` | The board view read beside the task list: config, projects, room, events, PR states and beat waits |
| `packages/run/src/app/quota-cli.ts` | The `orc quota` command |
| `packages/run/src/app/settings-cli.ts` | The `orc app settings` argument parsing, the read of the Orc home files and the validation of a proposed file |
| `packages/run/src/app/settings-projection.ts` | The settings the Herdr App may see, with credentials, command arguments and raw wait text left out |
| `packages/run/src/app/dispatch-args-runner.ts` | The `orc runner` verb parsing and the shared `--json` flag and reach split |
| `packages/run/src/app/dispatch-args-heavy.ts` | The `orc heavy` verb parsing |
| `packages/run/src/app/help.ts` | The help pages: the overview, the per-command help, the usage error text and the closest-command suggestion |
| `packages/run/src/app/help-format.ts` | The help layout: wrapping to 80 columns, the usage block and the name and text tables |
| `packages/run/src/app/help-entries-run.ts` | The help entries for `orc run`, the run history commands, `orc chat`, `orc app`, `orc login` and `orc update` |
| `packages/run/src/app/help-entries-backlog.ts` | The help entries for `orc backlog` and its subcommands, `orc attention`, `orc beat`, `orc quota` and `orc merge` |
| `packages/run/src/app/help-entries-runner.ts` | The help entries for `orc runner` and `orc heavy` and their subcommands, and for `orc version` and `orc machines` |

## app SQLite dispatch

| Path | What it holds |
| --- | --- |
| `packages/run/src/app/dispatch-migrate.ts` | `orc backlog migrate`: the import and reconciliation, the `dispatch.active` marker that activates SQLite, and the dispatch activity lock |
| `packages/run/src/app/dispatch-sqlite.ts` | The SQLite entry point for the backlog and attention commands, which the installed CLI selects for a home with a `dispatch.active` marker |
| `packages/run/src/app/dispatch-sqlite-beat.ts` | `orc beat` in SQLite: the placements, the executors from `dispatch-executors.json` and the beat pass |
| `packages/run/src/app/dispatch-sqlite-merge.ts` | `orc merge` in SQLite: the merge stage and pending update kept in the task display |
| `packages/run/src/app/dispatch-sqlite-repository.ts` | The GitHub write adapter behind `orc merge` in SQLite, with the target from `dispatch-github.json` |
| `packages/run/src/app/dispatch-sqlite-records.ts` | The SQLite task and question reads shaped for the board, holds and parked questions |
| `packages/run/src/app/dispatch-sqlite-write.ts` | The revision-checked task update, the close, the drop and their refusals in SQLite |
| `packages/run/src/app/dispatch-sqlite-add.ts` | `orc backlog add` in SQLite, with its intake split and new task ids |
| `packages/run/src/app/dispatch-sqlite-tasks.ts` | The SQLite edit, depend, prioritize, close, landed close, child drop and posted mark |
| `packages/run/src/app/dispatch-sqlite-hold.ts` | `orc backlog hold` in SQLite and its hold questions |
| `packages/run/src/app/dispatch-sqlite-answer.ts` | `orc backlog answer` in SQLite and the pending delivery to an assigned task |
| `packages/run/src/app/dispatch-sqlite-inbox.ts` | The Inbox snapshot from SQLite rows and the answer to an Inbox item |

## widgets/beat

| Path | What it holds |
| --- | --- |
| `packages/run/src/widgets/beat/quota.ts` | The quota reading from the configured command and the pick of an account |
| `packages/run/src/widgets/beat/reviewer-room.ts` | The one quota read before a review round, and the beat's check that both reviews of a waiting run have a model |
| `packages/run/src/widgets/beat/beat.ts` | The beat: room, placement, take and start |
| `packages/run/src/widgets/beat/beat-close.ts` | The closing of finished runs and the running output time |
| `packages/run/src/widgets/beat/beat-close-runner.ts` | The runner record read for a close and the relay of answers and corrections to a running task |
| `packages/run/src/widgets/beat/beat-split.ts` | The application of a worker's split proposal when its run ends |
| `packages/run/src/widgets/beat/beat-update.ts` | The hourly update claim and the check on each dispatch machine |
| `packages/run/src/widgets/beat/beat-place.ts` | The room reading, the placement of each new task and the wait it names |
| `packages/run/src/widgets/beat/beat-origin.ts` | The `orc backlog origin` write of a parked task's machine and run, and its refusals |
| `packages/run/src/widgets/beat/load.ts` | The five minute load reading and the overloaded machines |
| `packages/run/src/widgets/beat/stall.ts` | The stalled run flag kept in the backlog logs |
| `packages/run/src/widgets/beat/task-events.ts` | The stall and PR events the beat records for every task |
| `packages/run/src/widgets/beat/yolo-merge.ts` | The beat's merge of a green done task's PR on a yolo project, through `orc merge` with `yolo-green` |
| `packages/run/src/widgets/beat/board.ts` | The terminal board and the `orc.backlog.v1` and `orc.beat.v1` JSON |
| `packages/run/src/widgets/beat/upstream.ts` | The beat’s read of each project’s upstream contributions and the scout task a change adds |
| `packages/run/src/widgets/beat/beat-attention.ts` | The beat attention pass: the actions it reports and queues and the questions the decider owns |
| `packages/run/src/widgets/beat/dispatch-beat.ts` | The SQLite beat pass, described in [Local adapter contract](./dispatch-contract.md#sqlite-beat-pass) |
| `packages/run/src/widgets/beat/dispatch-reserve.ts` | The recheck of a placement and the attempt and enqueue command it writes |
| `packages/run/src/widgets/beat/dispatch-attempt.ts` | The attempt query and the reading of a runner fact into attempt state |
| `packages/run/src/widgets/beat/dispatch-delivery.ts` | The runner chosen for each command and the acceptance of its result, with the hold after a rejected enqueue |

## features/attention-list

| Path | What it holds |
| --- | --- |
| `packages/run/src/features/attention-list/attention-view.ts` | The `orc attention` table and its `orc.attention.v1` JSON |

## features/backlog-planning

| Path | What it holds |
| --- | --- |
| `packages/run/src/features/backlog-planning/cli-add.ts` | The `orc backlog add` command and the intake split of an over budget request |
| `packages/run/src/features/backlog-planning/backlog-plan.ts` | The `orc backlog plan` view of a parent plan and the drop of a new child |
| `packages/run/src/features/backlog-planning/intake-plan.ts` | The planner model ask at intake and its five minute limit |
| `packages/run/src/features/backlog-planning/backlog-depend.ts` | The task dependency writes and the refusal when a wait would cycle |
| `packages/run/src/features/backlog-planning/backlog-hold.ts` | The task hold writes and the refusal when a task is already held |
| `packages/run/src/features/backlog-planning/backlog-drop.ts` | The `orc backlog drop` close of a new task as `dropped` and its refusals |
| `packages/run/src/features/backlog-planning/backlog-retry.ts` | The `orc backlog retry` return of a failed, stopped or start-failed task to `new` and its refusals |
| `packages/run/src/features/backlog-planning/backlog-edit.ts` | The `orc backlog edit` rewrite of a new task's title and body |
| `packages/run/src/features/backlog-planning/backlog-priority.ts` | The task priority writes and the refusal when a task is taken, started or closed |

## features/task-thread

| Path | What it holds |
| --- | --- |
| `packages/run/src/features/task-thread/note.ts` | The `orc backlog note` command and its refusal of a task id the backlog does not hold |
| `packages/run/src/features/task-thread/thread.ts` | The `orc backlog thread` view, built on each read from the task file, its attention items and its notes, and its `orc.thread.v1` JSON |

## features/chat

| Path | What it holds |
| --- | --- |
| `packages/run/src/features/chat/chat.ts` | The `orc chat` start of [Pi](https://pi.dev) on the orchestrator model with the chat tools |
| `packages/run/src/features/chat/chat-lifetime.ts` | The limits on how long the chat lives: a drawer chat's Pi stops when its lease or its session file goes away, and any chat's Pi stops when its terminal hangs up |
| `packages/run/src/features/chat/chat-tools.ts` | The chat tools and the poll that posts each closed task and each event into the chat once |
| `packages/run/src/features/chat/chat-tools-bundle.ts` | The chat tools as one JavaScript file, which is `null` from source and which the compile step replaces with the embedded bundle |
| `packages/run/src/features/chat/chat-parked.ts` | The chat's listing of parked questions, once per start and once per park |
| `packages/run/src/features/chat/chat-board.ts` | The chat's decision boards: the cards, the answers they record and the listing at each start |
| `packages/run/src/features/chat/chat-board-page.ts` | The decision board page and the record of its cards |
| `packages/run/src/features/chat/chat-lavish.ts` | The `lavish-axi` launcher that opens, reads and ends a board’s session |
| `packages/run/src/features/chat/chat-backlog.ts` | The chat view of the backlog: the open and closed task shapes and the held or parked decision a task waits on |
| `packages/run/src/features/chat/chat-board-bind.ts` | The binding of waiting decisions to board records and the words a finished card posts |
| `packages/run/src/features/chat/chat-closed.ts` | The closed task shape and the line the chat posts for it |
| `packages/run/src/features/chat/chat-command.ts` | The shell a chat tool runs through the shared [Bun](https://bun.com) layers |
| `packages/run/src/features/chat/chat-error.ts` | The error a chat tool fails with |
| `packages/run/src/features/chat/chat-inputs.ts` | The chat tool input shapes for add, hold, priority, edit, answer, board and merge |
| `packages/run/src/features/chat/chat-posts.ts` | The backlog read and the walk that delivers each closed task and event once |

## features/decider

| Path | What it holds |
| --- | --- |
| `packages/run/src/features/decider/decider.ts` | The decider: one call per open question it owns with the rules it reads, its reply checked as an answer on a quoted rule, an ask back, a duplicate link or an escalation, and that decision recorded on the item |
| `packages/run/src/features/decider/decider-guard.ts` | The asked actions and the fixed list of topics orc never hands the decider, and the words an ask back hands the worker |
| `packages/run/src/features/decider/decider-ask.ts` | The decider's call and the support check's call, which hand the decider's timeout to `askPiAssistant` in `entities/conversation-adapter` |
| `packages/run/src/features/decider/recommended.ts` | The recommended-option override for questions with a `Recommended:` line |
| `packages/run/src/features/decider/quoted-source.ts` | The check that a quoted rule is a whole clause of a rule the decider read |
| `packages/run/src/features/decider/support-check.ts` | The prompt and the verdict of the check that a quoted rule supports the decider's answer |
| `packages/run/src/features/decider/prompt-text.ts` | The prompt sections and the JSON object cut from a model's reply |

## features/heavy-commands

| Path | What it holds |
| --- | --- |
| `packages/run/src/features/heavy-commands/heavy-cli.ts` | The `orc heavy` path, check, watch and watch-once commands |
| `packages/run/src/features/heavy-commands/heavy-watch.ts` | The watchdog that reports stalled calls and queue slips |
| `packages/run/src/features/heavy-commands/heavy-watch-slip.ts` | The slip search that finds heavy tool processes outside a running heavy task |

## features/installing-the-app

| Path | What it holds |
| --- | --- |
| `packages/run/src/features/installing-the-app/app-install.ts` | The `orc app install` copy of the built [Herdr App](https://herdr.dev) mods, layout and keys merge |

## features/signing-in

| Path | What it holds |
| --- | --- |
| `packages/run/src/features/signing-in/sign-in.ts` | The `orc login` account set, the account folder and the vendor sign-in it runs there |
| `packages/run/src/features/signing-in/private-window.ts` | The default browser's private-window command and the opener script `orc login claude-second` hands to Claude |

## features/merging-a-pr

| Path | What it holds |
| --- | --- |
| `packages/run/src/features/merging-a-pr/merge.ts` | The `orc merge` guard and squash-merge |
| `packages/run/src/features/merging-a-pr/merge-poll.ts` | The waits between `orc merge` reads of an updated PR and `ORC_MERGE_POLL_SECONDS` |
| `packages/run/src/features/merging-a-pr/base-ci.ts` | The per-beat read of each repository's default branch for red push runs |

## features/queueing-a-task

| Path | What it holds |
| --- | --- |
| `packages/run/src/features/queueing-a-task/alert-stream.ts` | The one alert stream `orc runner start` queues in [pueue](https://github.com/Nukesor/pueue) |
| `packages/run/src/features/queueing-a-task/runner.ts` | The runner: the start, the kill and the token renewal through pueue |
| `packages/run/src/features/queueing-a-task/runner-instructions.ts` | The project instructions a start carries to the machine that queues the run |
| `packages/run/src/features/queueing-a-task/runner-result.ts` | The reading of a task's result and the `orc.runner.v1` JSON |
| `packages/run/src/features/queueing-a-task/runner-answer.ts` | `orc runner answer`: the answers it hands an asking run and the corrected answers it queues for a live run, locally or through a machine's command |
| `packages/run/src/features/queueing-a-task/hold.ts` | `orc runner hold`: the wait for a live token, the rerun and the folder removal |
| `packages/run/src/features/queueing-a-task/executor-adapter.ts` | The v1 adapter request `orc runner queue` serves for an executor: the command and query dispatch and the check that a reply matches its request |
| `packages/run/src/features/queueing-a-task/executor-queue.ts` | The executor's enqueue into one [pueue](https://github.com/Nukesor/pueue) group, the match of a receipt to its job and the attempt reading |
| `packages/run/src/features/queueing-a-task/runner-project.ts` | The project folder a checkout path resolves to |
| `packages/run/src/features/queueing-a-task/cli-stop.ts` | The stop of a started task: the kill, the result read and the close as stopped |

## features/running-a-task

| Path | What it holds |
| --- | --- |
| `packages/run/src/features/running-a-task/run.ts` | The `orc run` agent step: checkout checks, agent files and the Pi run in the sandbox |
| `packages/run/src/features/running-a-task/sandbox-plan.ts` | The per-provider preflight: the Pi login check, the model windows and the run's Pi folder |
| `packages/run/src/features/running-a-task/shared-packages.ts` | The shared install of a package provider's pinned git sources under `$ORC_HOME/pi-packages` and its links from a run's Pi folder |
| `packages/run/src/features/running-a-task/run-record.ts` | The terminal run report, its evidence files and the `report.md` write |
| `packages/run/src/features/running-a-task/run-exec.ts` | The sandbox a run opens, the install that prepares the copy and the steps that run in it |
| `packages/run/src/features/running-a-task/run-loop.ts` | The implement, check and fix steps of one run |
| `packages/run/src/features/running-a-task/run-finish.ts` | The review and PR steps after the checks pass |
| `packages/run/src/features/running-a-task/agent-failure.ts` | The reason a step's Pi exit or error reply gives, with the step, the account and the sign-in need |
| `packages/run/src/features/running-a-task/run-resume.ts` | The prior run's session and passed steps a resume starts from |
| `packages/run/src/features/running-a-task/checks.ts` | The check commands `.no-mistakes.yaml` names and their run in the copy |
| `packages/run/src/features/running-a-task/run-folders.ts` | A run's folders, its copy of the task text from a file or from an executor receipt and the instructions file `--instructions` names |
| `packages/run/src/features/running-a-task/history-write.ts` | The history checkpoints a run records as each step starts and ends |
| `packages/run/src/features/running-a-task/context-mark.ts` | The 150 thousand token compaction mark orc writes into the run’s Pi folder |
| `packages/run/src/features/running-a-task/report-run.ts` | The report run: the Pi run that writes a report file instead of opening a PR |
| `packages/run/src/features/running-a-task/run-deliverer.ts` | The two review turns, each in its own reviewer session, and the PR opener |
| `packages/run/src/features/running-a-task/run-place.ts` | The machine name a run records, read from `ORC_RUN_MACHINE` |
| `packages/run/src/features/running-a-task/worker-question.ts` | The end reason of a run stopped on an unanswered `orc_ask` and the prompt that resumes it |

## features/running-a-task review

| Path | What it holds |
| --- | --- |
| `packages/run/src/features/running-a-task/review-turn.ts` | The direct-PR review turn: the branch diff, the reviewer run and its findings |
| `packages/run/src/features/running-a-task/reviewer-map.ts` | The pick of each review's model from the reviewer map by quota room, and `NoReviewerRoom` |
| `packages/run/src/features/running-a-task/review-wait.ts` | The `reviewer-wait.json` a run writes when no reviewer has room, and the checkpoint a resume reads |
| `packages/run/src/features/running-a-task/pr-draft.ts` | The Pi turn that drafts the five author sections of the PR body |
| `packages/run/src/features/running-a-task/pr-body.ts` | The five author sections built from a draft, and the results text of Orc's Validation record |
| `packages/run/src/features/running-a-task/review-path-rules.ts` | The `review.path_instructions` entries of `.no-mistakes.yaml` that match a changed file, and the review prompt section they make |
| `packages/run/src/features/running-a-task/review-wait-checkpoint.ts` | The shape of the checkpoint `reviewer-wait.json` holds |

## features/running-a-task recovery

| Path | What it holds |
| --- | --- |
| `packages/run/src/features/running-a-task/run-boundary.ts` | The attempt checkpoints a run records as each step starts and ends, the branch claim, and the check of a checkpoint before a resume |
| `packages/run/src/features/running-a-task/run-checkpoints.ts` | The checkpoint callbacks a run records into its history, and the failed-run report |

## features/seeing-runs

| Path | What it holds |
| --- | --- |
| `packages/run/src/features/seeing-runs/show.ts` | The `orc show` reading of one run from the history |
| `packages/run/src/features/seeing-runs/run-history-view.ts` | The `orc runs` table and its `orc.runs.v1` JSON |
| `packages/run/src/features/seeing-runs/run-facts.ts` | The facts `orc runs --json` reads beside each run: its title, latest step and open questions |
| `packages/run/src/features/seeing-runs/step-log.ts` | The `orc log` reading of one step's output file |
| `packages/run/src/features/seeing-runs/run-metrics.ts` | The `orc metrics` counts of each run's failed steps, gate stops, minutes and fix rounds, and its `orc.metrics.v1` JSON |
| `packages/run/src/features/seeing-runs/run-scores.ts` | The `orc score` step score writes: the 1 to 5 check, the note and the unknown run and step errors |
| `packages/run/src/features/seeing-runs/other-machines.ts` | The other dispatch machines’ runs `orc runs --json` adds, and the `machines` it names for those that fail |
| `packages/run/src/features/seeing-runs/machine-versions.ts` | The `orc version --json` and `orc machines --json` reading of each dispatch machine's slots, `pinnedOnly` setting and version, and the error for a machine that does not answer |

## features/cleaning-runs

| Path | What it holds |
| --- | --- |
| `packages/run/src/features/cleaning-runs/cleanup.ts` | The `orc runs cleanup` plan, its preview and `--apply`, and what it keeps for a task that is not closed or still has an open pull request |
| `packages/run/src/features/cleaning-runs/run-folders.ts` | The run folders and dated archives cleanup deletes, and the checkouts it refuses to delete |

## features/updating-orc

| Path | What it holds |
| --- | --- |
| `packages/run/src/features/updating-orc/update.ts` | The registry read and the choice of installer for `orc update` |
| `packages/run/src/features/updating-orc/launcher-release.ts` | The preparation and selection of a versioned launcher release, a source checkout or an unpacked compiled archive |

## entities/agent

| Path | What it holds |
| --- | --- |
| `packages/run/src/entities/agent/pi.ts` | The Pi prompt and the check of its final reply |
| `packages/run/src/entities/agent/pi-run.ts` | The Pi process in JSON mode: its event lines, the agent log, the session file and the idle stop |
| `packages/run/src/entities/agent/agents.ts` | The agent file parsing and lookup |
| `packages/run/src/entities/agent/asset-path.ts` | `assetPath`, which turns a bundled file import such as `./implementer-<hash>.md` into a path beside the running bundle and passes an absolute path through |
| `packages/run/src/entities/agent/long-session.ts` | The long session watch: the turn and compaction counts, the handover note and the handover prompt |
| `packages/run/src/entities/agent/orc-ask-extension.ts` | The Pi extension orc copies into the run's Pi folder, which adds the `orc_ask` tool |
| `packages/run/src/entities/agent/worker-ask.ts` | The orc side of `orc_ask`: the `ask-<n>` ids, the `asking.json` it writes, the answers it hands back, the corrected answers it hands on after Pi's next tool call and the 10 minute wait. A run started by an executor registers its asks and reads its answers in the executor's `receipts.sqlite` |

## entities/executor

| Path | What it holds |
| --- | --- |
| `packages/run/src/entities/executor/database.ts` | The executor folder's `machine.json` check, the `receipts.sqlite` tables of attempts, review receipts, questions and answers, and the recovery of reviews whose process has stopped |
| `packages/run/src/entities/executor/identity.ts` | The enqueue input, the attempt object ID, the per-home branch and the Pueue label and group |
| `packages/run/src/entities/executor/receipts.ts` | The attempt receipts: the reservation against the home and machine limits, the queue ID and the finished outcome |
| `packages/run/src/entities/executor/review-receipts.ts` | The review receipts: the accepted key, the slot a running review holds, its owner and its saved result |
| `packages/run/src/entities/executor/slots.ts` | The check for a free slot against the home and machine limits, counting running attempts and reviews |
| `packages/run/src/entities/executor/questions.ts` | The question versions a run registers, the answers the executor accepts for an observed revision and their close |
| `packages/run/src/entities/executor/launch.ts` | The check that a started run matches its receipt, and the single claim of that receipt |

## entities/attention

| Path | What it holds |
| --- | --- |
| `packages/run/src/entities/attention/beat-action.ts` | The beat actions each beat step reports |
| `packages/run/src/entities/attention/attention.ts` | The attention queue, item answers and withdrawals, and the review questions, run events, and overdue waits it holds |
| `packages/run/src/entities/attention/attention-store.ts` | The item files and their exclusive write claims |
| `packages/run/src/entities/attention/attention-overdue.ts` | The age of an attention item and whether an open item is overdue |
| `packages/run/src/entities/attention/attention-hold.ts` | The overdue-wait item a held task opens once its `--until` day has passed |
| `packages/run/src/entities/attention/attention-stale.ts` | Which open items a closed task or a changed task leaves stale |
| `packages/run/src/entities/attention/attention-item.ts` | The item file shape, the decider's decisions it records and their text |
| `packages/run/src/entities/attention/pull-request-retry.ts` | The one rerun of a red PR's failed Actions jobs, before the `check-red` item |
| `packages/run/src/entities/attention/failing-command.ts` | The `failing-command` items of running runs whose command keeps failing |
| `packages/run/src/entities/attention/update-result.ts` | The update lines and the `update-failed` items for dispatch machines |
| `packages/run/src/entities/attention/attention-cleanup.ts` | The decided items `orc runs cleanup` deletes and the check that each is unchanged before it goes |

## entities/orc-update

| Path | What it holds |
| --- | --- |
| `packages/run/src/entities/orc-update/index.ts` | The `orc.update.v1` result and version comparison |

## entities/backlog

| Path | What it holds |
| --- | --- |
| `packages/run/src/entities/backlog/backlog.ts` | The backlog folders, the id reservation, the atomic take of a task and the task IDs cleanup treats as not closed |
| `packages/run/src/entities/backlog/task-record.ts` | The task file and its frontmatter |
| `packages/run/src/entities/backlog/task-dependency.ts` | The child counts and the waits on dependencies and merged siblings |
| `packages/run/src/entities/backlog/split.ts` | The `orc.split.v1` planner document and the parent with vertical slice children it applies |
| `packages/run/src/entities/backlog/backlog-write.ts` | The backlog file helpers: the error, the scratch publish, the folder paths, the file take and the publish from a taken file |
| `packages/run/src/entities/backlog/runner-label.ts` | The task branch names, the run labels and the file keys the runner files use |
| `packages/run/src/entities/backlog/task-kind.ts` | The task, run and report kinds, the agent report file name and the run folder |
| `packages/run/src/entities/backlog/task-record-render.ts` | The task file rendering from a task record |
| `packages/run/src/entities/backlog/task-record-text.ts` | The PR URL form a task file keeps and the calendar date check |
| `packages/run/src/entities/backlog/task-record-answer.ts` | The answer to a parked question: yours or the decider's, and the decider's answer yours replaced |
| `packages/run/src/entities/backlog/notes.ts` | The task notes under `notes/`: one `<task-id>.jsonl` file per task, each note one appended line with its time, writer and text |

## entities/conversation-adapter

| Path | What it holds |
| --- | --- |
| `packages/run/src/entities/conversation-adapter/index.ts` | The v1 conversation adapter, described in [Conversation adapter](./conversation-adapter.md) |
| `packages/run/src/entities/conversation-adapter/chat.ts` | The chat reading and the chat send in a Pi session |
| `packages/run/src/entities/conversation-adapter/assistant.ts` | The assistant reply to an open question revision |
| `packages/run/src/entities/conversation-adapter/receipts.ts` | The receipt store port and the claim, confirm and release around each command |
| `packages/run/src/entities/conversation-adapter/pi-assistant.ts` | The Pi call on `models.decider` with the policy as its system prompt and no tools |

## entities/dispatch-store

| Path | What it holds |
| --- | --- |
| `packages/run/src/entities/dispatch-store/index.ts` | The opening of `dispatch.sqlite` in a home in WAL mode and the store's one synchronous write transaction |
| `packages/run/src/entities/dispatch-store/schema.ts` | The tables for tasks, attempts, questions, commands and observations and their indexes, the `dispatch_home` table that holds the home ID, and the migration to schema version 2 |
| `packages/run/src/entities/dispatch-store/cli-schema.ts` | The version 2 display tables for tasks and questions, the `inbox_items` table, and their record schemas |
| `packages/run/src/entities/dispatch-store/cli-records.ts` | The reads and writes of the task and question display records and the Inbox items |
| `packages/run/src/entities/dispatch-store/result.ts` | The `DispatchStoreError` and `StoreResult` type, the strict record decoders, the home check, and the `BEGIN IMMEDIATE` transaction and savepoint helpers |
| `packages/run/src/entities/dispatch-store/records.ts` | The task and question records: their reads, writes and revision checks |
| `packages/run/src/entities/dispatch-store/attempts.ts` | The attempt records and the reservations a runner holds |
| `packages/run/src/entities/dispatch-store/outbox.ts` | The unconfirmed commands, their retry by command key and the results recorded for them |
| `packages/run/src/entities/dispatch-store/observations.ts` | The latest observation of each kind and object, and the recording of an adapter response |
| `packages/run/src/entities/dispatch-store/reviews.ts` | The read of a saved review result: the confirmed `review.run` command of the same home whose stored input equals the request and whose result decodes as `ReviewResultV1` |
| `packages/run/src/entities/dispatch-store/review-schema.ts` | The `completed_reviews_by_head` partial index on `commands` and the SQL conditions that mark a command as a completed review |

## entities/events

| Path | What it holds |
| --- | --- |
| `packages/run/src/entities/events/events.ts` | The chat events under `events/`, their posted marks and the alert fires the backlog lists |
| `packages/run/src/entities/events/alert-events.ts` | The reading of each `alerts.jsonl` line as one alert fire |
| `packages/run/src/entities/events/chat-event.ts` | The chat event shape: its key, time and text |
| `packages/run/src/entities/events/pr-state.ts` | The PR state the beat records under `pr-state/`: its read and write, and a task's PR state from its merged and closed events before that file |

## entities/github-read

| Path | What it holds |
| --- | --- |
| `packages/run/src/entities/github-read/index.ts` | The read-only adapter that answers v1 requests with batched [GitHub](https://github.com) readings, described in [GitHub read adapter](./github-read-adapter.md) |
| `packages/run/src/entities/github-read/address.ts` | The checks and parsing of a repository URL and of an issue or pull request URL |
| `packages/run/src/entities/github-read/facts.ts` | The query fields and decoded values for proposals, pull requests, base CI, and upstream items |

## entities/gitlab

| Path | What it holds |
| --- | --- |
| `packages/run/src/entities/gitlab/index.ts` | The publication and proposal-read adapter, described in [GitLab delivery adapter](./gitlab-adapter.md) |
| `packages/run/src/entities/gitlab/api.ts` | The authenticated merge request API calls and response schemas |
| `packages/run/src/entities/gitlab/facts.ts` | The mapping from GitLab states to the shared proposal value |
| `packages/run/src/entities/gitlab/git.ts` | The remote branch read and creation-only push |

## entities/heavy-queue

| Path | What it holds |
| --- | --- |
| `packages/run/src/entities/heavy-queue/heavy.ts` | The heavy settings, the stand in folder and the default heavy tool list |
| `packages/run/src/entities/heavy-queue/heavy-setup.ts` | The reading of the heavy settings and the writing of the stand in folder and of the `ci-only.bash` guard file |
| `packages/run/src/entities/heavy-queue/heavy-standin.ts` | The three line stand in launchers that start the helper for each heavy tool, and the `BASH_ENV` guard script |
| `packages/run/src/entities/heavy-queue/heavy-agent-wrapper.ts` | The agent wrappers that start an external review tool's agent under `HEAVY_TESTS_CI_ONLY=1` and the stand in folders |
| `packages/run/src/entities/heavy-queue/heavy-classify.ts` | The per tool decision of which calls queue and which targeted calls take priority |
| `packages/run/src/entities/heavy-queue/heavy-standin-main.ts` | The helper a stand in launcher starts, and the waiter a queued pueue task starts, and `isStandinInvocation` and `runStandinInvocation`, which the compiled orc entry uses to run a stand in call itself. `packages/run/scripts/build-heavy-standin.ts` compiles it with Bun bytecode into `packages/run/dist/heavy-standin` |
| `packages/run/src/entities/heavy-queue/heavy-standin-exec.ts` | The helper's run of a call: the classify probe, the real tool as a child, the through command and the queued call waiter |
| `packages/run/src/entities/heavy-queue/heavy-standin-helper.ts` | The helper command and the folders the sandbox reads to start it. The helper uses the [npm](https://www.npmjs.com) bin link for an npm install. |
| `packages/run/src/entities/heavy-queue/heavy-standin-runtime.ts` | The stand in runtime: the real tool lookup, the bypass event, the plan of a call and the queue wait |
| `packages/run/src/entities/heavy-queue/heavy-standin-refusal.ts` | The refusal of a test run, of a test runner called by path, or of a Bun runtime override, under `HEAVY_TESTS_CI_ONLY=1` |
| `packages/run/src/entities/heavy-queue/heavy-runner-entry.ts` | The reading of the script file a `bun` or `node` call starts, to find a test runner bin, and the check for Bun runtime overrides |
| `packages/run/src/entities/heavy-queue/heavy-process-tree.ts` | The process tree walk that finds a call inside a held slot or under the through command |
| `packages/run/src/entities/heavy-queue/heavy-pueue-task.ts` | The reading of pueue status and log JSON for the queue wait and the exit code |

## entities/orc-rules

| Path | What it holds |
| --- | --- |
| `packages/run/src/entities/orc-rules/orc-rules.ts` | The reading of `<ORC_HOME>/orchestrator.md` and the projects' instructions files that the chat and the decider load |

## entities/parked-runs

| Path | What it holds |
| --- | --- |
| `packages/run/src/entities/parked-runs/parked.ts` | Parking a run's task on its questions, and the answer to a hold or a question |

## entities/pull-request

| Path | What it holds |
| --- | --- |
| `packages/run/src/entities/pull-request/pr-view.ts` | The `gh pr view` reading of a task's PR and its check verdicts |
| `packages/run/src/entities/pull-request/merge-basis.ts` | The `owner-word` and `yolo-green` bases `orc merge` takes |
| `packages/run/src/entities/pull-request/changed-files.ts` | The `ChangedFile` schema, the `changedFile` converter shared by the files API reader and merge-files observation, and the changes that wait for the owner's merge word |
| `packages/run/src/entities/pull-request/direct-pr.ts` | The direct PR opener: the push, the existing check, the create, the refresh of an open PR's body, and the opened or failed record |
| `packages/run/src/entities/pull-request/validation.ts` | Orc's delimited Validation record and the rule that replaces only an unedited record Orc owns |

## entities/repository-write

| Path | What it holds |
| --- | --- |
| `packages/run/src/entities/repository-write/contract.ts` | The [GitHub](https://github.com) target, publication and checked-proposal inputs, result types, and repository write error |
| `packages/run/src/entities/repository-write/github.ts` | Git and GitHub CLI calls, repository identity checks, and decoded API replies |
| `packages/run/src/entities/repository-write/index.ts` | The `runGitHubWriteAdapter` request handler and command and observation routing |
| `packages/run/src/entities/repository-write/proposal.ts` | Checked-head branch updates and merges, update retry reconciliation, the rejected results for a branch update conflict, a branch behind its base and an unmergeable proposal, and merge-files observations |
| `packages/run/src/entities/repository-write/publish.ts` | Publication and retry reconciliation by remote commit, repository, source branch, and base |

## entities/review-adapter

| Path | What it holds |
| --- | --- |
| `packages/run/src/entities/review-adapter/index.ts` | The v1 adapter for `review.run`, described in [Review adapter](./review-adapter.md) |
| `packages/run/src/entities/review-adapter/pi-review.ts` | The protected review run: the quota check for each reviewer, the slot reservation and the review's Pi turns through `runPi` |

## entities/review-gate

| Path | What it holds |
| --- | --- |
| `packages/run/src/entities/review-gate/answer-wait.ts` | Read and wait for answers in the run folder, or in the executor's `receipts.sqlite` for a run an executor started |
| `packages/run/src/entities/review-gate/hold-release.ts` | Read hold releases and format the guidance they carry |

## entities/run-history

| Path | What it holds |
| --- | --- |
| `packages/run/src/entities/run-history/report.ts` | The `report.md` shape and the signal facts it carries |
| `packages/run/src/entities/run-history/run-history.ts` | The records home, the [SQLite](https://sqlite.org) run history and `orc runs` |
| `packages/run/src/entities/run-history/gate-refusals.ts` | The gate and rule parse from a failed check’s output, the `refusal` history signals and `orc refusals` |
| `packages/run/src/entities/run-history/history-resume.ts` | The resume reads from the run history: the latest run for a branch, its steps, its check rounds and its fixes |
| `packages/run/src/entities/run-history/history-cleanup.ts` | The cleanup's history handle, the stop of stale running rows and the deletion of finished runs with their steps |

## entities/task-copy

| Path | What it holds |
| --- | --- |
| `packages/run/src/entities/task-copy/checkout.ts` | The checks on the checkout a run starts from: its [git](https://git-scm.com) root, refused markers, uncommitted changes and branch name |
| `packages/run/src/entities/task-copy/worktree-excludes.ts` | The registered worktrees inside a checkout that its clean check leaves out |
| `packages/run/src/entities/task-copy/task-copy.ts` | The task copy under `$ORC_HOME/worktrees`, keyed by the project folder's name, a hash of its real path and the branch, its reuse and removal, and the agent's git identity |
| `packages/run/src/entities/task-copy/refresh.ts` | The fast-forward of the checkout's default branch when a run starts |
| `packages/run/src/entities/task-copy/copy-cleanup.ts` | The task copies and local branches cleanup removes, and the copies it keeps with their reason |

## entities/token

| Path | What it holds |
| --- | --- |
| `packages/run/src/entities/token/token.ts` | The `orc.token.v1` document, the token command and the [Claude](https://claude.com) credentials reading |
| `packages/run/src/entities/token/held-token.ts` | The owner-only token folder a run on another machine reads |

## shared/config

| Path | What it holds |
| --- | --- |
| `packages/run/src/shared/config/orc-config.ts` | The reading of `config.json`: the providers, the reviewer map and its JSON schema, the review fix round limit, the heavy queue tuning, the `orc update` install command and the implementer, fixer, orchestrator, planner and decider models |
| `packages/run/src/shared/config/provider-room.ts` | The default credential of a provider and the room reading a reviewer model takes |
| `packages/run/src/shared/config/json-file.ts` | The JSON config file reading and its `ConfigError` |
| `packages/run/src/shared/config/model-route.ts` | The choice of the configured provider for the agent models and the check of a token file |
| `packages/run/src/shared/config/dispatch-config.ts` | The reading of `dispatch.json` and `projects.json` |
| `packages/run/src/shared/config/machine-reach.ts` | The sweep ownership check and the remote command prefix |
| `packages/run/src/shared/config/delivery.ts` | The delivery modes and the run delivery a project and its tasks take |

## shared/dispatch-contract

| Path | What it holds |
| --- | --- |
| `packages/run/src/shared/dispatch-contract/index.ts` | The v1 adapter request, response, observation, command, result and proposal schemas, shared merge restrictions, and strict decoders for messages and records, described in [Local adapter contract](./dispatch-contract.md) |
| `packages/run/src/shared/dispatch-contract/records.ts` | The v1 task, attempt, question and command key record schemas |

## shared/dispatch-rules

| Path | What it holds |
| --- | --- |
| `packages/run/src/shared/dispatch-rules/index.ts` | The entry that exports the transition rules, described in [Local adapter contract](./dispatch-contract.md#transition-rules) |
| `packages/run/src/shared/dispatch-rules/tasks.ts` | The rules that reserve a waiting task for a new attempt and close a task |
| `packages/run/src/shared/dispatch-rules/attempts.ts` | The rule that applies a fresh reading to an attempt and the check of which attempts hold a slot |
| `packages/run/src/shared/dispatch-rules/questions.ts` | The rule that accepts, replays or refuses an answer and releases a hold with its last answer |
| `packages/run/src/shared/dispatch-rules/types.ts` | The record and command types the rules share, the refusal shape and the task and question identity checks |

## shared/lib

| Path | What it holds |
| --- | --- |
| `packages/run/src/shared/lib/agent-failure.ts` | The wording of an agent failure reason, the login and quota causes it reads, and the check that a reason asks for a sign-in |
| `packages/run/src/shared/lib/run-session.ts` | The `OrcRunError` a run fails with |
| `packages/run/src/shared/lib/toon.ts` | Read TOON fields and tables from command output |
| `packages/run/src/shared/lib/table.ts` | The table formatter the runs and refusals listings share |
| `packages/run/src/shared/lib/run-id.ts` | The new run id from the timestamp and a random part |
| `packages/run/src/shared/lib/file-claim.ts` | The exclusive claim for a file write shared by processes, which a later process breaks once its owner has exited or an hour has passed, and the shared or exclusive run-activity and dispatch-activity locks that keep runs, queue submissions and backlog commands out of a cleanup or a migration. It loads `bun:ffi` only when a lock is taken, so Pi can load it under Node, which takes no file locks |

## shared/process

| Path | What it holds |
| --- | --- |
| `packages/run/src/shared/process/git-run.ts` | The git calls orc makes on the host with the operator's git config hidden |
| `packages/run/src/shared/process/runner-error.ts` | The runner's error |
| `packages/run/src/shared/process/pueue-status.ts` | The pueue status shapes and the held-task lookup the runner reads |
| `packages/run/src/shared/process/runner-exec.ts` | The process running helpers: the quiet spawn, the output capture, the pueue call, the JSON reads and the group setup |

## shared/quota-source

| Path | What it holds |
| --- | --- |
| `packages/run/src/shared/quota-source/index.ts` | The entry that exports the quota command, the subquo decoding and the quota adapter |
| `packages/run/src/shared/quota-source/adapter.ts` | The quota adapter and the check of a quota observation at the time of use, described in [Dispatch quota adapter](./dispatch-quota-adapter.md) |
| `packages/run/src/shared/quota-source/quota-command.ts` | The run of the configured quota command and the account readings it prints |
| `packages/run/src/shared/quota-source/subquo.ts` | The decoding of a `subquo.v1` snapshot into account readings |
| `packages/run/src/shared/quota-source/subquo-program.ts` | The path of the subquo copy installed with orc's npm package |

## shared/review-transitions

| Path | What it holds |
| --- | --- |
| `packages/run/src/shared/review-transitions/index.ts` | The entry that exports the review start and result rules and the finding severity mapping |
| `packages/run/src/shared/review-transitions/requests.ts` | The rules that decide whether a review may start, waits for an answer, a result or reviewer room, or applies a result to the current attempt and commit |
| `packages/run/src/shared/review-transitions/continuation.ts` | The next step after a review result in `orc` mode and `direct-PR` mode: fix, publish, stop or wait for quota |
| `packages/run/src/shared/review-transitions/findings.ts` | The mapping of `error`, `warning` and `info` to `blocker`, `major` and `minor`, and the finding identity checks |

## shared/sandbox

| Path | What it holds |
| --- | --- |
| `packages/run/src/shared/sandbox/sandbox-kind.ts` | The sandbox kinds a run takes |
| `packages/run/src/shared/sandbox/nono.ts` | The [nono](https://nono.sh) sandbox environment, its roots and the `nono why` check of a rendered profile |
| `packages/run/src/shared/sandbox/nono-exec.ts` | The opening of the nono sandbox a run's commands go through: the runtimes, the shims and the checked profile |
| `packages/run/src/shared/sandbox/standin-dir.ts` | The stand in folder suffix nono strips from the host path |
| `packages/run/src/shared/sandbox/agent-exec.ts` | The one way a run starts Pi and the checks, in `nono run` or on the host, with the environment built from an allow list |
| `packages/run/src/shared/sandbox/host.ts` | The host-side processes and tools orc runs outside nono, and the guard on host git |
| `packages/run/src/shared/sandbox/nono-profile.ts` | The nono profile that lets a command write only the copy, its git data, the Pi session folder and the run's `sessions` folder, and routes the model credential |
| `packages/run/src/shared/sandbox/git-config.ts` | The git config parsing that finds the credentials, includes and submodules a checkout carries |

## Entry point

| Path | What it holds |
| --- | --- |
| `packages/run/src/bin.ts` | The orc entry point, which a compiled orc also takes as the heavy stand in helper when its first word is a stand in call, `orc-heavy-wait`, `orc-ci-only` or `orc-ci-only-path` |

## Package files

| Path | What it holds |
| --- | --- |
| `packages/run/scripts/launch.sh` | The shell entry of the npm `orc` bin, which finds Node and starts `launch.js` |
| `packages/run/scripts/launch.ts` | The Node launcher, which `bun run build:launcher` bundles into `packages/run/dist/launch.js`. It runs the compiled orc from the platform package, else the bundled `dist/bin.js` with Bun |
| `packages/run/agents` | The bundled agent files |
| `packages/run/agents/decider-policy.md` | The written policy the decider answers under |
| `packages/run/agents/reviewer.md` | The bundled reviewer prompt, which the project's `.orc/agents/reviewer.md` and then `$ORC_HOME/agents/reviewer.md` override |
| `packages/run/agents/support-check-policy.md` | The written policy the check that a rule supports the decider's answer runs under |

## Tests and workspace

| Path | What it holds |
| --- | --- |
| `tests/unit` | The in-process unit tests at the workspace root |
| `tests/e2e` | Tests that run the `packages/run/dist/bin.js` bundle, git, or nono as a process. Run `bun run bundle` after changing the source. Set `ORC_PI_E2E=1` for the live Pi run. |
| `tests/fixtures/runner/pueue` | The pueue 4 status JSON the runner tests read |
| `tests/fixtures/situations` | The saved Orc situations that `bun run fixtures` opens, with the Herdr App mapping in its `herdr/` subdirectory. See [Open a saved Orc situation](../herdr-app-development.md#open-a-saved-orc-situation) |
| `tests/live` | The tests that run a real nono sandbox with `ORC_NONO_E2E=1` set, or the host's Pi, through the `test:live` script at the workspace root |
| `.no-mistakes.yaml` | The project's check commands, review rules, and the pipeline's CI settings |
