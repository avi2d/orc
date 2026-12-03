import { readFile } from "node:fs/promises"
import { basename, join } from "node:path"
import { isSituationId, situations, type SituationId } from "../manifest"
import { decodeCase, decodeReply, type NativeCase, type SavedExchange } from "./case-schema"

const catalog = join(import.meta.dir, "../../../e2e/herdr-app/cases")
const replies = join(import.meta.dir, "../replies")

export interface LoadedCase {
  readonly test: NativeCase
  readonly situation: SituationId
  readonly reply: SavedExchange
  readonly checkpoints: readonly string[]
}

export const loadCases = async (directory = catalog): Promise<LoadedCase[]> => {
  const ids = new Set<string>()
  const qaseIds = new Set<number>()
  const paths = Array.from(new Bun.Glob("*/*.json").scanSync({ cwd: directory, followSymlinks: false })).sort()
  if (paths.length === 0) throw new Error("No Herdr App cases found.")
  return Promise.all(paths.map(async (path) => {
    const test = decodeCase(await readFile(join(directory, path), "utf8"))
    if (ids.has(test.id) || qaseIds.has(test.qaseId)) throw new Error("Duplicate Herdr App case ID or Qase ID: " + test.id)
    ids.add(test.id)
    qaseIds.add(test.qaseId)
    if (basename(path, ".json") !== test.id.toLowerCase()) throw new Error("Case file name must match " + test.id)
    const { situation, replies: file } = test.preconditions
    if (!isSituationId(situation)) throw new Error("Unknown fixture for " + test.id)
    const fixture = situations[situation]
    if (!("replies" in fixture) || fixture.replies !== file) throw new Error("Replies do not belong to the fixture for " + test.id)
    const checkpoints = test.steps.flatMap((step) => step.checkpoint === undefined ? [] : [step.checkpoint])
    if (checkpoints.length === 0 || checkpoints.length !== new Set(checkpoints).size) {
      throw new Error("Each case needs at least one checkpoint and each name must be unique: " + test.id)
    }
    return { test, situation, reply: decodeReply(await readFile(join(replies, file), "utf8")), checkpoints }
  }))
}
