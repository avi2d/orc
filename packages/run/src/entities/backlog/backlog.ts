import { Array as Arr, Effect, Exit, FileSystem } from "effect"
import { TaskId, taskIdPattern } from "../../shared/lib/index"
import { fullPrUrl } from "./task-record-text"
import { type CiRerun, type Claim, type Parked, type Started, parseTaskFile, type TaskFileError, type TaskFolder, taskFolders, type TaskRecord, type TaskSpec } from "./task-record"
import { answerWait, type DeciderOwns } from "./task-wait"
import { renderTaskFile } from "./task-record-render"
import { BacklogError, backlogPaths, dispatchGrabId, grabbedTaskId, grabDispatch, grabIn, leaveDispatchForRecovery, platformFailure, publishOnce, readIfPresent, readNames, recoverGrabs, removeGrab, scratchName, takenGrab, takeFile, writeAtomic } from "./backlog-write"

export { BacklogError, readNames } from "./backlog-write"
export { TaskId }
const taskFilePattern = /^[A-Za-z0-9][A-Za-z0-9._-]*-\d+\.md$/

const splitId = (id: string): { readonly project: string; readonly number: number } | null => {
  const split = taskIdPattern.exec(id)
  return split === null ? null : { project: split[1], number: Number(split[2]) }
}

export const isTaskId = (id: string): boolean => taskIdPattern.test(id)

export const ensureBacklog = (root: string): Effect.Effect<void, BacklogError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const paths = backlogPaths(root)
    for (const folder of [paths.ids, paths.logs, ...taskFolders.map(paths.folder)]) {
      yield* fs.makeDirectory(folder, { recursive: true }).pipe(Effect.mapError(platformFailure("make " + folder)))
    }
  })

const byCreated = (left: TaskRecord, right: TaskRecord): number =>
  left.spec.created.localeCompare(right.spec.created) || left.spec.id.localeCompare(right.spec.id, "en", { numeric: true })

const listedTaskId = (name: string): string | null =>
  taskFilePattern.test(name) ? name.slice(0, -".md".length) : grabbedTaskId(name)

const isRegularTaskFile = Effect.fnUntraced(function*(file: string) {
  const fs = yield* FileSystem.FileSystem
  return yield* fs.stat(file).pipe(
    Effect.map((info) => info.type === "File"),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(false)),
    Effect.mapError(platformFailure("read " + file))
  )
})

const readNamedTask = (file: string, folder: TaskFolder) =>
  readIfPresent(file).pipe(Effect.flatMap((text) => text === null ? Effect.succeed(null) : parseTaskFile(file, folder, text)))

// A beat may move a listed file to the next folder before it is read, so a vanished file is skipped rather than failed.
const readFolder = (
  root: string,
  folder: TaskFolder,
  named?: string
): Effect.Effect<ReadonlyArray<TaskRecord>, BacklogError | TaskFileError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const path = backlogPaths(root).folder(folder)
    const names = named === undefined || folder === "taken" ? yield* readNames(path) : [named]
    const reserving = folder === "taken" ? new Set(names.map(dispatchGrabId)) : null
    const records = yield* Effect.forEach((named === undefined ? names : [named]).filter((name) => taskFilePattern.test(name)),
      (name) => readNamedTask(path + "/" + name, folder).pipe(Effect.map((record): TaskRecord | null =>
        record?.state.kind === "started" && reserving?.has(record.spec.id) === true
          ? { ...record, state: { kind: "taken", claim: record.state.claim } }
          : record
      )), { concurrency: 8 })
    return records.filter((record) => record !== null)
  })

// A close links the closed copy before it removes the taken one, so for a moment both are listed and the closed copy wins.
const readTasks = (
  root: string,
  named?: string
): Effect.Effect<ReadonlyArray<TaskRecord>, BacklogError | TaskFileError, FileSystem.FileSystem> =>
  recoverGrabs(root).pipe(
    Effect.andThen(Effect.forEach(taskFolders, (folder) => readFolder(root, folder, named))),
    Effect.map((folders) => {
      const all = folders.flat()
      const closed = new Set(all.filter((record) => record.state.kind === "closed").map((record) => record.spec.id))
      return all.filter((record) => record.state.kind === "closed" || !closed.has(record.spec.id)).sort(byCreated)
    })
  )

const listedTaskIds = (names: ReadonlyArray<string>): ReadonlySet<string> =>
  new Set(names.map(listedTaskId).filter((id) => id !== null))

const readTakenHandoff = Effect.fnUntraced(function*(file: string, folder: string, id: string, listed: ReadonlyArray<string>) {
  let grabs = listed
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let grabbed: string | null = null
    for (const name of grabs) {
      grabbed = yield* readIfPresent(folder + "/" + name)
      if (grabbed !== null) break
    }
    const current = (yield* readIfPresent(file)) ?? grabbed
    if (current !== null) return current

    const relisted = (yield* readNames(folder)).filter((name) => grabbedTaskId(name) === id)
    if (relisted.every((name) => grabs.includes(name))) return yield* readIfPresent(file)
    grabs = relisted
  }
  return yield* new BacklogError({ detail: "cannot read the active claim for " + id + " while its file keeps moving" })
})

export const readActiveTasks = (root: string) => {
  const decoded = new Map<string, { readonly text: string; readonly record: TaskRecord }>()
  return Effect.gen(function*() {
    const paths = backlogPaths(root)
    const folder = paths.folder("taken")
    const ids = [...listedTaskIds(yield* readNames(folder))].filter(isTaskId)
    const taken = yield* Effect.forEach(ids, (id) => {
      const file = paths.taskFile("taken", id)
      return readIfPresent(file).pipe(Effect.map((text) => ({ id, file, text })))
    }, { concurrency: 8 })
    const grabs = taken.some(({ text }) => text === null)
      ? Map.groupBy(yield* readNames(folder), grabbedTaskId)
      : null
    const records = yield* Effect.forEach(taken, ({ id, file, text }) => Effect.gen(function*() {
      const current = text ?? (yield* readTakenHandoff(file, folder, id, grabs?.get(id) ?? []))
      if (current === null) return null
      for (const destination of ["new", "closed"] as const) {
        if (yield* isRegularTaskFile(paths.taskFile(destination, id))) return null
      }
      const cached = decoded.get(file)
      if (cached?.text === current) return cached.record
      const record = yield* parseTaskFile(file, "taken", current)
      decoded.set(file, { text: current, record })
      return record
    }), { concurrency: 8 })
    return records.filter((task) => task !== null)
  })
}

export const listTasks = (root: string): ReturnType<typeof readTasks> => readTasks(root)

const notClosedFolders = ["new", "taken"] as const satisfies ReadonlyArray<TaskFolder>

export const notClosedTaskIds = (root: string): Effect.Effect<ReadonlySet<string>, BacklogError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const paths = backlogPaths(root)
    const names = yield* Effect.forEach(notClosedFolders, (folder) => readNames(paths.folder(folder)))
    return listedTaskIds(names.flat())
  })

export const closedTasksForCleanup = Effect.fnUntraced(function*(root: string) {
  const folder = backlogPaths(root).folder("closed")
  const names = yield* readNames(folder)
  const unsettledIds = names.flatMap((name) => {
    const id = grabbedTaskId(name)
    return id === null ? [] : [id]
  })
  const tasks: Array<TaskRecord> = []
  for (const name of names.filter((entry) => taskFilePattern.test(entry))) {
    const task = yield* readNamedTask(folder + "/" + name, "closed").pipe(
      Effect.catchTag("TaskFileError", (error) => Effect.fail(new BacklogError({ detail: "cannot read " + error.file + ": " + error.detail })))
    )
    if (task === null) unsettledIds.push(name.slice(0, -".md".length))
    else tasks.push(task)
  }
  return { tasks, unsettledIds }
})

// An old task-<n> id names no project, so its task file says which project it counts for.
const reserveId = (root: string, project: string): Effect.Effect<string, BacklogError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const paths = backlogPaths(root)
    const tasks = yield* listTasks(root).pipe(
      Effect.catchTag("TaskFileError", (error) => Effect.fail(new BacklogError({ detail: "cannot read " + error.file + ": " + error.detail })))
    )
    const own = [
      ...(yield* readNames(paths.ids)).map(splitId).filter((split) => split?.project === project),
      ...tasks.filter((task) => task.spec.project === project).map((task) => splitId(task.spec.id))
    ]
    let next = Math.max(0, ...own.map((split) => split?.number ?? 0)) + 1
    for (;;) {
      const id = project + "-" + next
      const reserved = yield* fs.writeFileString(paths.ids + "/" + id, "", { flag: "wx" }).pipe(
        Effect.as(true),
        Effect.catchReason("PlatformError", "AlreadyExists", () => Effect.succeed(false)),
        Effect.mapError(platformFailure("reserve " + id))
      )
      if (reserved) {
        return id
      }
      next += 1
    }
  })

export const addTask = (
  root: string,
  spec: Omit<TaskSpec, "id">
): Effect.Effect<TaskRecord, BacklogError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    yield* ensureBacklog(root)
    const id = yield* reserveId(root, spec.project)
    const record: TaskRecord = { spec: { ...spec, id }, hold: null, parked: null, state: { kind: "new" } }
    if (!(yield* publishOnce(backlogPaths(root).folder("new"), id + ".md", renderTaskFile(record)))) {
      return yield* new BacklogError({ detail: "the reserved id " + id + " already names a task" })
    }
    return record
  })

// rename(2) moves the one file in new/ at most once, so of two beats racing for a task exactly one gets true.
export const claimTask = (root: string, id: string): Effect.Effect<boolean, BacklogError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const paths = backlogPaths(root)
    return yield* fs.rename(paths.taskFile("new", id), paths.taskFile("taken", id)).pipe(
      Effect.as(true),
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(false)),
      Effect.mapError(platformFailure("take " + id))
    )
  })

interface Reservation {
  readonly stageStart: (started: Started) => Effect.Effect<boolean, BacklogError, FileSystem.FileSystem>
  readonly commit: Effect.Effect<boolean, BacklogError, FileSystem.FileSystem>
  readonly release: Effect.Effect<void, BacklogError, FileSystem.FileSystem>
}

type Claimed =
  | {
    readonly kind: "claimed"
    readonly record: TaskRecord
    readonly reserve: (claim: Claim) => Effect.Effect<Reservation, BacklogError, FileSystem.FileSystem>
  }
  | { readonly kind: "lost" }
  | { readonly kind: "held"; readonly reason: string }

// A hold can land after the beat lists the task, so dispatch reads the file again under the grab.
export const claimUnheld = (root: string, id: string, deciderOwns: DeciderOwns): Effect.Effect<Claimed, BacklogError | TaskFileError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const grab = yield* grabDispatch(root, id)
    if (grab === null) return { kind: "lost" } satisfies Claimed
    const { fs, paths, file, grabbed, putBack, read } = grab
    const { record, original } = yield* Effect.gen(function*() {
      const original = yield* read
      const record = yield* parseTaskFile(file, "new", original)
      return { record, original }
    }).pipe(Effect.onExit((exit) => Exit.isFailure(exit) ? putBack : Effect.void))
    const reason = answerWait(record, deciderOwns)
    if (reason !== null) {
      yield* putBack
      return { kind: "held", reason } satisfies Claimed
    }

    const folder = paths.folder("taken")
    const canonical = paths.taskFile("taken", id)
    const writeGrab = (text: string) => writeAtomic(scratchName(folder, id), grabbed, text)
    const putOriginalBack = writeGrab(original).pipe(Effect.andThen(putBack))
    const takeCanonical = takeFile(fs, canonical, grabbed, id)
    const release = takeCanonical.pipe(Effect.flatMap((owned) =>
      owned ? putOriginalBack : leaveDispatchForRecovery(fs, paths, grabbed, id)
    ))
    return {
      kind: "claimed",
      record,
      reserve: (claim) => Effect.gen(function*() {
        const text = renderTaskFile({ ...record, state: { kind: "taken", claim } })
        yield* writeGrab(text)
        if (!(yield* publishOnce(folder, id + ".md", text))) {
          return yield* new BacklogError({ detail: id + " already has a claim" })
        }
        return {
          stageStart: (started) => takeCanonical.pipe(Effect.flatMap((owned) =>
            owned ? writeTaken(root, { ...record, state: { kind: "started", claim, started } }).pipe(Effect.as(true)) : Effect.succeed(false)
          )),
          commit: readIfPresent(canonical).pipe(Effect.flatMap((text) =>
            text === null ? Effect.succeed(false) : removeGrab(fs, grabbed).pipe(Effect.as(true))
          )),
          release
        } satisfies Reservation
      }).pipe(Effect.onExit((exit) => Exit.isFailure(exit) ? putOriginalBack : Effect.void))
    } satisfies Claimed
  })

export const writeTaken = (root: string, record: TaskRecord): Effect.Effect<void, BacklogError, FileSystem.FileSystem> => {
  const paths = backlogPaths(root)
  const id = record.spec.id
  return writeAtomic(scratchName(paths.folder("taken"), id), paths.taskFile("taken", id), renderTaskFile(record))
}

export const publishClosed = (root: string, record: TaskRecord): Effect.Effect<boolean, BacklogError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const paths = backlogPaths(root)
    if (!(yield* publishOnce(paths.folder("closed"), record.spec.id + ".md", renderTaskFile(record)))) {
      return false
    }
    const taken = paths.taskFile("taken", record.spec.id)
    yield* fs.remove(taken).pipe(
      Effect.catchReason("PlatformError", "NotFound", () => Effect.void),
      Effect.mapError(platformFailure("remove " + taken))
    )
    return true
  })

export const answeredOnly = (parked: Parked | null): Parked | null => {
  const answered = parked?.questions.filter((question) => question.answer !== null) ?? []
  return parked !== null && Arr.isReadonlyArrayNonEmpty(answered) ? { ...parked, questions: answered } : null
}

const missedClose = (
  root: string,
  id: string
): Effect.Effect<never, BacklogError | TaskFileError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const paths = backlogPaths(root)
    yield* recoverGrabs(root)
    const takenNames = yield* fs.readDirectory(paths.folder("taken")).pipe(Effect.catchTag("PlatformError", () => Effect.succeed([] as ReadonlyArray<string>)))
    if (takenNames.some((name) => name.startsWith("." + id + "."))) {
      return yield* new BacklogError({ detail: id + " moved while orc read it, so run the command again" })
    }
    const closedExists = yield* fs.exists(paths.taskFile("closed", id)).pipe(Effect.mapError(platformFailure("read " + id)))
    if (closedExists) {
      return yield* new BacklogError({ detail: id + " was closed by another command" })
    }
    const record = yield* findTask(root, id)
    if (record.state.kind !== "started") {
      return yield* new BacklogError({ detail: id + " is " + record.state.kind + ", and only a started task closes" })
    }
    return yield* new BacklogError({ detail: id + " moved while orc read it, so run the command again" })
  })

type StartedRecord = TaskRecord & { readonly state: Extract<TaskRecord["state"], { readonly kind: "started" }> }

const settleStarted = (
  root: string,
  id: string,
  folder: "new" | "closed",
  settle: (fresh: StartedRecord) => TaskRecord
): Effect.Effect<TaskRecord, BacklogError | TaskFileError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const { fs, paths, file, grabbed, putBack, read } = yield* takenGrab(root, id, missedClose(root, id))
    const text = yield* read.pipe(Effect.catch((error) => putBack.pipe(Effect.andThen(Effect.fail(error)))))
    const fresh = yield* parseTaskFile(file, "taken", text).pipe(
      Effect.catch((error) => putBack.pipe(Effect.andThen(Effect.fail(error))))
    )
    if (fresh.state.kind !== "started") {
      yield* putBack
      return yield* new BacklogError({ detail: id + " is " + fresh.state.kind + ", and only a started task closes" })
    }
    const settled = settle({ ...fresh, state: fresh.state })
    const published = yield* publishOnce(paths.folder(folder), id + ".md", renderTaskFile(settled)).pipe(
      Effect.catch((error) => putBack.pipe(Effect.andThen(Effect.fail(error))))
    )
    if (!published) {
      yield* fs.remove(grabbed).pipe(Effect.mapError(platformFailure("remove " + grabbed)))
      return yield* new BacklogError({ detail: id + " was " + (folder === "closed" ? "closed" : "given back") + " by another command" })
    }
    yield* fs.remove(grabbed).pipe(Effect.mapError(platformFailure("remove " + grabbed)))
    yield* fs.remove(paths.unreadFile(id), { force: true }).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(undefined)))
    yield* fs.remove(paths.unreachedFile(id), { force: true }).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(undefined)))
    return settled
  }).pipe(Effect.uninterruptible)

export const closeStartedTask = (
  root: string,
  id: string,
  outcome: "done" | "failed" | "stopped",
  reason: string,
  delivered: { readonly pr: string | null; readonly report: string | null },
  closedAt: string,
  reshape: (spec: TaskSpec) => TaskSpec = (spec) => spec
): Effect.Effect<TaskRecord, BacklogError | TaskFileError, FileSystem.FileSystem> =>
  settleStarted(root, id, "closed", (fresh) => ({
    ...fresh,
    spec: reshape(fresh.spec),
    parked: answeredOnly(fresh.parked),
    state: { kind: "closed", claim: fresh.state.claim, closing: { outcome, started: fresh.state.started, reason, pr: fullPrUrl(delivered.pr) ?? fullPrUrl(fresh.priorPr) ?? fullPrUrl(fresh.parked?.origin?.pr), report: delivered.report }, closedAt, postedAt: null }
  }))

export const reopenStartedTask = (
  root: string,
  id: string,
  reshape: (spec: TaskSpec) => TaskSpec
): Effect.Effect<TaskRecord, BacklogError | TaskFileError, FileSystem.FileSystem> =>
  settleStarted(root, id, "new", (fresh) => ({ ...fresh, spec: reshape(fresh.spec), parked: null, state: { kind: "new" } }))

export type Rewrite<A> = { readonly kind: "write"; readonly record: TaskRecord; readonly result: A } | { readonly kind: "keep"; readonly result: A }

// rename(2) takes the one task file at most once, so a hold, an answer, a beat's claim and a park never hold the same file together.
const rewriteIn = (folder: "new" | "taken" | "closed") => <A>(
  root: string,
  id: string,
  decide: (fresh: TaskRecord) => Effect.Effect<Rewrite<A>, BacklogError, FileSystem.FileSystem>
): Effect.Effect<A, BacklogError | TaskFileError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const { fs, paths, file, grabbed, putBack, read } = yield* grabIn(root, folder, id, Effect.fail(new BacklogError({ detail: id + " moved while orc read it, so run the command again" })))
    const settle = Effect.gen(function*() {
      const text = yield* read
      const rewrite = yield* decide(yield* parseTaskFile(file, folder, text))
      if (rewrite.kind === "keep") {
        yield* putBack
        return { result: rewrite.result, published: false } as const
      }
      const replacement = scratchName(paths.folder(folder), id)
      const discardReplacement = fs.remove(replacement).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(undefined)))
      yield* fs.writeFileString(replacement, renderTaskFile(rewrite.record)).pipe(
        Effect.mapError(platformFailure("write " + replacement)),
        Effect.catch((error) => discardReplacement.pipe(Effect.andThen(Effect.fail(error))))
      )
      yield* fs.rename(replacement, file).pipe(
        Effect.mapError(platformFailure("write " + file)),
        Effect.catch((error) => discardReplacement.pipe(Effect.andThen(Effect.fail(error))))
      )
      return { result: rewrite.result, published: true } as const
    })
    const settled = yield* settle.pipe(Effect.catch((error) => putBack.pipe(Effect.andThen(Effect.fail(error)))))
    if (settled.published) {
      yield* fs.remove(grabbed).pipe(Effect.mapError(platformFailure("remove " + grabbed)))
    }
    return settled.result
  }).pipe(Effect.uninterruptible)

export const rewriteNew = rewriteIn("new")

export const rewriteTaken = rewriteIn("taken")

export const markPosted = (root: string, id: string, postedAt: string): Effect.Effect<boolean, BacklogError | TaskFileError, FileSystem.FileSystem> =>
  rewriteIn("closed")(root, id, (record) =>
    Effect.succeed(record.state.kind !== "closed" || record.state.postedAt !== null
      ? { kind: "keep", result: false }
      : { kind: "write", record: { ...record, state: { ...record.state, postedAt } }, result: true }))

export const markCiRerun = (root: string, id: string, rerun: CiRerun): Effect.Effect<boolean, BacklogError | TaskFileError, FileSystem.FileSystem> =>
  rewriteIn("closed")(root, id, (record) =>
    Effect.succeed(record.ciReruns?.some((entry) => entry.pr === rerun.pr) === true
      ? { kind: "keep", result: false }
      : { kind: "write", record: { ...record, ciReruns: [...(record.ciReruns ?? []), rerun] }, result: true }))

export const rewriteClosed = rewriteIn("closed")

export const findTask = (root: string, id: string): Effect.Effect<TaskRecord, BacklogError | TaskFileError, FileSystem.FileSystem> =>
  readTasks(root, id + ".md").pipe(
    Effect.map((tasks) => tasks.find((candidate) => candidate.spec.id === id)),
    Effect.filterOrFail((record) => record !== undefined, () => new BacklogError({ detail: "the backlog holds no " + id }))
  )


