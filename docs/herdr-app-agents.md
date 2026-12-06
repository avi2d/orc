---
kind: how-to
---
# Follow runs and chat in the Herdr App

Select **Agents** in the [Herdr App](https://herdr.dev) to follow a run.
Select **Chat** to talk to Orc.

## Follow a run in the Agents tab

### Read the run list

The list shows runs and queued tasks under five headers: **Awaiting you**, **Running**, **Queued**, **Failed** and **Done**.
Events appear in Inbox and in the task's Thread, not as rows in Agents.
If a run stopped while waiting for reviewer quota, its task does not appear a second time under **Queued**.
Each header shows its count after its name.
Select a header to fold or unfold its rows.
Each row shows a status dot, the agent's logo, the task ID with the first words of its title, and a time.
The model and effort sit before the time, such as `opus-5-5 h`.
On an **Awaiting you** row, what the task waits on replaces the model, such as `PR #48`, `question` or `2 items`.
The time is how long a question has waited on you, how long a running run has run, or how long a finished run took.
A hold you set without a question parks its task under **Queued**.
A hold question or an overdue hold still puts it under **Awaiting you**.
A queued task whose hold waits on other tasks reads **Waits on** and their IDs.
Those tasks are its open children and dependencies, its children done as ship tasks whose PR is not merged, the same kind of dependency when the held task is a ship task, and a dependency the backlog does not hold.
A merged PR shows its run as Done.
A closed PR shows its run as Failed.

### Find a run

Type in **Find a run** to show only the runs whose task ID or title holds those words.
The **Project** select shows runs for configured projects by default.
Choose **All runs** in it to include runs from other projects.
Opening a run of another project from the Inbox switches the **Project** select to **All runs**.
The **Project** select shows its current choice, and its open list shows a count for every choice.
Select « to collapse the list and » to open it.

### When the list cannot be reread

The list rereads the runs while you watch.
If a reread fails, a card above the list says why and when the list below was read.
Select **Retry** on it to read the runs again.
A Thread that cannot be read shows the same kind of card with **Retry**.

![Agents tab with a card that could not reread the runs above the list, and a card that could not read the selected run's thread](images/herdr-agents-reread-failed.png)

### Open a run

Select a run to open it on the right.
Its header shows the task's title and a status dot with what the run waits on or why it stopped.
It also shows the project, route and run ID.
A ship run has **Thread**, **Agent**, and **Review** tabs.
A scout or task run has **Report** instead of **Review**.
**Report** shows the run's Markdown report when one has been saved.

A run with an open question opens on **Thread**.
A ship run with a recorded review or an open PR to act on opens on **Review**.
A finished scout or task opens on **Report**.
Other runs open on the latest step, or the failed step if the run failed.

In **Agent**, select a step such as **Checks 1** or **Fix 1** to open it.
[Pi](https://pi.dev) steps show a card for each reply.
If a Pi step has no replies yet, it shows its log when it keeps one.
Checks steps show one row per check, as [Read a Checks step](herdr-app.md#read-a-checks-step) describes.
Without a log or Pi replies, the step shows its recorded status.
A passed **PR** step shows the pull request link.

### Follow a review

While the run is active, **Review** shows its checks, review rounds, fixes, and pull request step in the order they ran.
Each step shows its status and recorded time, and each model appears with its icon.
Only the active step spins.
After the run ends, **Review** puts owner decisions first, then findings still open.
**Not reported after a fix** lists findings sent to the fixer that a later review did not report again.
The list does not prove the fixes worked.
Select **Finding details** to read the rest of a finding, or **Open review turns** to open the step history and read a round's Pi turns.

### Answer a run's question

The **Thread** tab shows the task's thread, then the open question of the run.
A message draws its Markdown as text: bold, lists, tables, quotes, and code blocks with a copy button.
A web link opens in your browser, and a link to a file shows its label as code.
Each option shows its outcome and its number, and the recommended option says **Recommended**.

![Agents tab on the Thread of a run whose worker asks a question, with two options and an answer box](images/herdr-agents-thread.png)

1. Select an option, or type its number into the empty answer box.
   Its text fills the box, and the option is marked.
1. Change the words if you need to, or type your own answer.
1. Press Enter or select **Send**.

When a run waits for an answer, **Open in Thread** takes you to the question.

### Approve a run's PR

In the Agents tab, select **Review**, then **Approve and merge** at the end of the summary.
If an owner decision shows **Open Approve**, select it to go to the controls without answering the question or merging the PR.
If the PR is listed without a local run, use its **Approve** tab instead.
On the Inbox page, select **merge** on the PR's **Awaiting you** card and confirm the dialog.
Select **hold** on that Inbox card to leave the PR open and clear the request.
Select the pull request link to open it in your browser.
To send the task back instead, write what to change in the box under **What to change before this PR merges** and select **Send back**.

Confirm the dialog to squash the PR into its base branch.

### Watch a merge

While it runs, the task's row sits under **Running**, reads **Merging** where the model sits, and shows no time.
The button names the stage Orc records in the task file.
The App runs one merge at a time.
While another PR merges, the button is disabled with the reason beneath it, and a confirmation made before that merge started shows a warning and runs nothing.
When the merge ends, the row reads Done without waiting for the next reread.
When the PR is behind main, the button reads **Updating from main** and then **Checks running**.
If the command fails, the error appears under the button.
If the update conflicts, **Merge conflict with main** appears there instead of the error.
If a check is red, **Check failed** and the name of the check appear there instead.
When the merge sends the task back, its card reads **Sent back** with the PR and stage, such as **Sent back PR #48: Merge conflict**.
When you send the task back yourself, Orc drops the recorded stage and the card reads **Sent back** with the PR alone.
When the beat retries a run that finished with a PR but whose task then failed, that run's card reads **Retried** with the PR, such as **Retried PR #48**.

### Read a run's changes

The Changes column groups changed files by folder and shows each file's added and deleted lines.
A chain of folders with no other entries appears on one row.
Select a file to read its diff below the tree.
The diff compares the branch with the commit where it left `origin/HEAD`.
The column is absent when no files changed or the worktree is unavailable.

## Chat with orc

Select **Chat**, the first tab, to open the chat in the page.
Select the **Raw** terminal to type to `orc chat`.
In **Raw**, Escape interrupts Pi.
Switching to another tab keeps the chat running.

Turns is read only and shows each model reply, its tokens, and its tool calls.
A reply and the model's thinking draw their Markdown the same way as a Thread message.
Select Thinking for the model's thinking, or select a finished tool call for its output.

### When the chat stops and resumes

Quitting the App stops the chat and Pi but keeps the session file in `~/.orc/chat/`.
Deleting the session file also stops the chat.
If the chat stops, select **Resume chat** to start it again.
The chat uses the newest session file in `~/.orc/chat/` and starts a new one only if the folder has none.
