---
kind: reference
---
# Read Board and Resources

Select **Board** or press `cmd-1` to inspect backlog tasks.
Select **Resources** or press `cmd-2` to see quota and machine capacity.

## Read the Board tab

![Board showing example garden tasks in five lanes](images/herdr-board.png)

The Board places new tasks in Planned, running tasks in Running, and closed tasks in Done.
A task appears in Awaiting you when the Inbox lists an item for it, so the lane and the Inbox agree.
A question the agent owns leaves the task in its own lane.
Backlog stays empty.
A queued card names the machine, with a monitor icon, and, when available, how many tasks are ahead.
The Machines table and the task's Run row show the same icon beside a machine name.

Select a project to filter the lanes, or select All to show every project.
Select a lane header to fold or open it.
Backlog and Done start folded.
Each lane scrolls independently.
Click inside a lane before using the arrow keys, Page Up, Page Down, Home, or End.

## Read a task

![Task panel showing a held example task with one answered and one open question](images/herdr-task-held.png)

Select a card to open its task panel.
Select the card again, press Escape with the Board focused, or use the **Close task** icon to close the panel.
Each newly opened task starts on **Description**.
Switching between the task panel's tabs does not reset the panel.
While the panel loads that task, it shows **Reading the task** instead of details or errors from your previous selection.
If a backlog read omits the selected task, the panel stays open.
The **Close task** icon is available while details are loading, missing, or unreadable.

| Tab | What it shows |
| --- | --- |
| Thread | Questions, answers, decisions, and notes in time order, each beside a person avatar for you or a robot avatar for the agent. A settled pick folds to one line, **You chose: …** or **Chose: …**, and opens to the question, context and options it was answered with. A closing **Decision record** folds the answers again under **You chose** and **Chose**, each agent answer with its basis or `Not recorded` |
| Description | The task body, with Markdown formatting and a copy button on each code block |
| Info | The account, run, and branch, then `Waits for reviewer` with the reason a parked task waits for a reviewer with room, then the PR, dependencies, times, priority, and assets |

Select an answer option and select **Submit**, or open **Write a different answer**, type an answer and select Send.
The panel shows an error if the answer command fails.
A run event question has no answer box.
A hold without questions on a task that waits on other tasks has no answer box and reads **Waits on** and their IDs.

### Open a run or manage a PR

Select **Open run** to open the newest of this task's runs that this machine recorded, in Agents.
The list comes from `orc runs --json --local`.
While a task is queued, its queue position replaces that button.

Select a PR link to open it in your browser.
For an open PR, select **Merge** and confirm to squash the PR into its base branch.

<div id="read-the-resources-tab"></div>

## Read Resources

Select the **Resources** icon next to **Inbox** and **Settings**.

![Resources with example quota windows for two accounts and two machines](images/herdr-resources.png)

Subscriptions shows each account's quota windows.
An account with no window shows the reason it has none in place of its windows, such as subquo reading it as `auth_required`.
When the reason is another machine's failure, it starts with that machine's name.
A remote machine whose quota could not be read, or whose reading is more than 5 minutes older than this machine's, shows a line below the table that starts with its name, such as `other-host: quota reading is stale`.
The Used bar compares usage with elapsed time and turns red when usage is ahead.
A window with no known cycle shows its usage with no elapsed-time mark.
Runs out shows an estimate only when the quota will run out before reset.

Machines shows local and configured remote resources.
Load turns red above the machine's core count.
Orc runs counts running [pueue](https://github.com/Nukesor/pueue) tasks in the `orc` group.
An unreadable machine shows dashes and a reason below the table.

Subscriptions and Machines read separately, so machines show before the slower quota read ends.
Both refresh every minute, whichever view is open.
Each table shows when it was read and keeps its last rows during a refresh.
When a refresh fails, **Refresh failed:** and the reason appear below the read time.
The last rows stay.
Resources formats Markdown in report warnings and errors.
Resources reads the [overview reports](dash-resources.md#print-the-resources-tab-reports).

![Resources with the second machine unreachable](images/herdr-resources-unreachable.png)
