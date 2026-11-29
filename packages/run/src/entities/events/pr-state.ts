import { Effect, FileSystem, Schema } from "effect"
import { BacklogError, platformFailure, readIfPresent, scratchName, taskPr, type TaskRecord, writeAtomic } from "../backlog/index"
import { eventRecorded } from "./events"

const PrState = Schema.Literals(["open", "closed", "merged"])
export type PrState = typeof PrState.Type
const PrReading = Schema.fromJsonString(Schema.Struct({ pr: Schema.String, state: PrState }))

export const readPrState = (root: string, id: string, pr: string): Effect.Effect<PrState | null, BacklogError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const file = root + "/pr-state/" + id + ".json"
    const text = yield* readIfPresent(file)
    if (text === null) return null
    const reading = yield* Schema.decodeEffect(PrReading)(text).pipe(
      Effect.mapError((error) => new BacklogError({ detail: file + " holds no PR state orc reads: " + error.message }))
    )
    return reading.pr === pr ? reading.state : null
  })

export const taskPrState = (root: string, task: TaskRecord): Effect.Effect<PrState | null, BacklogError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const pr = taskPr(task)
    if (pr === null) {
      return null
    }
    if (yield* eventRecorded(root, task.spec.id + ".merged")) {
      return "merged"
    }
    if (yield* eventRecorded(root, task.spec.id + ".pr-closed")) {
      return "closed"
    }
    return yield* readPrState(root, task.spec.id, pr)
  })

export const writePrState = (root: string, id: string, pr: string, state: PrState): Effect.Effect<void, BacklogError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const folder = root + "/pr-state"
    const file = folder + "/" + id + ".json"
    const scratch = scratchName(folder, id)
    yield* fs.makeDirectory(folder, { recursive: true }).pipe(Effect.mapError(platformFailure("make " + folder)))
    const text = yield* Schema.encodeEffect(PrReading)({ pr, state }).pipe(
      Effect.mapError((error) => new BacklogError({ detail: "cannot write " + file + ": " + error.message }))
    )
    yield* writeAtomic(scratch, file, text)
  })
