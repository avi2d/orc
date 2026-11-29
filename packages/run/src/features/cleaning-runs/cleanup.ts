import type { Database } from "bun:sqlite"
import { Console, DateTime, Effect, FileSystem, Option, Path, Predicate } from "effect"
import { decidedItems, deleteDecidedItem } from "../../entities/attention/index"
import { backlogRoot, closedTasksForCleanup, notClosedTaskIds, taskOfBranch, taskPr } from "../../entities/backlog/index"
import { readPrState } from "../../entities/events/index"
import { deleteTerminalRuns, historyFailure, listAllRuns, stopStaleRuns, withCleanupHistory } from "../../entities/run-history/index"
import { cleanupCopies, copyKey, removeRunCopy } from "../../entities/task-copy/index"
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

const liveTaskIds = Effect.fnUntraced(function*(root: string) {
  // Send-back moves a task out of closed, so listing closed last can miss it in both places.
  const closed = yield* closedTasksForCleanup(root)
  const openPrs = yield* Effect.forEach(closed.tasks, (task) => {
    const pr = taskPr(task)
    return pr === null
      ? Effect.succeed<ReadonlyArray<string>>([])
      : Effect.map(readPrState(root, task.spec.id, pr), (state) => state === "merged" || state === "closed" ? [] : [task.spec.id])
  })
  const notClosed = yield* notClosedTaskIds(root)
  return new Set([...closed.unsettledIds, ...notClosed, ...openPrs.flat()])
})

const planCleanup = Effect.fnUntraced(function*(home: string, cwd: string, db: Database | null) {
  const path = yield* Path.Path
  const runs = db === null ? [] : yield* listAllRuns(db).pipe(Effect.mapError((error) => historyFailure("read", error)))
  const invalid = runs.find(({ id }) => !safeRunId(id))
  if (invalid !== undefined) return yield* refuse("invalid run ID: " + JSON.stringify(invalid.id))
  const root = backlogRoot(home)
  const backlog = yield* ownedFolder(root)
  const live = backlog ? yield* liveTaskIds(root) : new Set<string>()
  const attention = backlog && (yield* ownedFolder(root + "/attention")) ? yield* decidedItems(root, live) : []
  const forLiveTask = (branch: string): boolean => {
    const task = taskOfBranch(branch)
    return task !== null && live.has(task)
  }
  const protectedPaths = [cwd, ...runs.map(({ project }) => project)].filter((dir) => path.isAbsolute(dir))
  const candidates = runs.filter(({ branch }) => !forLiveTask(branch))
  const copies = yield* cleanupCopies(home, candidates, new Set(protectedPaths))
  const keptCopies = new Set(copies.kept.map(({ project, branch }) => copyKey(project, branch)))
  const removable = candidates.filter(({ project, branch }) => !keptCopies.has(copyKey(project, branch)))
  const removed = new Set(removable.map(({ id }) => id))
  const kept = new Set(runs.flatMap(({ id }) => removed.has(id) ? [] : [id]))
  const folders = yield* runFolders(home, removed, kept, protectedPaths)
  return { runs: removable, attention, folders, copies: copies.removals, keptCopies: copies.kept }
})

const clean = Effect.fnUntraced(function*(home: string, cwd: string, apply: boolean, db: Database | null) {
  const plan = yield* planCleanup(home, cwd, db)
  const stale = plan.runs.flatMap(({ id, status }) => status === "running" ? [id] : [])
  const targets = [
    ...plan.runs.map(({ id, status }) => (status === "running" ? "Stale running run record: " : "Run record: ") + JSON.stringify(id)),
    ...plan.folders.runs.map((dir) => "Run folder: " + JSON.stringify(dir)),
    ...plan.folders.emptyArchives.map((dir) => "Empty archive after removing run folders: " + JSON.stringify(dir)),
    ...plan.attention.map(({ file }) => "Decided Inbox item: " + JSON.stringify(file)),
    ...plan.copies.flatMap(({ project, branch, tip, worktree }) => [
      ...(worktree === null ? [] : ["Worktree: " + JSON.stringify(worktree)]),
      "Local branch: " + JSON.stringify(branch) + " at " + tip + " in " + JSON.stringify(project)
    ])
  ]
  const kept = plan.keptCopies.map(({ dir, reason }) => "Worktree " + JSON.stringify(dir) + " and its run records, because it " + reason)
  if (kept.length > 0) {
    yield* Console.log(["Keeping:", ...kept].join("\n"))
  }
  if (targets.length === 0) {
    yield* Console.log(kept.length === 0 ? "No Orc history or worktrees to clean up." : "Nothing else to clean up.")
    return
  }
  yield* requireIdleQueue()
  yield* Console.log([apply ? "Deleting:" : "Dry run. Would delete:", ...targets].join("\n"))
  if (!apply) {
    yield* Console.log("To delete these items, run orc runs cleanup --apply.")
    return
  }
  const fs = yield* FileSystem.FileSystem
  if (db !== null && stale.length > 0) {
    yield* stopStaleRuns(db, stale, DateTime.formatIso(yield* DateTime.now))
  }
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
  const cleanup = cleanHistory(realHome, realCwd, apply).pipe(
    Effect.catchTag("BacklogError", (error) => Effect.fail(refuse(error.detail)))
  )
  if (!apply) return yield* cleanup
  const locked = yield* withRunActivity(realHome, "exclusive", cleanup)
  if (Option.isNone(locked)) {
    return yield* refuse("a run, queue submission, or another cleanup is active in this Orc home")
  }
})
