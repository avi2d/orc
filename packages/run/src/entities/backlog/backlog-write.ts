import { Data, Effect, FileSystem, Predicate } from "effect"
import type { PlatformError } from "effect/PlatformError"
import { parseTaskFile, type TaskFileError, type TaskFolder, taskFolders } from "./task-record"
import { renderTaskFile } from "./task-record-render"

export class BacklogError extends Data.TaggedError("BacklogError")<{
  readonly detail: string
}> {}

export const platformFailure = (action: string) => (error: PlatformError): BacklogError =>
  new BacklogError({ detail: "cannot " + action + ": " + error.message })

export const backlogPresent = (root: string): Effect.Effect<boolean, BacklogError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    return yield* fs.exists(root).pipe(Effect.mapError((error) => new BacklogError({ detail: "cannot read " + root + ": " + error.message })))
  })

export const noBacklog = (root: string): string => "no backlog at " + root + ": the backlog lives on the machine that runs orc beat, so run this command there"

export const readIfPresent = (file: string): Effect.Effect<string | null, BacklogError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    return yield* fs.readFileString(file).pipe(
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null)),
      Effect.mapError(platformFailure("read " + file))
    )
  })

export const scratchName = (folder: string, id: string): string => folder + "/." + id + "." + crypto.randomUUID() + ".tmp"

// rename(2) replaces the file whole, so a reader sees one write and never a mix of two.
export const writeAtomic = (
  scratch: string,
  file: string,
  text: string
): Effect.Effect<void, BacklogError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    yield* fs.writeFileString(scratch, text).pipe(Effect.mapError(platformFailure("write " + scratch)))
    yield* fs.rename(scratch, file).pipe(Effect.mapError(platformFailure("write " + file)))
  })

// link(2) refuses an existing name, so the file appears whole and at most once.
export const publishOnce = (
  folder: string,
  name: string,
  text: string
): Effect.Effect<boolean, BacklogError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const scratch = scratchName(folder, name)
    const file = folder + "/" + name
    yield* fs.writeFileString(scratch, text).pipe(Effect.mapError(platformFailure("write " + scratch)))
    const published = yield* fs.link(scratch, file).pipe(
      Effect.as(true),
      Effect.catchReason("PlatformError", "AlreadyExists", () => Effect.succeed(false)),
      Effect.mapError(platformFailure("write " + file))
    )
    yield* fs.remove(scratch).pipe(Effect.mapError(platformFailure("remove " + scratch)))
    return published
  })

export interface BacklogPaths {
  readonly root: string
  readonly ids: string
  readonly logs: string
  readonly logFile: (id: string) => string
  readonly stallFile: (id: string) => string
  readonly unreadFile: (id: string) => string
  readonly unreachedFile: (id: string) => string
  readonly dispatchConfig: string
  readonly projects: string
  readonly folder: (folder: TaskFolder) => string
  readonly taskFile: (folder: TaskFolder, id: string) => string
}

export const backlogRoot = (home: string): string => home + "/backlog"

export const backlogPaths = (root: string): BacklogPaths => ({
  root,
  ids: root + "/ids",
  logs: root + "/logs",
  logFile: (id: string): string => root + "/logs/" + id + ".log",
  stallFile: (id: string): string => root + "/logs/" + id + ".stall",
  unreadFile: (id: string): string => root + "/logs/" + id + ".unread",
  unreachedFile: (id: string): string => root + "/logs/" + id + ".unreached",
  dispatchConfig: root + "/dispatch.json",
  projects: root + "/projects.json",
  folder: (folder: TaskFolder): string => root + "/" + folder,
  taskFile: (folder: TaskFolder, id: string): string => root + "/" + folder + "/" + id + ".md"
})

// rename(2) moves the one task file at most once, so the grab below takes it or reports it gone.
export const takeFile = (fs: FileSystem.FileSystem, file: string, grabbed: string, id: string): Effect.Effect<boolean, BacklogError> =>
  fs.rename(file, grabbed).pipe(
    Effect.as(true),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(false)),
    Effect.mapError(platformFailure("take " + id))
  )

// A failed read leaves putBack for the caller to run.
const grabbedFile = (
  fs: FileSystem.FileSystem,
  file: string,
  grabbed: string,
  id: string
): {
  readonly putBack: Effect.Effect<void, BacklogError>
  readonly read: Effect.Effect<string, BacklogError>
} => ({
  putBack: fs.rename(grabbed, file).pipe(Effect.mapError(platformFailure("put back " + id))),
  read: fs.readFileString(grabbed).pipe(Effect.mapError(platformFailure("read " + grabbed)))
})

const starttimeOf = (stat: string): string | null => {
  const end = stat.lastIndexOf(")")
  if (end === -1) return null
  const starttime = stat.slice(end + 2).split(" ").at(19)
  return starttime === undefined || starttime === "" ? null : starttime
}

const procStarttime = (pid: number): Effect.Effect<string | null, never, FileSystem.FileSystem> =>
  FileSystem.FileSystem.pipe(
    Effect.flatMap((fs) => fs.readFileString("/proc/" + pid + "/stat")),
    Effect.map(starttimeOf),
    Effect.catchTag("PlatformError", () => Effect.succeed(null))
  )

const psStart = (pid: number): Effect.Effect<string | null> =>
  Effect.tryPromise({
    try: () => {
      const child = Bun.spawn(["ps", "-o", "lstart=", "-p", String(pid)], {
        stdout: "pipe",
        stderr: "ignore",
        env: { ...Bun.env, LC_ALL: "C", TZ: "UTC" }
      })
      return child.exited.then((code) => code === 0 ? new Response(child.stdout).text() : "")
    },
    catch: () => new BacklogError({ detail: "ps did not run" })
  }).pipe(
    Effect.map((start) => {
      const text = start.trim()
      return text === "" ? null : Buffer.from(text).toString("hex")
    }),
    Effect.catchTag("BacklogError", () => Effect.succeed(null))
  )

const processStart = (pid: number): Effect.Effect<string | null, never, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const ticks = yield* procStarttime(pid)
    if (ticks !== null) return ticks
    const fs = yield* FileSystem.FileSystem
    const self = yield* fs.readFileString("/proc/self/stat").pipe(Effect.catchTag("PlatformError", () => Effect.succeed(null)))
    if (self !== null) return null
    return yield* psStart(pid)
  })

type GrabKind = "rewrite" | "dispatch"

const releasedOwner = 0

const grabName = (folder: string, id: string, kind: GrabKind, owner: string): string => {
  const marker = kind === "dispatch" ? "grab-dispatch-" : "grab-"
  return folder + "/." + id + "." + marker + owner + "-" + crypto.randomUUID() + ".tmp"
}

export const leaveDispatchForRecovery = (fs: FileSystem.FileSystem, paths: BacklogPaths, grabbed: string, id: string) =>
  fs.rename(grabbed, grabName(paths.folder("taken"), id, "dispatch", String(releasedOwner))).pipe(
    Effect.mapError(platformFailure("leave " + id + " for recovery"))
  )

const grabPattern = /^\.(.+)\.grab-(dispatch-)?(\d+)-(?:([0-9a-f]+)-)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.tmp$/

class SignalRefused extends Data.TaggedError("SignalRefused")<{
  readonly ownedByAnotherUser: boolean
}> {}

const ownerAlive = (pid: number): Effect.Effect<boolean> =>
  Effect.try({
    try: () => process.kill(pid, 0),
    catch: (error) => new SignalRefused({ ownedByAnotherUser: Predicate.hasProperty(error, "code") && error.code === "EPERM" })
  }).pipe(
    Effect.as(true),
    Effect.catchTag("SignalRefused", (refused) => Effect.succeed(refused.ownedByAnotherUser))
  )

export const readNames = (folder: string): Effect.Effect<ReadonlyArray<string>, BacklogError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    return yield* fs.readDirectory(folder).pipe(
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed<ReadonlyArray<string>>([])),
      Effect.mapError(platformFailure("list " + folder))
    )
  })

const grabOwner = (name: string) => {
  const grab = grabPattern.exec(name)
  return grab === null ? null : {
    id: grab[1],
    kind: grab[2] === undefined ? "rewrite" as const : "dispatch" as const,
    pid: Number(grab[3]),
    start: grab[4]
  }
}

export const grabbedTaskId = (name: string): string | null => grabOwner(name)?.id ?? null

export const dispatchGrabId = (name: string): string | null => {
  const owner = grabOwner(name)
  return owner?.kind === "dispatch" ? owner.id : null
}

const grabOwnerAlive = (owner: { readonly pid: number; readonly start: string | undefined }): Effect.Effect<boolean, never, FileSystem.FileSystem> =>
  Effect.flatMap(owner.pid === releasedOwner ? Effect.succeed(false) : ownerAlive(owner.pid), (alive) => {
    if (!alive || owner.start === undefined) {
      return Effect.succeed(alive)
    }
    const start = owner.start
    return Effect.map(processStart(owner.pid), (current) => current === null || current === start)
  })

const grabAlive = (paths: BacklogPaths, id: string): Effect.Effect<boolean, BacklogError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    for (const folder of taskFolders) {
      for (const name of yield* readNames(paths.folder(folder))) {
        const owner = grabOwner(name)
        if (owner !== null && owner.id === id && (yield* grabOwnerAlive(owner))) {
          return true
        }
      }
    }
    return false
  })

export const removeGrab = (fs: FileSystem.FileSystem, grabbed: string): Effect.Effect<void, BacklogError> =>
  fs.remove(grabbed, { force: true }).pipe(Effect.mapError(platformFailure("remove " + grabbed)))

// Only the killed owner wrote a result, so a task file in any folder is its finished result and the grab is dropped.
// link(2) refuses an existing name, so a recovery never replaces a live task file.
const recoverGrab = (fs: FileSystem.FileSystem, paths: BacklogPaths, folder: TaskFolder, grabbed: string, id: string): Effect.Effect<void, BacklogError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const results = yield* Effect.forEach(taskFolders, (each) =>
      fs.exists(paths.taskFile(each, id)).pipe(Effect.mapError(platformFailure("read " + id))))
    const dropGrab = removeGrab(fs, grabbed)
    if (results.some(Boolean)) {
      return yield* dropGrab
    }
    const missing = yield* fs.link(grabbed, paths.taskFile(folder, id)).pipe(
      Effect.as(false),
      Effect.catchReason("PlatformError", "AlreadyExists", () => Effect.succeed(false)),
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(true)),
      Effect.mapError(platformFailure("put back " + id))
    )
    if (missing) {
      return
    }
    yield* dropGrab
  })

const ownedGrabName = Effect.fnUntraced(function*(folder: string, id: string, kind: GrabKind) {
  const start = yield* processStart(process.pid)
  if (start === null) {
    return yield* new BacklogError({ detail: "cannot read the current process start time" })
  }
  return grabName(folder, id, kind, process.pid + "-" + start)
})

const recoverDispatch = Effect.fnUntraced(function*(fs: FileSystem.FileSystem, paths: BacklogPaths, grabbed: string, id: string) {
  const folder = paths.folder("taken")
  const recovery = yield* ownedGrabName(folder, id, "dispatch")
  if (!(yield* takeFile(fs, grabbed, recovery, id))) return
  const names = yield* readNames(folder)
  if (names.some((name) => grabbedTaskId(name) === id && dispatchGrabId(name) === null)) {
    return yield* leaveDispatchForRecovery(fs, paths, recovery, id)
  }
  const canonical = paths.taskFile("taken", id)
  if (names.includes(id + ".md") && !(yield* takeFile(fs, canonical, recovery, id))) {
    return yield* leaveDispatchForRecovery(fs, paths, recovery, id)
  }
  const queued = paths.taskFile("new", id)
  const text = yield* fs.readFileString(recovery).pipe(Effect.mapError(platformFailure("read " + recovery)))
  const record = yield* parseTaskFile(queued, "new", text).pipe(
    Effect.mapError((error) => new BacklogError({ detail: "cannot recover " + id + ": " + error.detail }))
  )
  yield* writeAtomic(scratchName(folder, id), recovery, renderTaskFile(record))
  yield* recoverGrab(fs, paths, "new", recovery, id)
})

export const recoverGrabs = (root: string): Effect.Effect<void, BacklogError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const paths = backlogPaths(root)
    for (const folder of taskFolders) {
      const names = yield* readNames(paths.folder(folder))
      const grabs = names.flatMap((name) => {
        const owner = grabOwner(name)
        return owner === null ? [] : [{ name, owner }]
      }).toSorted((left, right) => Number(left.owner.kind === "dispatch") - Number(right.owner.kind === "dispatch"))
      for (const { name, owner } of grabs) {
        if ((yield* grabOwnerAlive(owner)) || (yield* grabAlive(paths, owner.id))) continue
        const grabbed = paths.folder(folder) + "/" + name
        if (owner.kind === "dispatch") {
          yield* recoverDispatch(fs, paths, grabbed, owner.id).pipe(Effect.uninterruptible)
        } else {
          yield* recoverGrab(fs, paths, folder, grabbed, owner.id)
        }
      }
    }
  })

type Grabbed = {
  readonly fs: FileSystem.FileSystem
  readonly paths: BacklogPaths
  readonly file: string
  readonly grabbed: string
  readonly putBack: Effect.Effect<void, BacklogError>
  readonly read: Effect.Effect<string, BacklogError>
}

const grabTaskFile = (
  root: string,
  source: TaskFolder,
  id: string,
  kind: GrabKind
): Effect.Effect<Grabbed | null, BacklogError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const paths = backlogPaths(root)
    const file = paths.taskFile(source, id)
    const grabbed = yield* ownedGrabName(paths.folder(kind === "dispatch" ? "taken" : source), id, kind)
    if (source === "taken") {
      const names = yield* readNames(paths.folder(source))
      if (!names.includes(id + ".md") || names.some((name) => dispatchGrabId(name) === id)) return null
    }
    if (!(yield* takeFile(fs, file, grabbed, id))) return null
    return { fs, paths, file, grabbed, ...grabbedFile(fs, file, grabbed, id) }
  })

// The caller must put back or publish the grab before allowing interruption.
export const grabIn = (
  root: string,
  folder: TaskFolder,
  id: string,
  missed: Effect.Effect<never, BacklogError | TaskFileError, FileSystem.FileSystem>
): Effect.Effect<Grabbed, BacklogError | TaskFileError, FileSystem.FileSystem> =>
  grabTaskFile(root, folder, id, "rewrite").pipe(
    Effect.flatMap((grab) => grab === null ? missed : Effect.succeed(grab))
  )

export const grabDispatch = (root: string, id: string) => grabTaskFile(root, "new", id, "dispatch")

export const newGrab = (root: string, id: string): Effect.Effect<Grabbed, BacklogError | TaskFileError, FileSystem.FileSystem> =>
  grabIn(root, "new", id, Effect.fail(new BacklogError({ detail: id + " moved while orc read it, so run the command again" })))

export const takenGrab = (
  root: string,
  id: string,
  missed: Effect.Effect<never, BacklogError | TaskFileError, FileSystem.FileSystem>
): Effect.Effect<Grabbed, BacklogError | TaskFileError, FileSystem.FileSystem> =>
  grabIn(root, "taken", id, missed)
