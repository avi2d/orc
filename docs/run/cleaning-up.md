---
kind: how-to
---
# Cleaning up

`orc runs cleanup` lists what Orc would delete from the current `ORC_HOME` on this host.
`orc runs cleanup --apply` lists and deletes those items.

## Clean up this host

To clean up the Orc history and worktrees on this host:

1. Pause dispatch and let local runs finish.
1. Run `orc runs cleanup` and read the list it prints.
1. Keep any logs, reports, or commits you need from that list.
   A local branch can hold commits that are not on a remote.
1. Run `orc runs cleanup --apply`.

If deletion fails partway through, the earlier deletions are not undone.
Run `orc runs cleanup` again to see what remains.

## What cleanup deletes

Cleanup deletes finished run rows and their steps, evidence, signals, and scores.
It deletes each of those runs' folders and the run folders with Orc IDs in `archive/runs-YYYYMMDD`.
It deletes a dated archive directory if nothing else remains in it.
It deletes closed and withdrawn Inbox items.

The preview and `--apply` hold the Orc home, so no run is active while they read the run rows.
The preview lists a row that still reads `running` as a stale running run record.
`--apply` marks that row `stopped` and deletes it.

Orc removes a worktree only when [Git](https://git-scm.com) lists it at Orc's copy path for the run's recorded `orc/` branch.
A run recorded without a worktree gets the same check at that path.
Orc deletes that local branch too, even if the worktree is already gone.
A worktree that holds only ignored files, such as build output, is removed with them.

## What cleanup keeps

Cleanup keeps everything that belongs to a task in `backlog/new` or `backlog/taken`.
It does the same for a task in `backlog/closed` whose pull request Orc has not recorded as merged or closed.
That covers the task's decided Inbox items, its run rows, its run folders and sessions, its worktree and its local branch.
So a held PR stays held, and a parked or sent-back run can still resume.

Cleanup keeps a worktree, its local branch, and the run rows and folders of its branch when the worktree has uncommitted changes or untracked files.
It does the same when Git has locked the worktree, when the worktree is on another branch, or when it is a base checkout or the working directory.
The preview and `--apply` list each kept worktree under `Keeping:` with the reason, and clean up the rest.

Cleanup keeps open Inbox items, the backlog and its task ID reservations.
It leaves base checkouts, other tools' worktrees, remote refs, and pull requests alone.

## When cleanup refuses

If [pueue](https://github.com/Nukesor/pueue) cannot confirm that all jobs in the shared `orc` group are done, Orc refuses cleanup.
Orc reads the job daemon's records but never deletes them.
The preview and `--apply` also refuse while a run, a queue submission, or another cleanup is active in the Orc home.
