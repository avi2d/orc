import { Array as Arr, Effect, FileSystem, Option, Result, Schema } from "effect"
import type { Database } from "bun:sqlite"
import type { ChildProcessSpawner } from "effect/process"
import { latestRunForBranchName, openQuestionsForRun, runsForBranch } from "../../entities/run-history/index"
import { formatHistoryError, openDatabase, stoppedEndReason, type RunRecord, RunStatusSchema } from "../../entities/run-history/index"
import { ReviewerWait, reviewerWaitFileName, signInNeededFileName, writtenReport } from "../../entities/run-history/index"
import { Asking, OpenQuestion, askingFileName, hasBlockingQuestion, isBlockingQuestion } from "../../entities/review-gate/index"
import { readJsonFileIfPresent, throughFor, type Machine, ProviderRoom } from "../../shared/config/index"
import { FailingMark, failingFileName, failingText } from "../../entities/agent/index"
import { runDirFor, type TaskKind, TaskId, readPlanDocument, SplitDocument, type SplitPlan, splitReasonPrefix, parentBranch, taskBranch } from "../../entities/backlog/index"
import { orcGroup, PueueResult, PueueStatus } from "../../shared/process/index"
import { LabelArg } from "../../entities/token/index"
import { capture, decodeJson, type Command } from "../../shared/process/index"
import { readHeld, refuse, resolveProjectDir, type RunnerRequirements } from "./runner"
import { AgentSignIn, needsAgentSignIn } from "../../shared/lib/index"
import { MachineUnreached, RunnerError } from "../../shared/process/index"

const RUNNER_JSON_SCHEMA = "orc.runner.v1" as const

const RunSummary = Schema.Struct({
  id: Schema.String,
  status: RunStatusSchema,
  prLink: Schema.NullOr(Schema.String),
  endReason: Schema.NullOr(Schema.String),
  openQuestions: Schema.Array(OpenQuestion),
  report: Schema.optional(Schema.String),
  signInNeeded: Schema.optional(AgentSignIn),
  asking: Schema.optional(Asking),
  failing: Schema.optional(FailingMark),
  split: Schema.optional(SplitDocument),
  reviewerWait: Schema.optional(Schema.Struct({ ...ReviewerWait.fields, room: Schema.optional(ProviderRoom) }))
})
type RunSummary = typeof RunSummary.Type

const heldFields = {
  task: TaskId,
  pueueTask: Schema.Int,
  run: Schema.NullOr(RunSummary)
}

const RunnerResult = Schema.Union([
  Schema.Struct({ task: TaskId, status: Schema.Literal("unknown"), run: Schema.optional(RunSummary) }),
  Schema.Struct({ ...heldFields, status: Schema.Literals(["queued", "stashed"]) }),
  Schema.Struct({ ...heldFields, status: Schema.Literals(["running", "paused"]), started: Schema.String, outputAt: Schema.optional(Schema.String) }),
  Schema.Struct({ ...heldFields, status: Schema.Literal("succeeded"), started: Schema.String, ended: Schema.String }),
  Schema.Struct({ ...heldFields, status: Schema.Literal("failed"), started: Schema.String, ended: Schema.String, reason: Schema.String })
])
export type RunnerResult = typeof RunnerResult.Type

const RunnerDocument = Schema.Struct({ schema: Schema.Literal(RUNNER_JSON_SCHEMA), result: RunnerResult })

const failureReason = (result: typeof PueueResult.Type): string | null => {
  if (result === "Success") {
    return null
  }
  if (typeof result === "object") {
    return "Failed" in result ? "orc exited " + result.Failed : "pueue could not start it: " + result.FailedToSpawn
  }
  switch (result) {
    case "Killed": {
      return "the run was killed"
    }
    case "Errored": {
      return "pueue lost the run to an error"
    }
    case "DependencyFailed": {
      return "a task it waited on failed"
    }
  }
}

export type RunEnding =
  | { readonly kind: "close"; readonly outcome: "done" | "failed" | "stopped"; readonly reason: string; readonly pr: string | null; readonly report: string | null; readonly signInNeeded?: AgentSignIn }
  | { readonly kind: "park"; readonly questions: Arr.NonEmptyReadonlyArray<OpenQuestion>; readonly reason: string }
  | { readonly kind: "split"; readonly plan: SplitPlan }
  | { readonly kind: "reviewer-quota"; readonly wait: typeof ReviewerWait.Type }

type FinishedResult = Extract<RunnerResult, { readonly status: "succeeded" | "failed" }>

const reportEnding = (result: FinishedResult): RunEnding => {
  const report = result.run?.report ?? null
  const failed = result.status === "failed" || result.run?.status === "failed"
  if (report !== null && !failed) {
    return { kind: "close", outcome: "done", reason: "the run wrote its report", pr: null, report }
  }
  if (report !== null) {
    return { kind: "close", outcome: "failed", reason: result.run?.endReason ?? (result.status === "failed" ? result.reason : "the run failed"), pr: null, report }
  }
  const why = result.status === "failed" ? (result.run?.endReason ?? result.reason) : result.run?.endReason ?? "pueue task " + result.pueueTask + " succeeded"
  return { kind: "close", outcome: "failed", reason: "the run wrote no report: " + why, pr: null, report: null }
}

// The beat ends a started task from this, so its done and failed match what runner result reports.
export const endingFromResult = (result: RunnerResult, kind: TaskKind): RunEnding | null => {
  if (result.status !== "queued" && result.status !== "stashed" && result.run?.status === "stopped") {
    return { kind: "close", outcome: "stopped", reason: result.run.endReason ?? stoppedEndReason, pr: result.run.prLink ?? null, report: null }
  }
  if (result.status === "failed" && result.run != null) {
    const { endReason, prLink, report, signInNeeded } = result.run
    if (signInNeeded !== undefined || (endReason !== null && needsAgentSignIn(endReason))) {
      return {
        kind: "close", outcome: "failed", reason: endReason ?? result.reason, pr: prLink, report: report ?? null,
        ...(signInNeeded === undefined ? {} : { signInNeeded })
      }
    }
  }
  if (kind === "parent" && result.status === "failed") {
    return { kind: "close", outcome: "failed", reason: result.run?.endReason ?? result.reason, pr: null, report: result.run?.report ?? null }
  }
  if (kind !== "ship" && (result.status === "succeeded" || result.status === "failed")) {
    return reportEnding(result)
  }
  if (result.status === "succeeded") {
    return { kind: "close", outcome: "done", reason: "pueue task " + result.pueueTask + " succeeded", pr: result.run?.prLink ?? null, report: null }
  }
  if (result.status !== "failed") {
    return null
  }
  if (result.run?.split !== undefined) {
    return { kind: "split", plan: result.run.split }
  }
  if (result.run?.reviewerWait !== undefined) {
    return { kind: "reviewer-quota", wait: result.run.reviewerWait }
  }
  const questions = result.run?.openQuestions ?? []
  return Arr.isReadonlyArrayNonEmpty(questions)
    ? { kind: "park", questions, reason: result.run?.endReason ?? result.reason }
    : { kind: "close", outcome: "failed", reason: result.run?.endReason ?? result.reason, pr: result.run?.prLink ?? null, report: null }
}

interface PueueInterval {
  readonly start: string
  readonly end: string | null
}

const pueueIntervalOf = (status: PueueStatus): PueueInterval | null => {
  if ("Done" in status) {
    return { start: status.Done.start, end: status.Done.end }
  }
  if ("Running" in status) {
    return { start: status.Running.start, end: null }
  }
  if ("Paused" in status) {
    return { start: status.Paused.start, end: null }
  }
  return null
}

const startsWithin = (runStarted: string, interval: PueueInterval): boolean => {
  const runMs = Date.parse(runStarted)
  const startMs = Date.parse(interval.start)
  if (Number.isNaN(runMs) || Number.isNaN(startMs)) {
    return false
  }
  if (runMs < startMs) {
    return false
  }
  if (interval.end === null) {
    return true
  }
  const endMs = Date.parse(interval.end)
  if (Number.isNaN(endMs)) {
    return false
  }
  return runMs <= endMs
}

const assessHeld = (
  task: string,
  pueueTask: number,
  status: PueueStatus,
  run: RunSummary | null
): RunnerResult => {
  const held = { task, pueueTask, run }
  if ("Done" in status) {
    const { start, end, result } = status.Done
    const reason = failureReason(result)
    return reason === null
      ? { ...held, status: "succeeded", started: start, ended: end }
      : { ...held, status: "failed", started: start, ended: end, reason }
  }
  if ("Running" in status) {
    return { ...held, status: "running", started: status.Running.start }
  }
  if ("Paused" in status) {
    return { ...held, status: "paused", started: status.Paused.start }
  }
  return { ...held, status: "Stashed" in status ? "stashed" : "queued" }
}

const splitOf = (reason: string | null) => {
  if (reason === null || !reason.startsWith(splitReasonPrefix)) return null
  const parsed = readPlanDocument(reason.slice(splitReasonPrefix.length))
  return Result.isSuccess(parsed) && parsed.success.plan === "split" ? parsed.success : null
}

interface LiveFiles {
  readonly asking: typeof Asking.Type | null
  readonly failing: FailingMark | null
}

const toSummary = (run: RunRecord, openQuestions: ReadonlyArray<OpenQuestion>, report: string | null, live: LiveFiles): RunSummary => {
  const split = splitOf(run.endReason)
  return {
    id: run.id,
    status: run.status,
    prLink: run.prLink,
    endReason: run.endReason,
    openQuestions,
    ...(report === null ? {} : { report }),
    ...(live.asking === null ? {} : { asking: live.asking }),
    ...(live.failing === null ? {} : { failing: live.failing }),
    ...(split === null ? {} : { split })
  }
}

const withRunDatabase = <A, E>(home: string, use: (db: Database) => Effect.Effect<A, E, RunnerRequirements>): Effect.Effect<A, RunnerError, RunnerRequirements> =>
  Effect.acquireUseRelease(openDatabase(home), use, (db) => Effect.sync(() => db.close())).pipe(
    Effect.mapError((error) => error instanceof RunnerError ? error : new RunnerError({ detail: "cannot read the run history: " + formatHistoryError(error) }))
  )

const liveFilesOf = (run: RunRecord, home: string): Effect.Effect<LiveFiles, never, FileSystem.FileSystem> => {
  if (run.status !== "running") {
    return Effect.succeed({ asking: null, failing: null })
  }
  const asking = readJsonFileIfPresent(runDirFor(home, run.id) + "/" + askingFileName, Asking).pipe(Effect.catchTag("ConfigError", () => Effect.succeed(null)))
  const failing = readJsonFileIfPresent(runDirFor(home, run.id) + "/" + failingFileName, FailingMark).pipe(Effect.catchTag("ConfigError", () => Effect.succeed(null)))
  return Effect.all({ asking, failing })
}

export type ReviewerRoomCheck = (home: string, wait: typeof ReviewerWait.Type) => Effect.Effect<ProviderRoom, never, RunnerRequirements>

const readReviewerWait = (home: string, run: RunRecord, checkRoom: ReviewerRoomCheck | undefined) =>
  Effect.gen(function*() {
    if (run.status !== "failed") {
      return null
    }
    const wait = yield* readJsonFileIfPresent(runDirFor(home, run.id) + "/" + reviewerWaitFileName, ReviewerWait)
    return wait === null || checkRoom === undefined
      ? wait
      : { ...wait, room: yield* checkRoom(home, wait) }
  })

const readRun = (home: string, checkout: string, task: string, interval: PueueInterval | null, checkRoom: ReviewerRoomCheck | undefined): Effect.Effect<RunSummary | null, RunnerError, RunnerRequirements> =>
  Effect.gen(function*() {
    const project = yield* resolveProjectDir(checkout)
    return yield* withRunDatabase(home, (db) =>
      Effect.gen(function*() {
        const grouped = yield* Effect.forEach([taskBranch(task), parentBranch(task)], (branch) => runsForBranch(db, project, branch))
        const runs = grouped.flat().toSorted((left, right) => Date.parse(right.started) - Date.parse(left.started) || (right.id < left.id ? -1 : 1))
        const run = runs.find((candidate) => interval === null || startsWithin(candidate.started, interval)) ?? null
        if (run === null) {
          return null
        }
        const summary = toSummary(run, yield* openQuestionsForRun(db, run.id), yield* writtenReport(runDirFor(home, run.id)), yield* liveFilesOf(run, home))
        const reviewerWait = yield* readReviewerWait(home, run, checkRoom)
        const signInNeeded = run.status !== "failed" ? null
          : yield* readJsonFileIfPresent(runDirFor(home, run.id) + "/" + signInNeededFileName, AgentSignIn)
        return { ...summary, ...(reviewerWait === null ? {} : { reviewerWait }), ...(signInNeeded === null ? {} : { signInNeeded }) }
      })
    )
  })

const runLogAt = (home: string, runId: string): Effect.Effect<string | null, never, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const dir = runDirFor(home, runId)
    const names = yield* fs.readDirectory(dir).pipe(Effect.catchTag("PlatformError", () => Effect.succeed([] as ReadonlyArray<string>)))
    let latest: string | null = null
    for (const name of names) {
      if (name !== "agent.log" && !/^fix-.*\.log$/.test(name) && !/^review-\d+\.log$/.test(name) && !/^checks-.*\.txt$/.test(name)) {
        continue
      }
      const info = yield* fs.stat(dir + "/" + name).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(null)))
      const at = info === null ? null : Option.match(info.mtime, { onNone: () => null, onSome: (mtime) => mtime.toISOString() })
      if (at !== null && (latest === null || Date.parse(at) > Date.parse(latest))) {
        latest = at
      }
    }
    return latest
  })

const readStoppedRun = (home: string, task: string): Effect.Effect<RunSummary | null, RunnerError, RunnerRequirements> =>
  withRunDatabase(home, (db) =>
    Effect.gen(function*() {
      const latests = yield* Effect.forEach([taskBranch(task), parentBranch(task)], (branch) => latestRunForBranchName(db, branch))
      const latest = latests.filter((run): run is RunRecord => run !== null && run.status === "stopped").toSorted((left, right) => Date.parse(right.started) - Date.parse(left.started)).at(0) ?? null
      if (latest === null) {
        return null
      }
      return toSummary(latest, yield* openQuestionsForRun(db, latest.id), yield* writtenReport(runDirFor(home, latest.id)), { asking: null, failing: null })
    })
  )

export const readResult = (task: string, home: string, label?: string | null, checkRoom?: ReviewerRoomCheck): Effect.Effect<RunnerResult, RunnerError, RunnerRequirements> =>
  Effect.gen(function*() {
    const held = yield* readHeld(home, task, label)
    if (held === null) {
      const stopped = yield* readStoppedRun(home, task)
      return stopped === null
        ? { task, status: "unknown" } satisfies RunnerResult
        : { task, status: "unknown", run: stopped } satisfies RunnerResult
    }
    const status = yield* Schema.decodeUnknownEffect(PueueStatus)(held.status).pipe(
      Effect.mapError((error) => new RunnerError({ detail: "pueue reports a status orc cannot read for task " + held.id + ": " + error.message }))
    )
    const run = yield* readRun(home, held.path, task, pueueIntervalOf(status), checkRoom)
    const result = assessHeld(task, held.id, status, run)
    if (result.status !== "running" && result.status !== "paused") {
      return result
    }
    const runAt = run === null ? null : yield* runLogAt(home, run.id)
    const blocking = run?.asking !== undefined && hasBlockingQuestion(run.asking)
    return { ...result, status: blocking ? "paused" : result.status, outputAt: runAt ?? result.started }
  })

const ResultStdin = Schema.Struct({ label: LabelArg })

// The label travels on stdin like a queue or renew request, so a reach that joins its argv for a remote shell cannot split it.
export const readStdinLabel = (stdin: Effect.Effect<string, RunnerError>): Effect.Effect<string | null, RunnerError> =>
  stdin.pipe(
    Effect.flatMap((text) =>
      text.trim() === ""
        ? Effect.succeed(null)
        : decodeJson(text, ResultStdin, "the result request on stdin").pipe(Effect.map(({ label }) => label))
    )
  )

// ssh exits 255 for its own failure and passes the remote command's code on otherwise, so 255 says the machine was not reached.
const unreachedExit = 255

// Shorter than the beat's 30-second close read, so a machine that never answers ends as ssh's own 255 and not as a timeout.
const connectSeconds = 10

const boundedConnect = (command: Command): Command => {
  const [program, ...rest] = command
  return program.split("/").at(-1) === "ssh" ? [program, "-o", "ConnectTimeout=" + connectSeconds.toString(), ...rest] : command
}

export const readResultReaching = (command: Command, task: string, label?: string | null): Effect.Effect<RunnerResult, RunnerError | MachineUnreached, ChildProcessSpawner.ChildProcessSpawner> => {
  const stdin = label == null ? null : JSON.stringify({ label })
  return capture([...boundedConnect(command), "runner", "result", task, "--json", ...(stdin === null ? [] : ["--stdin-label"])], stdin).pipe(
    Effect.flatMap((result): Effect.Effect<typeof RunnerDocument.Type, RunnerError | MachineUnreached> => {
      if (result.exitCode === 0) {
        return decodeJson(result.stdout, RunnerDocument, command.join(" ") + " runner result")
      }
      const detail = command.join(" ") + " runner result exited " + result.exitCode + ": " + result.stderr.trim()
      return Effect.fail(result.exitCode === unreachedExit ? new MachineUnreached({ detail }) : new RunnerError({ detail }))
    }),
    Effect.map((document) => document.result)
  )
}

export const readResultThrough = (command: Command, task: string, label?: string | null): Effect.Effect<RunnerResult, RunnerError, ChildProcessSpawner.ChildProcessSpawner> =>
  readResultReaching(command, task, label).pipe(Effect.catchTag("MachineUnreached", (error) => refuse(error.detail)))

export const readRunResult = (id: string, home: string, label: string | null | undefined, machine: Machine, checkRoom?: ReviewerRoomCheck): Effect.Effect<RunnerResult, RunnerError, RunnerRequirements> => {
  const through = throughFor(machine)
  return through === null ? readResult(id, home, label, checkRoom) : readResultThrough(through, id, label)
}

export const killHeldThrough = (command: Command, task: string, label?: string | null): Effect.Effect<string, RunnerError, ChildProcessSpawner.ChildProcessSpawner> => {
  const stdin = label == null ? null : JSON.stringify({ label })
  return capture([...command, "runner", "kill", task, ...(stdin === null ? [] : ["--stdin-label"])], stdin).pipe(
    Effect.flatMap((result) => result.exitCode === 0 ? Effect.succeed(result.stdout.trim()) : refuse(command.join(" ") + " runner kill exited " + result.exitCode + ": " + result.stderr.trim()))
  )
}

export const runnerJson = (result: RunnerResult): typeof RunnerDocument.Type => ({ schema: RUNNER_JSON_SCHEMA, result })

const headLine = (result: RunnerResult): string => {
  switch (result.status) {
    case "unknown": {
      return result.task + ": no pueue task in group " + orcGroup + " holds it"
    }
    case "queued":
    case "stashed": {
      return result.task + ": " + result.status + " as pueue task " + result.pueueTask
    }
    case "running":
    case "paused": {
      return result.task + ": " + result.status + " as pueue task " + result.pueueTask + " since " + result.started +
        (result.outputAt === undefined ? "" : ", output last written " + result.outputAt)
    }
    case "succeeded": {
      return result.task + ": succeeded as pueue task " + result.pueueTask + ", " + result.started + " to " + result.ended
    }
    case "failed": {
      return result.task + ": failed as pueue task " + result.pueueTask + ", " + result.started + " to " + result.ended + ": " + result.reason
    }
  }
}

const runLine = (task: string, run: RunSummary | null): string =>
  run === null
    ? "orc holds no run on " + taskBranch(task) + " or " + parentBranch(task)
    : "orc run " + run.id + " " + run.status + (run.prLink === null ? "" : ", PR " + run.prLink) + (run.report === undefined ? "" : ", report " + run.report) +
      (run.endReason === null ? "" : ": " + run.endReason) +
      (run.asking === undefined || !hasBlockingQuestion(run.asking) ? "" : ", waiting until " + run.asking.until + " for the owner's answer to " + run.asking.questions.filter(isBlockingQuestion).map((question) => question.id).join(", ")) +
      (run.failing === undefined ? "" : ", " + failingText(run.failing) + " since " + run.failing.since)

export const formatResult = (result: RunnerResult): string =>
  result.status === "unknown" && result.run == null ? headLine(result) : [headLine(result), runLine(result.task, result.run ?? null)].join("\n")
