import { Console, Effect, FileSystem, Option, Path, type Scope } from "effect"
import { ChildProcessSpawner } from "effect/process"
import type { Database } from "bun:sqlite"
import { homedir } from "node:os"
import type { PiThinkingLevel } from "../../entities/agent/index"
import { answerWaitFromEnv } from "../../entities/review-gate/index"
import { claimExecutorRun, executorLaunchEnv } from "../../entities/executor/index"
import { hostGitShim } from "../../shared/sandbox/index"
import type { SandboxKind } from "../../shared/sandbox/index"
import { defaultToolchainResolver, type ToolchainResolver, withInstallFolders, within } from "../../shared/sandbox/index"
import { type Checkout, openCheckout, parseRefuseMarkers } from "../../entities/task-copy/index"
import { formatRefresh, refreshCheckout } from "../../entities/task-copy/index"
import { OrcRunError, withRunActivity } from "../../shared/lib/index"
import { firstImplementerForBranch, historyFailure, markRunStopped, openDatabase, openQuestionsForRun, orcHomeDir, resumePriorRun, runById, stoppedEndReason, updateStep } from "../../entities/run-history/index"
import { stepsForRun } from "../../entities/run-history/index"
import { buildResumePlan, resolveSandboxKind, resolveTaskFile } from "./run-resume"
import { deliveryCheckpoints, finishRun, recordChecksDone, recordChecksStart, recordFixDone, recordFixStart, recordHandoverEvidence, recordImplementDone, recordOpenAsks, recordOpenQuestion, recordImplementStart, recordResumePublish, recordStepSession } from "./history-write"
import { failedReport, writeEvidence, writeHandover, writeReport, type HistoryRun, type OrcRunCommit, type OrcRunReport } from "./run-record"
import { longSessionWarning, type LongSessionCounts } from "../../entities/agent/index"
import { runFull } from "./run-loop"
import { claimedMachineName } from "./run-place"
import type { AgentStep, ReviewTurns, RunCheckpoints, SandboxOps } from "./run-ops"
import { type ReportOutcome, type ReportRun, runReport } from "./report-run"
import { runDirFor, type ReportKind } from "../../entities/backlog/index"
import type { QuestionAnswer } from "../../entities/review-gate/index"
import { isRunId, newRunId } from "../../shared/lib/index"
import { dropEndedPiAgentDir, dropResumedPiAgentDir, reviewerAgentDirOf, runInstructions, type RunTaskInput } from "./run-folders"
import { prepareAgents } from "./run-prepare"
import { fixedReviewers, mapReviewers, subprocessDeliverer } from "./run-deliverer"
import { defaultDelivery, type RoomReading, type RunDelivery } from "../../shared/config/index"
import { closeTaskCopy, openTaskCopy, writeAgentGitConfig } from "../../entities/task-copy/index"
import { ensureHeavyQueue, readHeavySettings } from "../../entities/heavy-queue/index"
import { ciOnlyBashFile, runStepPath } from "../../entities/heavy-queue/index"
import { agentGitConfig, agentOps, installCopy, openAgentExec } from "./run-exec"
import { askSetupFor, type PiPacing } from "../../entities/agent/index"
import { branchRunLock, claimBranchHome, runBoundaries, runInputs, verifyRunBoundary, withRunClaim } from "./run-boundary"

export type { SandboxOps }

export interface OrcRunRequest {
  readonly cwd: string
  readonly taskFile: string | null | undefined
  readonly delivery?: RunDelivery | undefined
  readonly branch?: string | undefined
  readonly sandbox?: SandboxKind | undefined
  readonly tokenFile?: string | undefined
  readonly provider?: string | undefined
  readonly account?: string | undefined
  readonly implementerModel?: string | undefined
  readonly fixerModel?: string | undefined
  readonly implementerThinking?: PiThinkingLevel | undefined
  readonly fixerThinking?: PiThinkingLevel | undefined
  readonly instructions?: string | undefined
  readonly answers?: ReadonlyArray<QuestionAnswer> | undefined
  readonly homeDir?: string | undefined
  readonly runId?: string | undefined
  readonly resumeRun?: string | undefined
  readonly rebase?: HistoryRun["rebase"] | undefined
  readonly agentsDir?: string | undefined
}

export interface AgentStepRequest extends OrcRunRequest {
  readonly readReviewerRoom: (orcHome: string) => Effect.Effect<RoomReading, never, FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner>
}

const refuse = (message: string): Effect.Effect<never, OrcRunError> => Effect.fail(new OrcRunError({ message }))

// The sandbox reads each folder whole, so a folder holding HOME would hand it the operator's credentials.
export const toolchainFromEnv = (value: string | undefined, home: string): Effect.Effect<ToolchainResolver, OrcRunError> =>
  Effect.gen(function*() {
    const entries = (value ?? "").split(":").map((entry) => entry.trim()).filter((entry) => entry !== "")
    const folders: Array<string> = []
    for (const entry of entries) {
      const folder = entry.replace(/\/+$/, "")
      if (!entry.startsWith("/")) {
        return yield* refuse("orc: ORC_TOOLCHAIN_DIRS names " + entry + ", which is not an absolute path")
      }
      if (folder === "" || within(folder, home)) {
        return yield* refuse("orc: ORC_TOOLCHAIN_DIRS names " + entry + ", which holds HOME, and the sandbox reads each named folder whole")
      }
      folders.push(folder)
    }
    return withInstallFolders(defaultToolchainResolver(home), folders)
  })

const defaultIdleTimeoutSeconds = 45 * 60

export const idleTimeoutFromEnv = (value: string | undefined): Effect.Effect<number, OrcRunError> => {
  const text = (value ?? "").trim()
  if (text === "") {
    return Effect.succeed(defaultIdleTimeoutSeconds)
  }
  return /^[1-9]\d*$/.test(text)
    ? Effect.succeed(Number(text))
    : refuse("orc: ORC_IDLE_TIMEOUT_SECONDS is " + text + ", which is not a whole number of seconds above zero")
}


const openHostGit = (fs: FileSystem.FileSystem, path: Path.Path): Effect.Effect<string, OrcRunError, Scope.Scope> => {
  const realGit = Bun.which("git")
  return realGit === null
    ? refuse("orc: git is not on the host PATH")
    : hostGitShim(fs, path, realGit).pipe(
      Effect.mapError((cause) => new OrcRunError({ message: "orc: cannot write the host git shim: " + String(cause) }))
    )
}

interface RunStart {
  readonly taskInput: RunTaskInput
  readonly sandbox: SandboxKind
}

const readRunStart = (
  fs: FileSystem.FileSystem,
  home: string,
  checkout: Checkout,
  request: OrcRunRequest,
  input: { readonly text: string } | null
): Effect.Effect<RunStart, OrcRunError, FileSystem.FileSystem | Path.Path> =>
  Effect.acquireUseRelease(
    openDatabase(home).pipe(Effect.mapError((cause) => historyFailure("open", cause))),
    (db) =>
      Effect.all({
        taskInput: input === null ? resolveTaskFile(db, fs, checkout.branch, checkout.projectDir, request.taskFile, request.resumeRun) : Effect.succeed(input),
        sandbox: resolveSandboxKind(db, checkout.branch, checkout.projectDir, request.sandbox)
      }),
    (db) => Effect.sync(() => db.close())
  )

interface OpenedRun {
  readonly fs: FileSystem.FileSystem
  readonly path: Path.Path
  readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"]
  readonly home: string
  readonly runId: string
  readonly git: string
  readonly checkout: Checkout
  readonly runDir: string
  readonly taskInput: RunTaskInput
  readonly instructionsFile: string | null
  readonly sandboxKind: SandboxKind
  readonly machine: string | null
}

const runLocation = (request: OrcRunRequest) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const home = orcHomeDir(request.homeDir ?? Bun.env.ORC_HOME)
    const launch = yield* claimExecutorRun(Bun.env[executorLaunchEnv], home, request)
    const runId = launch?.id ?? request.runId ?? newRunId()
    if (!isRunId(runId) || runId === "." || runId === "..") return yield* refuse("orc: invalid run ID")
    const git = yield* openHostGit(fs, path)
    const checkout = yield* openCheckout(fs, path, spawner, git, request.cwd, request.branch, runId, parseRefuseMarkers(Bun.env.ORC_REFUSE_MARKERS))
    return { fs, path, spawner, home, runId, git, checkout, launch }
  })

type RunLocation = Effect.Success<ReturnType<typeof runLocation>>

const openRun = (location: RunLocation, request: OrcRunRequest): Effect.Effect<OpenedRun, OrcRunError, FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function*() {
    const { fs, path, home, runId, checkout } = location
    const heavySettings = yield* readHeavySettings(home).pipe(Effect.mapError((cause) => new OrcRunError({ message: "orc: cannot read " + cause.detail })))
    yield* ensureHeavyQueue(home, heavySettings).pipe(Effect.mapError((cause) => new OrcRunError({ message: "orc: the heavy queue failed to start: " + cause.detail })))
    const instructionsFile = yield* runInstructions(fs, path, request.cwd, request.instructions)
    const runDir = runDirFor(home, runId)
    const { taskInput, sandbox: sandboxKind } = yield* readRunStart(fs, home, checkout, request, location.launch === null ? null : { text: location.launch.body })
    const machine = claimedMachineName(Bun.env)
    return { ...location, runDir, taskInput, instructionsFile, sandboxKind, machine }
  })

const withHistoryDb = <A, R>(home: string, use: (db: Database) => Effect.Effect<A, OrcRunError, R>) =>
  Effect.acquireUseRelease(
    openDatabase(home).pipe(Effect.mapError((cause) => historyFailure("open", cause))),
    use,
    (db) => Effect.sync(() => db.close())
  )

const unusedRunId = (db: Database, runId: string) =>
  runById(db, runId).pipe(
    Effect.mapError((cause) => historyFailure("read the attempt in", cause)),
    Effect.flatMap((used) => used === null ? Effect.void : refuse("orc: attempt " + runId + " already has a run record; resume with a new run ID"))
  )

const branchImplementerOf = (opened: OpenedRun) =>
  Effect.acquireUseRelease(
    openDatabase(opened.home).pipe(Effect.mapError((cause) => historyFailure("open", cause))),
    (db) => firstImplementerForBranch(db, opened.checkout.projectDir, opened.checkout.branch).pipe(Effect.mapError((cause) => historyFailure("read the branch implementer in", cause))),
    (db) => Effect.sync(() => db.close())
  )

const prepareRunAgents = (opened: OpenedRun, request: OrcRunRequest, delivery?: RunDelivery) =>
  Effect.flatMap(delivery === undefined ? Effect.succeed(null) : branchImplementerOf(opened), (branchImplementer) => prepareAgents(
    opened.fs, opened.path, opened.spawner, opened.checkout, opened.home, opened.runDir, opened.taskInput, opened.instructionsFile, request.agentsDir, opened.sandboxKind, delivery,
    { tokenFile: request.tokenFile, provider: request.provider, implementerModel: request.implementerModel, fixerModel: request.fixerModel, implementerThinking: request.implementerThinking, fixerThinking: request.fixerThinking },
    branchImplementer
  ))

const piPacing = (idleTimeoutSeconds: number): PiPacing => ({ tickMillis: 60_000, idleMillis: idleTimeoutSeconds * 1000 })

// A report run starts Pi on the host in its run folder, outside any task copy, so a nono run would go unsandboxed without saying so.
const runClaimedReportStep = (db: Database, location: RunLocation, request: OrcRunRequest, kind: ReportKind) =>
  Effect.gen(function*() {
    const toolchain = yield* toolchainFromEnv(Bun.env.ORC_TOOLCHAIN_DIRS, homedir())
    const idleTimeoutSeconds = yield* idleTimeoutFromEnv(Bun.env.ORC_IDLE_TIMEOUT_SECONDS)
    const answerWaitSeconds = yield* answerWaitFromEnv(Bun.env.ORC_ANSWER_WAIT_SECONDS)
    const opened = yield* openRun(location, request)
    yield* Console.log(formatRefresh(opened.checkout.projectDir, yield* refreshCheckout(opened.checkout.projectDir)))
    if (opened.sandboxKind !== "none") {
      return yield* refuse("orc: a " + kind + " run starts Pi on the host in its run folder, so it takes --sandbox none and refuses --sandbox " + opened.sandboxKind)
    }
    const { folders, agent, plan } = yield* prepareRunAgents(opened, request)
    const exec = yield* openAgentExec(plan, folders, folders.runDir, toolchain, { ...Bun.env, PATH: runStepPath(opened.home, Bun.env.PATH ?? ""), BASH_ENV: ciOnlyBashFile(opened.home) })
    const run: ReportRun = {
      kind, runId: opened.runId, runDir: folders.runDir, projectDir: opened.checkout.projectDir, branch: opened.checkout.branch, machine: opened.machine, account: request.account, sandbox: opened.sandboxKind,
      taskPath: folders.taskPath, instructions: folders.instructionsPath, hostSessionsDir: folders.hostSessionsDir, agent, started: new Date().toISOString(),
      exec, pacing: piPacing(idleTimeoutSeconds), answerWaitSeconds, asks: askSetupFor(folders.runDir, folders.piSessionDir, answerWaitSeconds, [])
    }
    return yield* runReport(db, run)
  })

const removeUnpublishedRunDir = (db: Database, location: RunLocation) =>
  Effect.gen(function*() {
    const published = yield* runById(db, location.runId).pipe(Effect.mapError((cause) => historyFailure("read the attempt in", cause)))
    if (published !== null) return
    yield* location.fs.remove(runDirFor(location.home, location.runId), { recursive: true, force: true }).pipe(
      Effect.mapError((cause) => new OrcRunError({ message: "orc: cannot remove the unpublished attempt folder: " + cause.message }))
    )
  }).pipe(Effect.catch((error) => Console.error(error.message)))

const lockAttempt = <A, R>(location: RunLocation, use: (db: Database) => Effect.Effect<A, OrcRunError, R>) =>
  withRunClaim(location.path.join(location.home, ".attempt-" + location.runId + ".lock"), "attempt " + location.runId,
    withHistoryDb(location.home, (db) => unusedRunId(db, location.runId).pipe(
      Effect.andThen(() => use(db).pipe(Effect.ensuring(removeUnpublishedRunDir(db, location))))
    )))

const runReportStepUnlocked = (request: OrcRunRequest, kind: ReportKind) =>
  Effect.scoped(Effect.gen(function*() {
    const location = yield* runLocation(request)
    return yield* lockAttempt(location, (db) => runClaimedReportStep(db, location, request, kind))
  }))

const runClaimedAgentStep = (db: Database, location: RunLocation, request: AgentStepRequest) =>
  Effect.scoped(Effect.gen(function*() {
    const hostPath = Bun.env.PATH
    const toolchain = yield* toolchainFromEnv(Bun.env.ORC_TOOLCHAIN_DIRS, homedir())
    const idleTimeoutSeconds = yield* idleTimeoutFromEnv(Bun.env.ORC_IDLE_TIMEOUT_SECONDS)
    const answerWaitSeconds = yield* answerWaitFromEnv(Bun.env.ORC_ANSWER_WAIT_SECONDS)
    const opened = yield* openRun(location, request)
    const { fs, path, spawner, home, runId, git, checkout, sandboxKind } = opened
    const prior = yield* resumePriorRun(db, checkout.projectDir, checkout.branch).pipe(Effect.mapError((cause) => historyFailure("read the previous run in", cause)))
    const inputs = yield* runInputs(fs, opened.taskInput, opened.instructionsFile)
    const priorBoundary = yield* verifyRunBoundary(db, { ...checkout, spawner, fs, path }, prior, inputs)
    yield* Console.log(formatRefresh(checkout.projectDir, yield* refreshCheckout(checkout.projectDir)))
    const { folders, agent, fixer, reviewer, plan, planReviewer, maxFixRounds } = yield* prepareRunAgents(opened, request, request.delivery ?? defaultDelivery)
    if (reviewer === null) return yield* refuse("orc: a ship run needs a reviewer")
    const started = new Date().toISOString()
    const copy = yield* Effect.acquireRelease(
      openTaskCopy(fs, path, spawner, git, checkout, home),
      (openedCopy) => Effect.gen(function*() {
        if (prior !== null) return
        const published = yield* runById(db, runId).pipe(Effect.mapError((cause) => historyFailure("read the attempt in", cause)))
        if (published === null) yield* closeTaskCopy(spawner, git, checkout.projectDir, openedCopy)
      }).pipe(Effect.catch((error) => Console.log(error.message)))
    )
    yield* writeAgentGitConfig(spawner, git, Bun.which("git") ?? "git", checkout.projectDir, copy.dir, agentGitConfig(folders))
    const agentEnv = { ...Bun.env, PATH: runStepPath(home, Bun.env.PATH ?? ""), BASH_ENV: ciOnlyBashFile(home) }
    const exec = yield* openAgentExec(plan, folders, copy.dir, toolchain, agentEnv)
    const priorOpen = request.resumeRun === undefined ? [] : yield* openQuestionsForRun(db, request.resumeRun).pipe(Effect.mapError((cause) => historyFailure("read the prior run in", cause)))
    const asks = askSetupFor(folders.runDir, folders.piSessionDir, answerWaitSeconds, request.answers ?? [], priorOpen)
    const ops = agentOps({ spawner, fs, path, git }, exec, folders, piPacing(idleTimeoutSeconds), asks)
    const services = yield* Effect.context<FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner | Scope.Scope>()
    const reviewers: ReviewTurns = reviewer.kind === "fixed" ? fixedReviewers(reviewer.reviewer) : mapReviewers({
      map: reviewer.map,
      reviewer: reviewer.reviewer,
      readRoom: request.readReviewerRoom(home).pipe(Effect.map(reviewer.roomOf), Effect.provideContext(services)),
      openReviewer: (model, position) => {
        const reviewerFolders = { ...folders, piAgentDir: reviewerAgentDirOf(path, folders.runDir, position) }
        return planReviewer(model, reviewerFolders.piAgentDir).pipe(
          Effect.flatMap((reviewerPlan) => openAgentExec(reviewerPlan, reviewerFolders, copy.dir, toolchain, agentEnv)),
          Effect.map((reviewerExec) => agentOps({ spawner, fs, path, git }, reviewerExec, reviewerFolders, piPacing(idleTimeoutSeconds), asks).runAgent),
          Effect.provideContext(services)
        )
      }
    })
    const history: HistoryRun = {
      fs, path, spawner, git: checkout.git, projectDir: checkout.projectDir, runId, asks,
      runDir: folders.runDir, piSessionDir: folders.piSessionDir, hostSessionsDir: folders.hostSessionsDir,
      taskPath: folders.taskPath, instructions: folders.instructionsPath, agent, fixer, branch: checkout.branch, sandbox: sandboxKind, started,
      worktreeDir: copy.dir,
      machine: opened.machine,
      account: request.account,
      delivery: subprocessDeliverer({ spawner, git: checkout.git, pathEnv: hostPath ?? "", worktreeDir: copy.dir, branch: checkout.branch, maxFixRounds }, request.delivery ?? defaultDelivery, reviewers),
      answers: request.answers ?? [],
      resumeRun: request.resumeRun,
      rebase: request.rebase,
      answerWaitSeconds
    }
    const boundaries = runBoundaries(db, history, inputs)
    const prepare = installCopy(spawner, fs, path, exec, path.join(folders.runDir, "prepare.log"))
    const report = yield* runWithHistory(db, history, ops, { boundaries, prepare: boundaries.prepare(prepare, priorBoundary), priorBoundary })
    if (yield* boundaries.canClose) {
      yield* closeTaskCopy(spawner, git, checkout.projectDir, copy).pipe(Effect.catch((error) => Console.log(error.message)))
    }
    return report
  }))

const runAgentStepUnlocked = (request: AgentStepRequest) =>
  Effect.scoped(Effect.gen(function*() {
    const location = yield* runLocation(request)
    const { checkout, spawner, path } = location
    const branchLock = yield* branchRunLock({ ...checkout, spawner }, path)
    return yield* lockAttempt(location, (db) => withRunClaim(branchLock, "branch " + checkout.branch,
      claimBranchHome({ ...checkout, spawner }, location.fs, branchLock, location.home).pipe(Effect.andThen(runClaimedAgentStep(db, location, request)))))
  }))

const duringRun = <A, R>(request: OrcRunRequest, run: Effect.Effect<A, OrcRunError, R>) =>
  withRunActivity(orcHomeDir(request.homeDir ?? Bun.env.ORC_HOME), "shared", run).pipe(
    Effect.catchTag("PlatformError", (error) => refuse("orc: cannot lock the run history: " + error.message)),
    Effect.flatMap(Option.match({
      onNone: () => refuse("orc: run cleanup is in progress; start the run after cleanup finishes"),
      onSome: Effect.succeed
    }))
  )

export const runReportStep = (request: OrcRunRequest, kind: ReportKind): Effect.Effect<ReportOutcome, OrcRunError, FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner> =>
  duringRun(request, runReportStepUnlocked(request, kind))

export const runAgentStep = (request: AgentStepRequest): Effect.Effect<OrcRunReport, OrcRunError, FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner> =>
  duringRun(request, runAgentStepUnlocked(request))

interface RunEnd {
  readonly report: OrcRunReport
  readonly stopped: string | null
}

interface DurableRun {
  readonly boundaries: ReturnType<typeof runBoundaries>
  readonly prepare: Effect.Effect<void, OrcRunError>
  readonly priorBoundary: Effect.Success<ReturnType<typeof verifyRunBoundary>>
}

export const runWithHistory = (db: Database, run: HistoryRun, ops: SandboxOps, durable?: DurableRun): Effect.Effect<OrcRunReport, OrcRunError> =>
  Effect.gen(function*() {
    const resume = yield* buildResumePlan(db, run, durable?.priorBoundary)
    const initialBoundary = durable === undefined ? undefined : yield* durable.boundaries.initial(durable.priorBoundary)
    yield* recordResumePublish(db, run, resume, initialBoundary)
    let implementLong: { readonly counts: LongSessionCounts; readonly commits: Array<OrcRunCommit>; readonly sessionFile: string | null } | null = null
    let lastStep: AgentStep = { name: "implement", attempt: 1 }
    const boundary = (name: Parameters<ReturnType<typeof runBoundaries>["start"]>[0]["name"], attempt = 1) => ({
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
        lastStep = { name: "implement", attempt: 1 }
        return boundary("implement").start.pipe(Effect.andThen(recordImplementStart(db, run, started, resume.implementSessionFile ?? undefined)))
      },
      implementSession: (file) => recordStepSession(db, run.runId, "implement", 1, file),
      implementDone: (outcome, started, ended) => Effect.gen(function*() {
        yield* recordImplementDone(db, run, { agentPath: run.agent.path, sessionFile: outcome.sessionFile, tokens: outcome.tokens, commits: outcome.commits, sessionSize: outcome.sessionSize, implementPassed: outcome.completed }, started, ended)
        yield* boundary("implement").done
        if (outcome.sessionSize !== null && longSessionWarning(outcome.sessionSize) !== null) {
          implementLong = { counts: outcome.sessionSize, commits: [...outcome.commits], sessionFile: outcome.sessionFile }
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
        lastStep = { name: "fix", attempt }
        return boundary("fix", attempt).start.pipe(Effect.andThen(recordFixStart(db, run.runId, attempt, run.fixer, started, attempt === 1 || attempt <= resume.inheritedFixes.length ? resume.fixSessionFile ?? undefined : undefined)))
      },
      fixSession: (attempt, file) => recordStepSession(db, run.runId, "fix", attempt, file),
      fixDone: (fix) => recordFixDone(db, run.runId, fix).pipe(Effect.andThen(boundary("fix", fix.attempt).done)),
      questionAsked: (step, question) => recordOpenQuestion(db, run.runId, step, question)
    }
    const endFailed = (reason: string) =>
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
        const failed = implementLong === null ? baseFailed : { ...baseFailed, sessionSize: implementLong.counts, commits: implementLong.commits, sessionFile: implementLong.sessionFile }
        yield* writeEvidence(run, failed).pipe(Effect.catchTag("OrcRunError", () => Effect.succeed(undefined)))
        yield* writeReport(run, failed).pipe(Effect.catchTag("OrcRunError", () => Effect.succeed(undefined)))
        yield* finishRun(db, run, failed, new Date().toISOString()).pipe(Effect.catchTag("OrcRunError", () => Effect.succeed(undefined)))
        return failed
      })
    const ended = yield* (durable?.prepare ?? Effect.void).pipe(
      Effect.andThen(runFull(run, ops, resume, checkpoints)),
      Effect.map((report): RunEnd => ({ report, stopped: null })),
      Effect.catchTags({
        OrcRunError: (error) => endFailed(error.message).pipe(Effect.map((report): RunEnd => ({ report, stopped: null }))),
        RunStopped: (stopped) => endFailed(stopped.reason).pipe(Effect.map((report): RunEnd => ({ report, stopped: stopped.reason })))
      }),
      Effect.onInterrupt(() => markRunStopped(db, run.runId, new Date().toISOString(), stoppedEndReason))
    )
    yield* recordOpenAsks(checkpoints.questionAsked, run.asks, lastStep, []).pipe(Effect.catchTag("OrcRunError", () => Effect.succeed(undefined)))
    const report = ended.report
    yield* writeEvidence(run, report)
    yield* writeReport(run, report)
    const handover = yield* writeHandover(run, report)
    if (handover !== null) {
      yield* recordHandoverEvidence(db, run.runId, handover).pipe(Effect.catchTag("OrcRunError", () => Effect.succeed(undefined)))
    }
    yield* finishRun(db, run, report, new Date().toISOString())
    if (ended.stopped !== null) {
      yield* markRunStopped(db, run.runId, new Date().toISOString(), ended.stopped)
    } else if (durable === undefined || (yield* durable.boundaries.canClose)) {
      yield* dropEndedPiAgentDir(db, run, report)
      yield* dropResumedPiAgentDir(db, run, resume.cleanupPriorDir)
    }
    return report
  })
