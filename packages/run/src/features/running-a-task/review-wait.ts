import { Array as Arr, Effect, FileSystem } from "effect"
import { reviewerWaitFileName } from "../../entities/run-history/index"
import { readJsonFileIfPresent } from "../../shared/config/index"
import { OrcRunError } from "../../shared/lib/index"
import type { NoReviewerRoom } from "./reviewer-map"
import { ReviewWaitCheckpoint } from "./review-wait-checkpoint"
import type { ResumePlan } from "./run-ops"
import type { HistoryRun } from "./run-record"
import { sentBackAnswersOf } from "./worker-question"

export const readReviewWait = (run: HistoryRun, priorDir: string): Effect.Effect<ReviewWaitCheckpoint | null, OrcRunError> =>
  readJsonFileIfPresent(run.path.join(priorDir, reviewerWaitFileName), ReviewWaitCheckpoint).pipe(
    Effect.provideService(FileSystem.FileSystem, run.fs),
    Effect.mapError(({ file, detail }) => new OrcRunError({ message: "orc: cannot read " + file + ": " + detail }))
  )

const appliedSendBackIds = (plan: ResumePlan): ReadonlyArray<string> =>
  Arr.dedupe([...plan.reviewWait?.appliedSendBackIds ?? [], ...sentBackAnswersOf(plan.answers).map(({ question }) => question)])

export const writeReviewWait = (
  run: HistoryRun,
  plan: ResumePlan,
  error: NoReviewerRoom,
  carried: Pick<ReviewWaitCheckpoint, "sentPerRound" | "askUserFindings">
): Effect.Effect<void, OrcRunError> => {
  const file = run.path.join(run.runDir, reviewerWaitFileName)
  const checkpoint: ReviewWaitCheckpoint = {
    reason: error.message,
    change: { writerModel: error.writerModel, otherWriters: error.otherWriters, sandbox: run.sandbox },
    appliedSendBackIds: appliedSendBackIds(plan),
    ...carried
  }
  return run.fs.writeFileString(file, JSON.stringify(checkpoint) + "\n").pipe(
    Effect.mapError((cause) => new OrcRunError({ message: "orc: cannot write " + file + ": " + cause.message }))
  )
}
