import { Data, Effect, FileSystem } from "effect"
import { parseTaskFile, type TaskFileError, type TaskRecord } from "./task-record"
import { BacklogError, backlogPaths, grabbedTaskId, readIfPresent, readNames, recoverGrabs } from "./backlog-write"

export class GrabHeld extends Data.TaggedError("GrabHeld")<{ readonly closedAt: string | null }> {}

const movedWhileRead = (id: string): BacklogError => new BacklogError({ detail: id + " moved while orc read it, so run the command again" })

export const closedAtOf = (record: TaskRecord): string | null => record.state.kind === "closed" ? record.state.closedAt : null

const seenClose = (root: string, id: string, names: ReadonlyArray<string>): Effect.Effect<string | null, BacklogError | TaskFileError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const paths = backlogPaths(root)
    const grabs = names.filter((name) => grabbedTaskId(name) === id).map((name) => paths.folder("closed") + "/" + name)
    for (const file of [paths.taskFile("closed", id), ...grabs]) {
      const text = yield* readIfPresent(file)
      const closedAt = text === null ? null : closedAtOf(yield* parseTaskFile(file, "closed", text))
      if (closedAt !== null) {
        return closedAt
      }
    }
    return null
  })

// The merge stage, posted_at and CI reruns all rewrite one closed record, so a writer that finds it grabbed waits rather than drop its change.
// The holder may release between the failed rename and the listing, so the task file counts as held as well as a grab.
export const missedGrab = (
  root: string,
  folder: "new" | "taken" | "closed",
  id: string,
  bound: string | null
): Effect.Effect<never, BacklogError | TaskFileError | GrabHeld, FileSystem.FileSystem> =>
  folder !== "closed" ? Effect.fail(movedWhileRead(id)) : Effect.gen(function*() {
    yield* recoverGrabs(root)
    const names = yield* readNames(backlogPaths(root).folder("closed"))
    if (!names.some((name) => name === id + ".md" || grabbedTaskId(name) === id)) {
      return yield* movedWhileRead(id)
    }
    return yield* new GrabHeld({ closedAt: bound ?? (yield* seenClose(root, id, names)) })
  })

// A send-back can move the record out and a later close can bring it back, so a waiting writer changes only the close it first saw.
export const closedAgain = (id: string): BacklogError =>
  new BacklogError({ detail: id + " was closed again while orc waited for it, so orc left the new close unchanged" })
