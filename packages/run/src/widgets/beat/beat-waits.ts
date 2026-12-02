import { DateTime, Effect, FileSystem, Schema } from "effect"
import { BacklogError, type DeciderOwns, readIfPresent, scratchName, type TaskRecord, writeAtomic } from "../../entities/backlog/index"
import type { BeatAction } from "../../entities/attention/index"
import { taskWait } from "./beat-place"

const BeatWait = Schema.Struct({ task: Schema.String, reason: Schema.String })
type BeatWait = typeof BeatWait.Type

const BeatWaitsFile = Schema.fromJsonString(Schema.Struct({ at: Schema.String, waits: Schema.Array(BeatWait) }))

export type BeatWaits = Pick<typeof BeatWaitsFile.Type, "at"> & { readonly reasons: ReadonlyMap<string, string> }

const beatWaitsFile = (root: string): string => root + "/waits.json"

export const parseBeatWaits = (file: string, text: string): Effect.Effect<BeatWaits, BacklogError> =>
  Schema.decodeEffect(BeatWaitsFile)(text).pipe(
    Effect.mapError((error) => new BacklogError({ detail: file + " holds no beat waits orc reads: " + error.message })),
    Effect.map((reading) => ({ at: reading.at, reasons: new Map(reading.waits.map((wait) => [wait.task, wait.reason] as const)) }))
  )

export const readBeatWaits = (root: string): Effect.Effect<BeatWaits | null, BacklogError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const file = beatWaitsFile(root)
    const text = yield* readIfPresent(file)
    if (text === null) {
      return null
    }
    return yield* parseBeatWaits(file, text)
  })

export const writeBeatWaits = (root: string, waits: ReadonlyArray<BeatWait>): Effect.Effect<void, BacklogError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const file = beatWaitsFile(root)
    const scratch = scratchName(root, "waits")
    const at = DateTime.formatIso(yield* DateTime.now)
    const text = yield* Schema.encodeEffect(BeatWaitsFile)({ at, waits }).pipe(
      Effect.mapError((error) => new BacklogError({ detail: "cannot write " + file + ": " + error.message }))
    )
    yield* writeAtomic(scratch, file, text)
  })

export const roomWaits = (
  queued: ReadonlyArray<TaskRecord>,
  actions: ReadonlyArray<BeatAction>,
  tasks: ReadonlyArray<TaskRecord>,
  merged: ReadonlySet<string>,
  deciderOwns: DeciderOwns
): ReadonlyArray<BeatWait> =>
  actions.flatMap((action) => {
    if (action.kind !== "waits") {
      return []
    }
    const task = queued.find((candidate) => candidate.spec.id === action.task)
    return task !== undefined && taskWait(task, tasks, merged, deciderOwns) === null ? [{ task: action.task, reason: action.reason }] : []
  })
