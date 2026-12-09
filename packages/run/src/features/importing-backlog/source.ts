import { Effect, FileSystem } from "effect"
import { readAllItems } from "../../entities/attention/index"
import { BacklogError, backlogPaths, grabbedTaskId, isTaskId, readNames, taskFolders, type TaskFolder } from "../../entities/backlog/index"

interface SourceFile {
  readonly folder: TaskFolder
  readonly name: string
  readonly text: string
}

const readFolder = Effect.fnUntraced(function*(root: string, folder: TaskFolder) {
  const fs = yield* FileSystem.FileSystem
  const directory = backlogPaths(root).folder(folder)
  const names = (yield* readNames(directory)).slice().sort()
  const grab = names.find((name) => grabbedTaskId(name) !== null)
  if (grab !== undefined) {
    return yield* new BacklogError({ detail: `Unsettled task file in ${folder}: ${grab}; recover it before copying the backlog` })
  }
  return yield* Effect.forEach(names.filter((name) => name.endsWith(".md") && isTaskId(name.slice(0, -3))), (name) =>
    fs.readFileString(directory + "/" + name).pipe(Effect.map((text): SourceFile => ({ folder, name, text }))), { concurrency: 8 })
})

export const readSource = Effect.fnUntraced(function*(root: string) {
  const entries = yield* readNames(root)
  if (![...taskFolders, "ids"].some((dir) => entries.includes(dir))) {
    return yield* new BacklogError({ detail: "No legacy backlog at " + root })
  }
  const updates = (yield* readNames(backlogPaths(root).logs)).filter((name) => name.endsWith(".merge") && isTaskId(name.slice(0, -6))).sort()
  if (updates.length > 0) return yield* new BacklogError({ detail: "Settle pending branch updates before importing: " + updates.join(", ") })
  const files = (yield* Effect.forEach(taskFolders, (folder) => readFolder(root, folder))).flat()
  const reservations = (yield* readNames(backlogPaths(root).ids)).filter(isTaskId).sort()
  const inbox = (yield* readAllItems(root)).toSorted((a, b) => a.id.localeCompare(b.id))
  const hash = new Bun.CryptoHasher("sha256")
  for (const file of files) hash.update(JSON.stringify([file.folder, file.name, file.text])).update("\n")
  for (const id of reservations) hash.update(JSON.stringify([id])).update("\n")
  for (const { id, item } of inbox) hash.update(JSON.stringify([id, item])).update("\n")
  return { files, reservations, inbox, hash: hash.digest("hex") }
})
