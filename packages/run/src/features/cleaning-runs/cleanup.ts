import type { Database } from "bun:sqlite"
import { Console, Effect, FileSystem, Option, Path, Predicate } from "effect"
import { decidedItems, deleteDecidedItem } from "../../entities/attention/index"
import { backlogRoot } from "../../entities/backlog/index"
import { deleteTerminalRuns, historyFailure, listAllRuns, withCleanupHistory } from "../../entities/run-history/index"
import { cleanupCopies, removeRunCopy } from "../../entities/task-copy/index"
import { OrcRunError, withRunActivity } from "../../shared/lib/index"
import { decodeJson, orcGroup, pueue, PueueState } from "../../shared/process/index"
import { fileInfo, ownedFolder, removeEmptyArchive, runFolders, safeRunId } from "./run-folders"

const refuse = (detail: string) => new OrcRunError({ message: "orc runs cleanup: " + detail })

const requireIdleQueue = Effect.fnUntraced(function*() {
  const state = yield* pueue(["status", "--json"]).pipe(
    Effect.flatMap((text) => decodeJson(text, PueueState, "pueue status --json")),
    Effect.mapError(() => refuse("cannot verify that pueue is idle; check pueue status and try again"))
  )
  const active = Object.values(state.tasks).find((task) => task.group === orcGroup && !Predicate.hasProperty(task.status, "Done"))
  if (active !== undefined) {
    return yield* refuse("pueue task " + active.id + " in the orc group is not done; wait for it before cleaning up")
  }
})

const planCleanup = Effect.fnUntraced(function*(home: string, cwd: string, db: Database | null) {
  const runs = db === null ? [] : yield* listAllRuns(db).pipe(Effect.mapError((error) => historyFailure("read", error)))
  const running = runs.find(({ status }) => status === "running")
  if (running !== undefined) return yield* refuse("run " + running.id + " is still running")
  const invalid = runs.find(({ id }) => !safeRunId(id))
  if (invalid !== undefined) return yield* refuse("invalid run ID: " + JSON.stringify(invalid.id))
  const root = backlogRoot(home)
  const attention = (yield* ownedFolder(root)) && (yield* ownedFolder(root + "/attention")) ? yield* decidedItems(root) : []
  const folders = yield* runFolders(home, runs, cwd)
  const copies = yield* cleanupCopies(home, cwd, runs)
  return { runs, attention, folders, copies }
})

const clean = Effect.fnUntraced(function*(home: string, cwd: string, apply: boolean, db: Database | null) {
  const plan = yield* planCleanup(home, cwd, db)
  const targets = [
    ...plan.runs.map(({ id }) => "Run record: " + JSON.stringify(id)),
    ...plan.folders.runs.map((dir) => "Run folder: " + JSON.stringify(dir)),
    ...plan.folders.emptyArchives.map((dir) => "Empty archive after removing run folders: " + JSON.stringify(dir)),
    ...plan.attention.map(({ file }) => "Decided Inbox item: " + JSON.stringify(file)),
    ...plan.copies.flatMap(({ project, branch, tip, worktree }) => [
      ...(worktree === null ? [] : ["Worktree: " + JSON.stringify(worktree)]),
      "Local branch: " + JSON.stringify(branch) + " at " + tip + " in " + JSON.stringify(project)
    ])
  ]
  if (targets.length === 0) {
    yield* Console.log("No Orc history or worktrees to clean up.")
    return
  }
  yield* requireIdleQueue()
  yield* Console.log([apply ? "Deleting:" : "Dry run. Would delete:", ...targets].join("\n"))
  if (!apply) {
    yield* Console.log("To delete these items, run orc runs cleanup --apply.")
    return
  }
  const fs = yield* FileSystem.FileSystem
  yield* Effect.forEach(plan.copies, removeRunCopy, { discard: true })
  yield* Effect.forEach(plan.attention, (item) => deleteDecidedItem(backlogRoot(home), item), { discard: true })
  yield* Effect.forEach(plan.folders.runs, (dir) => fs.remove(dir, { recursive: true }), { discard: true })
  yield* Effect.forEach(plan.folders.emptyArchives, removeEmptyArchive, { discard: true })
  if (db !== null) {
    yield* deleteTerminalRuns(db, plan.runs.map(({ id }) => id))
  }
  yield* Console.log("Cleanup complete.")
})

const cleanHistory = Effect.fnUntraced(function*(home: string, cwd: string, apply: boolean) {
  const path = yield* Path.Path
  const file = path.join(home, "orc.sqlite")
  const info = yield* fileInfo(file)
  if (info !== null && info.type !== "File") {
    return yield* refuse("expected a database file, not a link or directory, at " + file)
  }
  const use = (db: Database | null) => clean(home, cwd, apply, db)
  return yield* info === null ? use(null) : withCleanupHistory(file, apply, use)
})

export const cleanupRuns = Effect.fnUntraced(function*(home: string, cwd: string, apply: boolean) {
  const fs = yield* FileSystem.FileSystem
  if (!(yield* ownedFolder(home))) {
    yield* Console.log("No Orc history or worktrees to clean up.")
    return
  }
  const realHome = yield* fs.realPath(home)
  const realCwd = yield* fs.realPath(cwd)
  const cleanup = cleanHistory(realHome, realCwd, apply)
  if (!apply) return yield* cleanup
  const locked = yield* withRunActivity(realHome, "exclusive", cleanup)
  if (Option.isNone(locked)) {
    return yield* refuse("a run, queue submission, or another cleanup is active in this Orc home")
  }
})
