import type { Database } from "bun:sqlite"
import { Console, Effect } from "effect"
import { longSessionWarning, type LongSessionCounts } from "../../entities/agent/index"
import { stepsForRun, updateStep } from "../../entities/run-history/index"
import type { OrcRunError } from "../../shared/lib/index"
import { deliveryCheckpoints, finishRun, recordChecksDone, recordChecksStart, recordFixDone, recordFixStart, recordImplementDone, recordImplementStart, recordOpenQuestion, recordStepSession } from "./history-write"
import type { RunBoundaries, Step, verifyRunBoundary } from "./run-boundary"
import type { AgentStep, ResumePlan, RunCheckpoints } from "./run-ops"
import { failedReport, writeEvidence, writeHandover, writeReport, type HistoryRun, type OrcRunCommit, type OrcRunReport } from "./run-record"

export interface DurableRun {
  readonly boundaries: RunBoundaries
  readonly prepare: Effect.Effect<void, OrcRunError>
  readonly priorBoundary: Effect.Success<ReturnType<typeof verifyRunBoundary>>
}

export interface RunProgress {
  implementLong: { readonly counts: LongSessionCounts; readonly commits: Array<OrcRunCommit>; readonly sessionFile: string | null } | null
  lastStep: AgentStep
}

export const runCheckpoints = (db: Database, run: HistoryRun, resume: ResumePlan, durable: DurableRun | undefined, progress: RunProgress): RunCheckpoints => {
  const boundary = (name: Step["name"], attempt = 1) => ({
    start: durable?.boundaries.start({ name, attempt }) ?? Effect.void,
    done: durable?.boundaries.done({ name, attempt }) ?? Effect.void
  })
  const delivery = deliveryCheckpoints(db, run)
  const checkpoints: RunCheckpoints = {
    rebase: (work) => boundary("rebase").start.pipe(Effect.andThen(work), Effect.tap(() => boundary("rebase").done)),
    ...delivery,
    publicationStart: durable?.boundaries.publicationStart ?? Effect.void,
    reviewStart: (reviewer, attempt, started) => boundary("review", attempt).start.pipe(Effect.andThen(delivery.reviewStart(reviewer, attempt, started))),
    reviewDone: (reviewer, attempt, outcome, started, ended) => delivery.reviewDone(reviewer, attempt, outcome, started, ended).pipe(Effect.andThen(boundary("review", attempt).done)),
    pullRequestStart: (started) => boundary("pr").start.pipe(Effect.andThen(delivery.pullRequestStart(started))),
    pullRequestDone: (record) => delivery.pullRequestDone(record).pipe(Effect.andThen(record.status === "opened" ? boundary("pr").done : Effect.void)),
    implementStart: (started) => {
      progress.lastStep = { name: "implement", attempt: 1 }
      return boundary("implement").start.pipe(Effect.andThen(recordImplementStart(db, run, started, resume.implementSessionFile ?? undefined)))
    },
    implementSession: (file) => recordStepSession(db, run.runId, "implement", 1, file),
    implementDone: (outcome, started, ended) => Effect.gen(function*() {
      yield* recordImplementDone(db, run, { agentPath: run.agent.path, sessionFile: outcome.sessionFile, tokens: outcome.tokens, commits: outcome.commits, sessionSize: outcome.sessionSize, implementPassed: outcome.completed }, started, ended)
      yield* boundary("implement").done
      if (outcome.sessionSize !== null && longSessionWarning(outcome.sessionSize) !== null) {
        progress.implementLong = { counts: outcome.sessionSize, commits: [...outcome.commits], sessionFile: outcome.sessionFile }
        const provisional: OrcRunReport = {
          runId: run.runId,
          runDir: run.runDir,
          branch: run.branch,
          agentPath: run.agent.path,
          agentSource: run.agent.source,
          model: run.agent.model,
          sessionId: outcome.sessionId,
          sessionFile: outcome.sessionFile,
          commits: [...outcome.commits],
          tokens: outcome.tokens,
          sessionSize: outcome.sessionSize,
          completed: false,
          markerVerified: outcome.markerVerified,
          implementPassed: outcome.completed,
          checksRounds: null,
          fixes: [],
          fixAttempts: 0,
          prLink: null,
          endReason: outcome.endReason
        }
        yield* writeHandover(run, provisional).pipe(Effect.catchTag("OrcRunError", () => Effect.succeed(null)))
      }
    }),
    checksRoundStart: (round, started) => boundary("checks", round).start.pipe(Effect.andThen(recordChecksStart(db, run.runId, round, started))),
    checksRoundDone: (round) => recordChecksDone(db, run.runId, round).pipe(Effect.andThen(boundary("checks", round.round).done)),
    fixStart: (attempt, started) => {
      progress.lastStep = { name: "fix", attempt }
      return boundary("fix", attempt).start.pipe(Effect.andThen(recordFixStart(db, run.runId, attempt, run.fixer, started, attempt === 1 || attempt <= resume.inheritedFixes.length ? resume.fixSessionFile ?? undefined : undefined)))
    },
    fixSession: (attempt, file) => recordStepSession(db, run.runId, "fix", attempt, file),
    fixDone: (fix) => recordFixDone(db, run.runId, fix).pipe(Effect.andThen(boundary("fix", fix.attempt).done)),
    questionAsked: (step, question) => recordOpenQuestion(db, run.runId, step, question)
  }
  return checkpoints
}

export const failRun = (db: Database, run: HistoryRun, durable: DurableRun | undefined, progress: RunProgress, reason: string): Effect.Effect<OrcRunReport> =>
  Effect.gen(function*() {
    yield* (durable?.boundaries.failed ?? Effect.void).pipe(Effect.catchTag("OrcRunError", (error) => Console.log(error.message)))
    const existing = yield* stepsForRun(db, run.runId).pipe(Effect.catchTag(["SchemaError", "SqliteFailure"], () => Effect.succeed([] as ReadonlyArray<{ readonly name: string; readonly status: string; readonly attempt: number }>)))
    const now = new Date().toISOString()
    for (const step of existing) {
      if (step.status === "running") {
        yield* updateStep(db, run.runId, step.name, step.attempt, { status: "failed", ended: now }).pipe(Effect.catchTag(["SchemaError", "SqliteFailure"], () => Effect.succeed(false)))
      }
    }
    if (!existing.some((step) => step.name === "implement")) {
      yield* recordImplementDone(db, run, { agentPath: run.agent.path, sessionFile: null, tokens: null, commits: null, sessionSize: null, implementPassed: false }, run.started, now).pipe(Effect.catchTag("OrcRunError", () => Effect.succeed(undefined)))
    }
    const baseFailed = failedReport(run, reason)
    const failed = progress.implementLong === null ? baseFailed : { ...baseFailed, sessionSize: progress.implementLong.counts, commits: progress.implementLong.commits, sessionFile: progress.implementLong.sessionFile }
    yield* writeEvidence(run, failed).pipe(Effect.catchTag("OrcRunError", () => Effect.succeed(undefined)))
    yield* writeReport(run, failed).pipe(Effect.catchTag("OrcRunError", () => Effect.succeed(undefined)))
    yield* finishRun(db, run, failed, new Date().toISOString()).pipe(Effect.catchTag("OrcRunError", () => Effect.succeed(undefined)))
    return failed
  })
