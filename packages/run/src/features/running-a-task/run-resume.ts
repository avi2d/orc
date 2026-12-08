import type { Database } from "bun:sqlite"
import { Effect, FileSystem, Option, Schema } from "effect"
import { defaultSandbox } from "../../shared/sandbox/index"
import { type SandboxKind } from "../../shared/sandbox/index"
import { checksRoundsForRun, fixesForRun, type StoredFix } from "../../entities/run-history/index"
import { historyFailure, sessionIdFromFile, type RunRecord } from "../../entities/run-history/index"
import { resumePriorRun, stepsForRun } from "../../entities/run-history/index"
import type { HistoryRun } from "./run-record"
import type { ResumePlan, WriterStep } from "./run-ops"
import { handoverFileName, inheritedHandoverFileName } from "../../entities/agent/index"
import { OrcRunError } from "../../shared/lib/index"
import { sentBackAnswersOf } from "./worker-question"
import { isNewHoldRelease } from "../../entities/review-gate/index"
import { readReviewWait } from "./review-wait"
import type { verifyRunBoundary } from "./run-boundary"

const refuse = (message: string): Effect.Effect<never, OrcRunError> => Effect.fail(new OrcRunError({ message }))

const checkedPriorRun = (db: Database, project: string, branch: string, expected: string | undefined) =>
  resumePriorRun(db, project, branch).pipe(
    Effect.mapError((cause) => historyFailure("read", cause)),
    Effect.flatMap((prior) => expected !== undefined && prior?.id !== expected
      ? refuse("orc: cannot resume " + expected + " on " + branch + ": " + (prior === null ? "no previous run is available" : "the latest resumable run is " + prior.id))
      : Effect.succeed(prior))
  )

export const resolveTaskFile = (
  db: Database,
  fs: FileSystem.FileSystem,
  branch: string,
  projectDir: string,
  supplied: string | null | undefined,
  expectedRun?: string
): Effect.Effect<string, OrcRunError> =>
  Effect.gen(function*() {
    const prior = yield* checkedPriorRun(db, projectDir, branch, expectedRun)
    if (supplied === undefined || supplied === null) {
      if (prior === null) {
        return yield* refuse("orc: no previous run for branch " + branch + ", so pass a task file")
      }
      return prior.taskFile
    }
    if (prior !== null) {
      yield* refuseOnChangedIntent(db, fs, branch, prior, supplied)
    }
    return supplied
  })

export const resolveSandboxKind = (
  db: Database,
  branch: string,
  projectDir: string,
  flag: SandboxKind | undefined
): Effect.Effect<SandboxKind, OrcRunError> =>
  Effect.gen(function*() {
    const prior = yield* resumePriorRun(db, projectDir, branch).pipe(Effect.mapError((cause) => historyFailure("read", cause)))
    const recorded = prior?.sandbox ?? null
    if (recorded === null) {
      return flag ?? defaultSandbox
    }
    if (flag !== undefined && flag !== recorded) {
      return yield* refuse("orc: branch " + branch + " started with --sandbox " + recorded + ", so resume refuses --sandbox " + flag + "; drop --sandbox to resume with " + recorded)
    }
    return recorded
  })

const refuseOnChangedIntent = (
  db: Database,
  fs: FileSystem.FileSystem,
  branch: string,
  prior: RunRecord,
  supplied: string
): Effect.Effect<void, OrcRunError> =>
  Effect.gen(function*() {
    const steps = yield* stepsForRun(db, prior.id).pipe(Effect.mapError((cause) => historyFailure("read", cause)))
    if (steps.length === 0) {
      return
    }
    const saved = yield* fs.readFileString(prior.taskFile).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(null)))
    const current = yield* fs.readFileString(supplied).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(null)))
    if (saved === null || current === null) {
      return yield* refuse("orc: the saved task for branch " + branch + " cannot be read, so resume refuses to reuse its progress with new intent")
    }
    if (saved !== current) {
      return yield* refuse("orc: the task file changed since branch " + branch + " recorded progress, so resume refuses new intent with old progress")
    }
  })

const sessionFilesIn = (run: HistoryRun, dir: string): Effect.Effect<ReadonlyArray<string>> =>
  run.fs.readDirectory(dir).pipe(
    Effect.map((names) => names.filter((name) => name.endsWith(".jsonl")).map((name) => run.path.join(dir, name))),
    Effect.catchTag("PlatformError", () => Effect.succeed([] as ReadonlyArray<string>))
  )

// A resumed run's session may sit one folder below its sessions folder, so both depths are read.
const latestSessionFile = (run: HistoryRun, dirs: ReadonlyArray<string>): Effect.Effect<string | null, OrcRunError> =>
  Effect.gen(function*() {
    const found: Array<{ readonly file: string; readonly mtime: number }> = []
    for (const dir of dirs) {
      const top = yield* run.fs.readDirectory(dir).pipe(Effect.catchTag("PlatformError", () => Effect.succeed([] as ReadonlyArray<string>)))
      const nested = yield* Effect.forEach(top, (sub) => sessionFilesIn(run, run.path.join(dir, sub)))
      for (const full of [...(yield* sessionFilesIn(run, dir)), ...nested.flat()]) {
        const info = yield* run.fs.stat(full).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(null)))
        found.push({ file: full, mtime: info === null ? 0 : Option.match(info.mtime, { onNone: () => 0, onSome: (at) => at.getTime() }) })
      }
    }
    if (found.length === 0) {
      return null
    }
    return [...found].sort((a, b) => b.mtime - a.mtime)[0]?.file ?? null
  })

interface PriorProgress {
  readonly priorId: string
  readonly priorWriter: WriterStep | undefined
  readonly implementPassed: boolean
  readonly checksComplete: boolean
  readonly implementSource: string | null
  readonly implementSessionId: string | null
  readonly implementAgent: { readonly agentFile: string | null; readonly model: string | null; readonly thinking: string | null }
  readonly fixSource: string | null
  readonly fixSessionId: string | null
  readonly fixRunning: boolean
  readonly storedFixes: ReadonlyArray<StoredFix>
}

const readPriorProgress = (db: Database, run: HistoryRun, prior: RunRecord): Effect.Effect<PriorProgress, OrcRunError> =>
  Effect.gen(function*() {
    const steps = yield* stepsForRun(db, prior.id).pipe(Effect.mapError((cause) => historyFailure("read", cause)))
    const lastWriter = steps.findLast((step) => step.name === "fix" || step.name === "implement")
    const priorWriter: WriterStep | undefined = lastWriter?.name === "fix" ? { name: "fix", attempt: lastWriter.attempt }
      : lastWriter?.name === "implement" ? { name: "implement", attempt: 1 } : undefined
    const implementSteps = steps.filter((step) => step.name === "implement")
    const implementPassed = implementSteps.some((step) => step.status === "passed")
    const lastChecks = steps.findLast((step) => step.name === "checks")
    const checksComplete = lastChecks?.status === "passed" || lastChecks?.status === "skipped"
    const implementFile = implementSteps.flatMap((step) => step.piSessionFile === null ? [] : [step.piSessionFile]).at(-1) ?? null
    const implementRow = implementSteps.at(-1) ?? null
    const implementAgent = { agentFile: implementRow?.agentFile ?? null, model: implementRow?.model ?? null, thinking: implementRow?.thinking ?? null }
    const interruptedImplement = implementSteps.some((step) => step.status === "running")
    const interruptedFix = steps.some((step) => step.name === "fix" && step.status === "running")
    const priorDir = run.path.join(run.path.dirname(run.runDir), prior.id)
    const liveFile = interruptedImplement || interruptedFix
      ? yield* latestSessionFile(run, [run.path.join(priorDir, "session", "agent", "sessions"), run.path.join(priorDir, "sessions")])
      : null
    const implementSource = interruptedImplement
      ? (liveFile ?? implementFile)
      : (implementFile ?? (yield* latestSessionFile(run, [run.path.join(priorDir, "sessions")])))
    const implementSessionId = sessionIdFromFile(implementSource)
    const storedFixes = implementPassed
      ? yield* fixesForRun(db, prior.id).pipe(Effect.mapError((cause) => historyFailure("read", cause)))
      : []
    const storedFixFile = storedFixes.flatMap((fix) => fix.sessionFile === null ? [] : [fix.sessionFile]).at(-1) ?? null
    const liveFixId = interruptedFix && liveFile !== null && sessionIdFromFile(liveFile) !== implementSessionId
      ? sessionIdFromFile(liveFile)
      : null
    const fixSource = liveFixId !== null ? liveFile : storedFixFile
    return { priorId: prior.id, priorWriter, implementPassed, checksComplete, implementSource, implementSessionId, implementAgent, fixSource, fixSessionId: liveFixId ?? sessionIdFromFile(storedFixFile), fixRunning: interruptedFix, storedFixes }
  })

const decodeJsonLine = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const pointLineAt = (line: string, cwd: string): string => {
  if (line === "") {
    return line
  }
  const parsed = decodeJsonLine(line)
  if (Option.isNone(parsed) || !isRecord(parsed.value)) {
    return line
  }
  const entry = parsed.value
  if (entry["type"] !== "session" || entry["cwd"] === cwd) {
    return line
  }
  return JSON.stringify({ ...entry, cwd })
}

const pointSessionAt = (text: string, cwd: string): string =>
  text.split("\n").map((line) => pointLineAt(line, cwd)).join("\n")

interface CarriedSession {
  readonly id: string
  readonly file: string
}

// Pi writes a session file only once it holds a message, so a recorded path may name a file that never existed.
const carrySession = (run: HistoryRun, source: string | null, sessionId: string | null): Effect.Effect<CarriedSession | null, OrcRunError> =>
  Effect.gen(function*() {
    if (source === null || sessionId === null) {
      return null
    }
    const carried = yield* run.fs.readFileString(source).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(null)))
    if (carried === null) {
      return null
    }
    const target = run.path.join(run.hostSessionsDir, source.slice(source.lastIndexOf("/") + 1))
    yield* run.fs.makeDirectory(run.path.dirname(target), { recursive: true }).pipe(
      Effect.andThen(() => run.fs.writeFileString(target, pointSessionAt(carried, run.worktreeDir))),
      Effect.mapError((cause) => historyFailure("carry the session in", cause))
    )
    return { id: sessionId, file: target }
  })

const retainedSessionIsSafe = (run: HistoryRun, priorDir: string, source: string | null, target: string | null): Effect.Effect<boolean> =>
  Effect.gen(function*() {
    if (source === null || !source.startsWith(run.path.join(priorDir, "session", "agent") + run.path.sep)) {
      return true
    }
    if (target === null) {
      return false
    }
    const original = yield* run.fs.readFileString(source).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(null)))
    const copy = yield* run.fs.readFileString(target).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(null)))
    return original !== null && copy === pointSessionAt(original, run.worktreeDir)
  })

interface FixCarry {
  readonly sessionId: string | null
  readonly sessionFile: string | null
  readonly running: boolean
  readonly storedFixes: ReadonlyArray<StoredFix>
}

const fixCarryOf = (run: HistoryRun, progress: PriorProgress, reset: boolean): Effect.Effect<FixCarry, OrcRunError> =>
  reset
    ? Effect.succeed({ sessionId: null, sessionFile: null, running: false, storedFixes: [] })
    : carrySession(run, progress.fixSource, progress.fixSessionId).pipe(Effect.map((carried) => ({
      sessionId: carried?.id ?? null,
      sessionFile: carried?.file ?? null,
      running: progress.fixRunning,
      storedFixes: progress.storedFixes
    })))

const inheritedCompletion = (
  db: Database,
  run: HistoryRun,
  priorId: string,
  storedFixes: ReadonlyArray<StoredFix>
): Effect.Effect<Pick<ResumePlan, "inheritedRounds" | "inheritedFixes">, OrcRunError> =>
  Effect.gen(function*() {
    const storedRounds = yield* checksRoundsForRun(db, priorId).pipe(Effect.mapError((cause) => historyFailure("read", cause)))
    return {
      inheritedRounds: storedRounds.filter((round) => round.file !== "").map((round) => ({
        round: round.round,
        file: round.file,
        started: round.started,
        ended: round.ended,
        passed: round.passed,
        failed: round.checks.filter((check) => !check.passed).map((check) => check.name),
        checks: [...round.checks],
        refusals: [...round.refusals]
      })),
      inheritedFixes: storedFixes.filter((fix) => fix.evidenceIn !== "").map((fix) => ({
        attempt: fix.attempt,
        status: fix.status === "passed" ? "passed" as const : "failed" as const,
        started: fix.started,
        ended: fix.ended,
        agentFile: fix.agentFile ?? run.fixer.path,
        sessionFile: fix.sessionFile,
        model: fix.model,
        thinking: fix.thinking,
        evidenceIn: fix.evidenceIn,
        commits: fix.commits,
        tokens: fix.inputTokens === null || fix.outputTokens === null ? null : { input: fix.inputTokens, output: fix.outputTokens }
      }))
    }
  })

const readNote = (run: HistoryRun, file: string): Effect.Effect<string | null, OrcRunError> =>
  run.fs.readFileString(file).pipe(
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed<string | null>(null)),
    Effect.mapError((cause) => historyFailure("read", cause))
  )

const forwardHandover = (run: HistoryRun, priorDir: string) =>
  Effect.gen(function*() {
    const own = yield* readNote(run, run.path.join(priorDir, handoverFileName))
    const forwarded = own === null ? yield* readNote(run, run.path.join(priorDir, inheritedHandoverFileName)) : null
    const handover = own ?? forwarded
    if (handover !== null) {
      yield* run.fs.writeFileString(run.path.join(run.runDir, inheritedHandoverFileName), handover).pipe(
        Effect.mapError((cause) => historyFailure("forward the handover note in", cause))
      )
    }
    return { own, forwarded, handover }
  })

const reviewWaitOf = (
  reviewWait: ResumePlan["reviewWait"] | null,
  replaysSendBack: boolean
): Pick<ResumePlan, "reviewWait"> => {
  if (reviewWait === null || reviewWait === undefined) {
    return {}
  }
  return { reviewWait: replaysSendBack ? { ...reviewWait, sentPerRound: [], askUserFindings: [] } : reviewWait }
}

type VerifiedBoundary = Effect.Success<ReturnType<typeof verifyRunBoundary>>

const stepWithoutSession = (boundary: VerifiedBoundary | undefined, skipImplement: boolean, carriedImplement: { readonly file: string } | null, fixCarry: FixCarry): { readonly name: string; readonly attempt: number } | null =>
  boundary?.changes != null && ((!skipImplement && carriedImplement === null) || (boundary.step.name === "fix" && fixCarry.sessionFile === null))
    ? boundary.step
    : null

const checksStillHold = (boundary: VerifiedBoundary | undefined, lastChecks: { readonly started: string } | undefined, fixes: ReadonlyArray<{ readonly ended: string }>): boolean =>
  boundary == null || (boundary.step.name !== "rebase" && lastChecks !== undefined && fixes.every((fix) => fix.ended < lastChecks.started))

export const buildResumePlan = (db: Database, run: HistoryRun, boundary?: VerifiedBoundary): Effect.Effect<ResumePlan, OrcRunError> =>
  Effect.gen(function*() {
    const answers = run.answers ?? []
    const empty: ResumePlan = { implementSessionId: null, implementSessionFile: null, inheritedImplement: null, skipImplement: false, skipChecks: false, answers, inheritedRounds: [], inheritedFixes: [], fixSessionId: null, fixSessionFile: null, fixRunning: false, handover: null, priorDir: null, cleanupPriorDir: null }
    const prior = yield* checkedPriorRun(db, run.projectDir, run.branch, run.resumeRun)
    if (prior === null || prior.id === run.runId) {
      return empty
    }
    const progress = yield* readPriorProgress(db, run, prior)
    const priorDir = run.path.join(run.path.dirname(run.runDir), prior.id)
    const reviewWait = yield* readReviewWait(run, priorDir)
    const { own, forwarded, handover } = yield* forwardHandover(run, priorDir)
    const fresh = !progress.implementPassed && (own !== null || (forwarded !== null && progress.implementSessionId === null))
    const carriedImplement = fresh ? null : yield* carrySession(run, progress.implementSource, progress.implementSessionId)
    const appliedSendBackIds = new Set(reviewWait?.appliedSendBackIds)
    const pendingAnswers = answers.filter(({ question }) => !appliedSendBackIds.has(question))
    const replaysSendBack = sentBackAnswersOf(pendingAnswers).length > 0
    const fixCarry = yield* fixCarryOf(run, progress, replaysSendBack || isNewHoldRelease(pendingAnswers))
    const skipImplement = progress.implementPassed && !replaysSendBack
    const stranded = stepWithoutSession(boundary, skipImplement, carriedImplement, fixCarry)
    if (stranded !== null) {
      return yield* refuse("orc: cannot resume " + prior.id + ": " + stranded.name + " step " + stranded.attempt.toString() + " left uncommitted changes but its session cannot be carried")
    }
    const inherited = skipImplement
      ? yield* inheritedCompletion(db, run, progress.priorId, fixCarry.storedFixes)
      : { inheritedRounds: [], inheritedFixes: [] }
    const lastChecks = inherited.inheritedRounds.at(-1)
    const skipChecks = skipImplement && progress.checksComplete && checksStillHold(boundary, lastChecks, inherited.inheritedFixes)
    const implementSafe = yield* retainedSessionIsSafe(run, priorDir, progress.implementSource, carriedImplement?.file ?? null)
    const fixSafe = yield* retainedSessionIsSafe(run, priorDir, progress.fixSource, fixCarry.sessionFile)
    return {
      ...(progress.priorWriter === undefined ? {} : { priorWriter: progress.priorWriter }),
      implementSessionId: carriedImplement?.id ?? null,
      implementSessionFile: carriedImplement?.file ?? null,
      inheritedImplement: skipImplement ? progress.implementAgent : null,
      skipImplement,
      skipChecks,
      answers: pendingAnswers,
      inheritedRounds: inherited.inheritedRounds,
      inheritedFixes: inherited.inheritedFixes,
      fixSessionId: fixCarry.sessionId,
      fixSessionFile: fixCarry.sessionFile,
      fixRunning: fixCarry.running,
      handover,
      priorDir,
      ...reviewWaitOf(reviewWait, replaysSendBack),
      cleanupPriorDir: implementSafe && fixSafe ? priorDir : null
    }
  })
