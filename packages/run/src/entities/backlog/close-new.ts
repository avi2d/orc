import { Effect, FileSystem } from "effect"
import { parseTaskFile, type TaskFileError, type TaskRecord } from "./task-record"
import { renderTaskFile } from "./task-record-render"
import { BacklogError, newGrab } from "./backlog-write"

export const closeNewTask = (
  root: string,
  id: string,
  closeWith: (fresh: TaskRecord) => TaskRecord | string
): Effect.Effect<TaskRecord, BacklogError | TaskFileError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const { file, putBack, read, publishTo } = yield* newGrab(root, id)
    const settle = Effect.gen(function*() {
      const closed = closeWith(yield* parseTaskFile(file, "new", yield* read))
      if (typeof closed === "string") {
        return yield* new BacklogError({ detail: closed })
      }
      return closed
    })
    const closed = yield* settle.pipe(Effect.catch((error) => putBack.pipe(Effect.andThen(Effect.fail(error)))))
    if (!(yield* publishTo("closed", renderTaskFile(closed)))) {
      return yield* new BacklogError({ detail: id + " was closed by another command" })
    }
    return closed
  }).pipe(Effect.uninterruptible)
