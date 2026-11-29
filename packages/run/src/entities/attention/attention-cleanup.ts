import { Effect, FileSystem } from "effect"
import { BacklogError, platformFailure, readNames } from "../backlog/index"
import { attentionFolder, fileSuffix, readExistingItem, withItemClaim } from "./attention-store"

const itemIdPattern = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/

export const decidedItems = Effect.fnUntraced(function*(root: string, keptTasks: ReadonlySet<string>) {
  const folder = attentionFolder(root)
  const fs = yield* FileSystem.FileSystem
  const decided: Array<{ readonly id: string; readonly file: string; readonly before: string }> = []
  for (const name of (yield* readNames(folder)).toSorted()) {
    if (!name.endsWith(fileSuffix)) continue
    const id = name.slice(0, -fileSuffix.length)
    if (!itemIdPattern.test(id)) continue
    const file = folder + "/" + name
    const info = yield* fs.lstat(file).pipe(
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null)),
      Effect.mapError(platformFailure("stat " + file))
    )
    if (info?.type !== "File") continue
    const existing = yield* readExistingItem(root, id)
    if (existing !== null && existing.item.state.kind !== "open" && !keptTasks.has(existing.item.task)) {
      decided.push({ id, file, before: existing.before })
    }
  }
  return decided
})

export const deleteDecidedItem = (root: string, planned: { readonly id: string; readonly file: string; readonly before: string }): Effect.Effect<void, BacklogError, FileSystem.FileSystem> =>
  withItemClaim(root, planned.id, Effect.gen(function*() {
    const current = yield* readExistingItem(root, planned.id)
    if (current === null) return
    if (current.item.state.kind === "open" || current.before !== planned.before) {
      return yield* new BacklogError({ detail: "attention item " + planned.id + " changed; run cleanup again" })
    }
    const fs = yield* FileSystem.FileSystem
    yield* fs.remove(planned.file).pipe(Effect.mapError(platformFailure("delete " + planned.file)))
  }))
