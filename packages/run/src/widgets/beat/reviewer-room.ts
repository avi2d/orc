import { Effect, type FileSystem, type Path, Result } from "effect"
import type { ChildProcessSpawner } from "effect/process"
import { backlogPaths, backlogRoot } from "../../entities/backlog/index"
import { readDispatchConfig, readOrcConfig, type ProviderRoom, type RoomReading } from "../../shared/config/index"
import { readQuota, roomOnCredential } from "./quota"
import type { ReviewerRoomCheck } from "../../features/queueing-a-task/index"
import { modelRoom, pickReviewer, reviewSlots } from "../../features/running-a-task/index"

export const readReviewerRoom = (
  orcHome: string
): Effect.Effect<RoomReading, never, FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function*() {
    const config = yield* readDispatchConfig(backlogPaths(backlogRoot(orcHome)).dispatchConfig).pipe(Effect.result)
    if (Result.isFailure(config)) {
      const reason = "orc cannot read " + config.failure.file + ": " + config.failure.detail
      const noRoom: RoomReading = () => ({ kind: "no-room", reason })
      return noRoom
    }
    const { quota } = config.success
    const reading = yield* readQuota(quota)
    const roomOf: RoomReading = (reviewer) => roomOnCredential(reading, quota, reviewer)
    return roomOf
  })

// A wait that names no change predates the reviewer map, so only the resumed run can tell which reviewers it needs.
export const checkReviewerRoom: ReviewerRoomCheck = (home, { change }) =>
  Effect.gen(function*() {
    if (change === undefined) {
      return { kind: "room" } satisfies ProviderRoom
    }
    const config = yield* readOrcConfig(home)
    if (config.reviewers === undefined) {
      return { kind: "no-room", reason: "orc needs reviewers in config.json before it can resume" } satisfies ProviderRoom
    }
    const roomOf = modelRoom(config, change.sandbox, yield* readReviewerRoom(home))
    for (const slot of reviewSlots) {
      yield* pickReviewer(config.reviewers, change.writerModel, slot, roomOf)
    }
    return { kind: "room" } satisfies ProviderRoom
  }).pipe(
    Effect.catchTags({
      ConfigError: (error) => Effect.succeed<ProviderRoom>({ kind: "no-room", reason: "orc cannot read " + error.file + ": " + error.detail }),
      NoReviewerRoom: (error) => Effect.succeed<ProviderRoom>({ kind: "no-room", reason: error.message })
    })
  )
