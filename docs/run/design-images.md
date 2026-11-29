---
kind: reference
---
# Images for design work

A worker that loads the `generate-assets` skill can make raster images as part of a [ship task](task-kinds.md).

## Dispatch and setup

The `design` category in [dispatch rules](dispatch-rules.md) can select a worker model for a task that asks for images.
The category does not change the task kind, and Orc does not start a second worker for images.
The task's [Pi](https://pi.dev) session must be able to load `generate-assets`.
The skill describes its own dependencies and how it reads the image allowance.
The bundled implementer prompt restricts writes to the repository.
A skill setup that needs to write outside the repository requires a [custom implementer prompt](running-a-task.md#model-and-worktree-details).

## Low or unreadable allowance

The skill checks the remaining [Codex](https://github.com/openai/codex) weekly allowance before generating an image.
If it reads less than 20 percent remaining, the worker stops and reports the number.
If it cannot get a reading, the worker stops and asks how to proceed.
In both cases, the bundled implementer prompt tells the worker to call `orc_ask` with `blocks` set to true and wait for the answer.

If you answer before the wait ends, the worker receives your answer in the same run.
If the wait ends without an answer, the beat parks a ship task on its branch.
The parked question keeps its options and recommendation in `orc backlog --json`.
After you answer the parked question, the beat can resume the run.
A scout or task run has no branch to park on and ends failed if the question goes unanswered.

## Related topics

- [Dispatch rules](dispatch-rules.md)
- [Task kinds](task-kinds.md)
- [Ask with blocking](parked-runs.md#ask-with-blocking)
