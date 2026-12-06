import { Data, Duration, Effect, FileSystem } from "effect"
import { parseTaskFile, type TaskFileError, type TaskRecord } from "./task-record"
import { BacklogError, backlogPaths, grabbedTaskId, heldTaskId, readIfPresent, readNames } from "./backlog-write"

export class GrabHeld extends Data.TaggedError("GrabHeld") {}

const movedWhileRead = (id: string): BacklogError => new BacklogError({ detail: id + " moved while orc read it, so run the command again" })

export const closedAtOf = (record: TaskRecord): string | null => record.state.kind === "closed" ? record.state.closedAt : null

const listedInClosed = (names: ReadonlyArray<string>, id: string): boolean =>
  names.some((name) => name === id + ".md" || grabbedTaskId(name) === id)

// A grab's file name is not the task's, so its text is parsed as the task file it stands for.
// A retired grab holds the record from before the close, so only a live grab tells the close.
const presentClose = (root: string, id: string): Effect.Effect<string | null, BacklogError | TaskFileError | GrabHeld, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const paths = backlogPaths(root)
    const file = paths.taskFile("closed", id)
    const names = yield* readNames(paths.folder("closed"))
    const held = names.filter((name) => heldTaskId(name) === id).map((name) => paths.folder("closed") + "/" + name)
    for (const source of [file, ...held]) {
      const text = yield* readIfPresent(source)
      if (text !== null) {
        return closedAtOf(yield* parseTaskFile(file, "closed", text))
      }
    }
    if (listedInClosed(names, id)) {
      return yield* new GrabHeld()
    }
    return null
  })

const maxWaits = 30

export const untilFree = <A>(
  id: string,
  effect: Effect.Effect<A, BacklogError | TaskFileError | GrabHeld, FileSystem.FileSystem>
): Effect.Effect<A, BacklogError | TaskFileError, FileSystem.FileSystem> => {
  const wait = (waits: number): Effect.Effect<A, BacklogError | TaskFileError, FileSystem.FileSystem> =>
    effect.pipe(Effect.catchTag("GrabHeld", () => waits >= maxWaits
      ? Effect.fail(movedWhileRead(id))
      : Effect.sleep(Duration.millis(Math.min(10 * 2 ** waits, 1000))).pipe(Effect.andThen(wait(waits + 1)))))
  return wait(0)
}

// A send-back can move the record out and a later close can bring it back, so a write binds to the close present when it was asked for.
export const requestedClose = (root: string, id: string): Effect.Effect<string, BacklogError | TaskFileError, FileSystem.FileSystem> =>
  untilFree(id, presentClose(root, id)).pipe(
    Effect.flatMap((closedAt) => closedAt === null ? Effect.fail(movedWhileRead(id)) : Effect.succeed(closedAt))
  )

// Recovery here could link a dead writer's old grab back while a live writer holds the newer record, so a missed grab only waits.
export const missedGrab = (
  root: string,
  folder: "new" | "taken" | "closed",
  id: string
): Effect.Effect<never, BacklogError | GrabHeld, FileSystem.FileSystem> =>
  folder !== "closed" ? Effect.fail(movedWhileRead(id)) : Effect.gen(function*() {
    if (!listedInClosed(yield* readNames(backlogPaths(root).folder("closed")), id)) {
      return yield* movedWhileRead(id)
    }
    return yield* new GrabHeld()
  })

export const closedAgain = (id: string): BacklogError =>
  new BacklogError({ detail: id + " was closed again while orc waited for it, so orc left the new close unchanged" })
