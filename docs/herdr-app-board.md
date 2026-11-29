---
kind: reference
---
# Read the Board and Resources tabs

Select **Board** or press `cmd-1` to inspect backlog tasks.
Select **Resources** or press `cmd-2` to see quota and machine capacity.

## Read the Board tab

![Board showing example garden tasks in five lanes](images/herdr-board.png)

The Board places new tasks in Planned, running tasks in Running, and closed tasks in Done.
A task appears in Awaiting you when the Inbox lists an item for it, so the lane and the Inbox agree.
A question the agent owns leaves the task in its own lane.
Backlog stays empty.
A queued card names the machine and, when available, how many tasks are ahead.

Select a project to filter the lanes, or select All to show every project.
Select a lane header to fold or open it.
Backlog and Done start folded.
Each lane scrolls independently.
Click inside a lane before using the arrow keys, Page Up, Page Down, Home, or End.

## Read a task

![Task panel showing a held example task with one answered and one open question](images/herdr-task-held.png)

The screenshot does not show the current Thread layout.

Select a card to open its task panel.
Select it again, press Escape, or select ✕ to close the panel.
The panel keeps its state when you switch tabs.

| Tab | What it shows |
| --- | --- |
| Thread | The task's questions, answers, decisions, and notes in time order |
| Description | The task body |
| Info | The account, run, and branch, then `Waits for reviewer` with the reason a parked task waits for a reviewer with room, then the PR, dependencies, times, priority, and assets |

Thread groups activity by local date.
Entries without web links render Markdown.
Entries with web links keep the original text and make each address an underlined link.
Select **View question** or **View hold** to jump to the related entry when Orc recorded the link.
Expand **Decisions** to jump to an owner or agent decision and see the agent's basis, or `Not recorded`.

Select an answer option to send it, or type an answer and select **Send**.
If the answer command fails, the panel shows the error and keeps what you typed so you can try again.
A run event question has no answer box.
A hold without questions on a task that waits on other tasks has no answer box and reads **Waits on** and their IDs.
Select **Open run** to open the newest of this task's runs that this machine recorded, in Agents.
The list comes from `orc runs --json --local`.
While a task is queued, its queue position replaces that button.

Select a PR link to open it in your browser.
For an open PR, select **Merge** and confirm to run `orc merge <task> --basis captain-word`.

## Read the Resources tab

![Resources tab with example quota windows for two accounts and two machines](images/herdr-resources.png)

Subscriptions shows each account's quota windows.
An account with no window shows the reason it has none in place of its windows, such as [quota-axi](https://github.com/kunchenguid/quota-axi) reading it as `auth_required`.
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
Both refresh every minute, whichever tab is open.
Each table shows when it was read and keeps its last rows during a refresh.
When a refresh fails, the read time ends with `Refresh failed:` and the reason, and the last rows stay.
The tab reads the [overview reports](dash-resources.md#print-the-resources-tab-reports).

![Resources tab with the second machine unreachable](images/herdr-resources-unreachable.png)
