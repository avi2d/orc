---
kind: how-to
---
# Show orc in the Herdr App

The `orc` layout adds Board and Agents tabs to the [Herdr App](https://herdr.dev).
Open Resources, Inbox, and Settings from the icon buttons on the right side of the tab bar.
Chat is available in each view.
Run `orc app install` after each orc upgrade to update the mods.
The command builds mods from a checkout, so a separate `bun run build` is not needed.

## Before you begin

- The Herdr App, run at least once so that `~/.config/herdr-app` exists.
- `orc` on the `PATH` of your login shell, since the mods run it through the App.
- `orc-dash` on that `PATH` too, for Resources.
- For a second machine in Resources, `ORC_DASH_REMOTE_RESOURCES` and `ORC_DASH_REMOTE_PUEUE` set where the App runs, as [orc-dash](dash.md) describes.

## Install the layout

To install the layout:

1. Run `orc app install`.
1. Run `herdr-app do layout.switch --name orc`, or press the `layout.switch` key until the `orc` layout shows.
   Check `keys.json` for your `layout.switch` binding.
   Use it again to return to your other layout.

The install command copies the `orc-tabs`, `orc-board`, `orc-task`, `orc-resources`, `orc-agents`, `orc-changes`, `orc-inbox`, `orc-settings`, `orc-chat`, and `orc-design-system` mods into `~/.config/herdr-app/mods/`.
It also copies `orc.json`, `orc.svg`, and `orc-design-system.json` to `~/.config/herdr-app/layouts/`.
It adds the number shortcuts under `layout:orc` in `keys.json`.
On upgrade, it updates the old Orc number shortcuts and removes the old `cmd-k` binding for the drawer.
Custom bindings stay in place and are reported as skipped.
The command writes only names beginning with `orc`, leaving Herdr's own mods and layouts untouched.

## Open a view

Chat, Backlog, and Agents are tabs.
Resources, Inbox, and Settings are icon buttons on the right.

| View | Key | What it shows |
| --- | --- | --- |
| Chat | 1 | The running `orc chat` session, with its terminal and turns |
| Backlog | 2 | The board's five lanes and the task panel for the selected card |
| Resources | 3 | Each subscription's quota windows, and each machine's cores, load, memory, disk and running orc runs |
| Agents | 4 | Runs and queued tasks, and the selected run's thread, step output, changes, and review or report |
| Inbox | 5 | Every open question, decision, hold, event and PR that Orc assigns to you, across all tasks |
| Settings | 6 | Local Orc files, beat waits, and configured machine order |

Resources refreshes in the background, and the other views refresh while visible.
Each view shows a reason when a command fails.
Click an underlined link in any view to open it in your browser.
Hover over a tab or icon button to see its shortcut, such as `⌘1` on macOS, `Super+1` on Linux, and `Ctrl+1` on Windows.
If a control in the tab bar has keyboard focus, pressing a view shortcut moves focus to the control for that view.
The **Inbox** button shows how many open questions need your answer.
It shows `9+` for ten or more questions and no badge when none need an answer.
Drag over prose in a Thread, an Event card, or Inbox details, then press your platform's copy shortcut.

## Check local settings

Select the **Settings** gear at the right of the tab bar, or use shortcut 6.
Choose a section in the Settings sidebar.
In a narrow window, use the **Settings section** menu instead.
Use **Refresh** after a change on disk.
Settings does not change any file.

### Files

Choose **Files** to see the paths and status of local Orc files, including files Orc could not find.
Each row says what Orc uses the file for.
**Related files** lists instruction paths without checking their contents.
**Project agent instructions** shows the path relative to the checkout as supplied by Orc.
Select the copy icon after a path to copy the full path as supplied, without opening the file.

### Beat status

Choose **Beat status** to see when the scheduler last wrote its wait report and which tasks it left waiting.
If the last report is at least 15 minutes old, the page shows **No recent report**.
The report time does not tell you whether your schedule is still active.
Tasks with the same explanation appear together.
Each task shows its title and ID, or just its ID if the title is unavailable.
Select a task to open its [task panel in Backlog](herdr-app-board.md#read-a-task).

### Dispatch

Choose **Dispatch** to see machines in the configured order reported by `orc app settings --json`.
Dispatch needs an Orc CLI that reports machine priorities.
Each machine name shows a monitor icon.
Each row shows a badge such as "Priority 1", or "No priority" when the machine has no configured priority.
The list does not predict where the beat will start a task.
Slot counts show configured limits, not live use.
Rows show the load limit when set.
Orc labels a machine "Pinned or parked tasks only" when `pinnedOnly` is on in the [dispatch configuration](run/backlog-configuration.md#dispatch-configuration).
A run parked on that machine can resume there even if the task has no pin.

## Open the design system gallery

Open **Settings** and select **Design system** to see Orc's colours and components with sample data.
In **Examples**, open a component to try all its variants on one page.
The page shows the matching shadcn example beside Orc's and links to the shadcn original.
To open the gallery directly, run `herdr-app do layout.switch --name orc-design-system`.
To return, select **Back to Orc**, press Escape, or run `herdr-app do layout.switch --name orc`.

## Answer in the Inbox

Select **Inbox** or use shortcut 5 to see everything Orc assigns to you, oldest first.

![Inbox with an overdue event and decisions assigned across tasks](images/herdr-inbox.png)

Each card shows the task ID and title, who asks, the subject, each option with its outcome, and the recommendation.
The Inbox formats Markdown in the question under **About**, the options, and the other text on the card.
An option with a picture shows as a tile, and others as buttons.
The Inbox outlines the recommended option.
If Orc did not record options, the card shows the original text and says **No options recorded**.
An overdue card shows how long it has waited.
The Agents tab shows the same question in the **Thread** tab of its run.

To answer a question, a decision, a hold or an event:

1. Click an option, or type an answer and press Enter or **Send**.
1. The Inbox runs the command for that item, and the card shows **Answer recorded**:
   - `orc backlog answer <task> <id>=<answer>` for a question or a decision.
   - `orc backlog answer <task> <answer>` for a hold.
   - `orc attention answer <item> <answer>` for an event, such as a run that died.
     It does not run the option's outcome.

For an overdue hold, type an answer, or click **drop** and give a reason to run `orc backlog drop <task> <reason>`.

To merge a PR that waits:

1. Click **merge**, or **Merge PR** when Orc recorded no options.
1. Confirm the dialog to squash the PR into its base branch.

Click **hold** to leave the PR open, and the Inbox runs `orc attention answer <item> hold`.
A failed command shows the first line of its error on its card.

## Read agent decisions

Below **Waiting on you**, **Agent decisions** lists automatic answers you have not opened in this App.
Open a row to see the question, the answer, and the reason Orc recorded.
The decision shows Markdown in the task title, question, answer, and reason.
Choose **Back** to return to the Inbox.
The App clears a row once its detail opens, even if you do not change the answer.
The task's Thread keeps the full history.

If the parked question has another recorded choice, choose **Replace answer**, pick the alternative, and choose **Save replacement**.
Orc refuses the save if the question or its answer has changed.
After a save, the detail shows both answers and keeps the reason for the previous one.
A save records the replacement without confirming that the run received it.

## Holds that wait on tasks

A hold without questions on a task that waits on other tasks has no Inbox card, because an answer would not start it.
Its Agents card and task panel read **Waits on** and those task IDs instead.
The hold returns once those tasks are done, merged where they ship, or closed without being done, since no beat reopens them.
A dated hold also returns as an overdue card once its date passes.

## Tab guides

<div id="read-the-board-tab"><span id="read-a-task"></span><span id="read-the-resources-tab"></span></div>

[Backlog and Resources](herdr-app-board.md) covers tasks, quota, and machine capacity.
In **Backlog**, select the count in the **Awaiting you** lane header to open **Inbox**.

<div id="follow-a-run-in-the-agents-tab"><span id="approve-a-run-s-pr"></span><span id="read-a-run-s-changes"></span><span id="chat-with-orc"></span></div>

[Runs and chat](herdr-app-agents.md) covers the Agents and Chat tabs.
The **Project** select shows runs for configured projects by default.
Choose **All runs** in it to include runs from other projects.
Opening a run of another project from the Inbox switches the **Project** select to **All runs**.
A merged PR shows its run as Done, and a closed PR shows its run as Failed.
The merge button names each stage, as [Approve a run's PR](herdr-app-agents.md#approve-a-runs-pr) describes.

<div id="start-a-scratch-app"><span id="recapture-the-board-screenshots"></span><span id="change-the-mods"></span></div>

[Develop the mods](herdr-app-development.md) covers the scratch App and screenshots.

## Read a Checks step

On the **Agents** tab, select a run, open **Agent**, and select a **Checks** step such as **Checks 1**.
It shows one row per check with a status icon, its name, and its time.
If a log has no recorded check boundaries, the step shows the whole log instead.

Passed checks stay folded.
A failed check opens below its row.
Select the row to fold or reopen it.
For a failed `bun test` check, the step shows the failed test names, their errors, and the pass and fail counts.
For other failed checks, it shows the last 20 lines before the exit.
If the step ended before a check reported its result, the row says **Interrupted**.

![Agents tab showing a failed Checks step, showing passed typecheck and unit checks and a failed e2e check](images/herdr-agents-checks.png)

## Related topics

- [The orc-dash dashboard](dash.md)
- [Contribute](contribute.md)
