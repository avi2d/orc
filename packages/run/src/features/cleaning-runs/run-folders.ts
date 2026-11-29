import { Effect, FileSystem, Path, type PlatformError } from "effect"
import type { ChildProcessSpawner } from "effect/process"
import { isRunId, OrcRunError } from "../../shared/lib/index"
import { capture } from "../../shared/process/index"

const datedArchive = /^runs-\d{8}$/
const generatedRunId = /^\d{8}-\d{6}-[a-f0-9]{6}$/

export const safeRunId = (id: string): boolean => isRunId(id) && id !== "." && id !== ".."

export const fileInfo = (file: string): Effect.Effect<FileSystem.File.Info | null, PlatformError.PlatformError, FileSystem.FileSystem> =>
  FileSystem.FileSystem.use((fs) => fs.lstat(file)).pipe(
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null))
  )

export const ownedFolder = Effect.fnUntraced(function*(folder: string) {
  const info = yield* fileInfo(folder)
  if (info !== null && info.type !== "Directory") {
    return yield* new OrcRunError({ message: "orc runs cleanup: expected a directory, not a link or file, at " + folder })
  }
  return info !== null
})

const keepCheckouts = Effect.fnUntraced(function*(folder: string, protectedPaths: ReadonlyArray<string>) {
  const path = yield* Path.Path
  const wouldRemoveCheckout = protectedPaths.some((dir) => dir === folder || dir.startsWith(folder + path.sep))
  if (wouldRemoveCheckout || (yield* fileInfo(path.join(folder, ".git"))) !== null) {
    return yield* new OrcRunError({ message: "orc runs cleanup: " + folder + " contains a checkout or the working directory" })
  }
})

const runDirectories = Effect.fnUntraced(function*(
  root: string,
  names: ReadonlyArray<string>,
  isOwnedId: (id: string) => boolean,
  protectedPaths: ReadonlyArray<string>
) {
  const path = yield* Path.Path
  const found: Array<string> = []
  for (const id of names.toSorted()) {
    if (!isOwnedId(id)) continue
    const dir = path.join(root, id)
    if (!(yield* ownedFolder(dir))) continue
    yield* keepCheckouts(dir, protectedPaths)
    found.push(dir)
  }
  return found
})

export const runFolders = Effect.fnUntraced(function*(
  home: string,
  removed: ReadonlySet<string>,
  kept: ReadonlySet<string>,
  protectedPaths: ReadonlyArray<string>
) {
  const path = yield* Path.Path
  const fs = yield* FileSystem.FileSystem
  const current = path.join(home, "runs")
  const active = (yield* ownedFolder(current))
    ? yield* runDirectories(current, yield* fs.readDirectory(current), (id) => removed.has(id), protectedPaths)
    : []
  const archive = path.join(home, "archive")
  if (!(yield* ownedFolder(archive))) return { runs: active, emptyArchives: [] }
  const dates = (yield* fs.readDirectory(archive)).toSorted().filter((name) => datedArchive.test(name))
  const archived = yield* Effect.forEach(dates, (date) => Effect.gen(function*() {
    const folder = path.join(archive, date)
    if (!(yield* ownedFolder(folder))) return { runs: [], emptyArchives: [] }
    const names = yield* fs.readDirectory(folder)
    const runs = yield* runDirectories(folder, names, (id) => !kept.has(id) && (removed.has(id) || generatedRunId.test(id)), protectedPaths)
    if (runs.length !== names.length) return { runs, emptyArchives: [] }
    yield* keepCheckouts(folder, protectedPaths)
    return { runs, emptyArchives: [folder] }
  }))
  return { runs: [...active, ...archived.flatMap((entry) => entry.runs)], emptyArchives: archived.flatMap((entry) => entry.emptyArchives) }
})

export const removeEmptyArchive = (folder: string): Effect.Effect<void, OrcRunError, ChildProcessSpawner.ChildProcessSpawner> =>
  capture(["rmdir", folder], null).pipe(
    Effect.mapError((error) => new OrcRunError({ message: "orc runs cleanup: cannot remove the empty archive " + folder + ": " + error.detail })),
    Effect.flatMap((result) =>
      result.exitCode === 0
        ? Effect.void
        : Effect.fail(new OrcRunError({ message: "orc runs cleanup: cannot remove the empty archive " + folder + ": " + result.stderr.trim() }))
    )
  )
