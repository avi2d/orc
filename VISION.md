# Vision

One chat runs every agent task across every machine and reports back what each one did.
It serves an owner who directs fleets of AI workers from one place instead of tending each machine.
It owns the loop from backlog to dashboard: a task waits, a machine with room runs it, the owner watches it land.

## Prove it runs

- A change lands with the run that exercises it, never the build that compiles it, and the proof costs a run every time.

## One name for one thing

- Panels, chat output and docs call the same thing by the same name, and a rename reaches every surface in the same change.

## Keep Orc independent of its interfaces

- Keep task, run, and decision data separate from how an interface displays them.
- Share fixture states across interfaces so a new interface can use the same cases without taking on another interface's layout.

## The owner decides

- Orc pushes the task branch, opens the proposal and records the refusal.
- The owner merges, except on a project with yolo true, where the beat merges a closed done task's PR once every check is green.
- A release, a deletion, a workflow file change or a secret change still waits for the owner's merge word, even on a yolo project.
- Only the owner pushes to main or deletes.

## Small units that each end in a check

- Work ships as one edit with its check, never a sweep verified once at the end, and the sequencing costs patience on large efforts.

## Scope

- Orc owns its review and delivery, and agent runtimes belong to Pi and the model providers, which orc schedules without rebuilding them.
- Machine setup belongs to the shell and the OS, and orc only asks a machine with room to take the next task.

A change aligns when it shortens the path from saying what needs doing to seeing it done.
A change should be resisted when it adds a surface the loop from backlog to dashboard does not need.
