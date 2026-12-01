import { DateTime, Duration, Effect, Exit, FileSystem, Option, type Path, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { backlogPaths, type BacklogError, claimUnheld, ensureBacklog, listTasks, taskPr, publishClosed, readActiveTasks, type Claim, type DeciderOwns, type TaskFileError, type TaskRecord, runLabel } from "../../entities/backlog/index"
import { type ConfigError, type DispatchConfig, deliveryFor, isYolo, type Machine, type Project, readDispatchConfig, readProjects } from "../../shared/config/index"
import { machineOverfull, type MachinePlacement, type MachineRoom, type Placed, placeTask, readRoom, startable, taskWait } from "./beat-place"
import { type QuotaReading, readQuota } from "./quota"
import { selectTaskRoute, type TaskRoute } from "./beat-route"
import { encodeRenewal, encodeToken } from "../../entities/token/index"
import { checkToken, type Credential, credentialFor, type TokenCache } from "./beat-token"
import { closeFinished } from "./beat-close"
import { checkStalledRuns } from "./retry-stall"
import { parkedResumeWait } from "./beat-resume"
import { type BeatAction, type FailingRead, openRunDeaths, routeFailingCommands, routeTaskItems, withdrawTaskItems, type Progress } from "../../entities/attention/index"
import { attentionActions } from "./beat-attention"
import { type AskDecider, askDeciderWithPi, decideReviewQuestions } from "../../features/decider/index"
import { carryRecordedAnswers, handAnswersToResume } from "../../entities/parked-runs/index"
import { readMachineLoad, readOverloaded, type ReadLoad } from "./load"
import { readPullRequest } from "../../entities/pull-request/index"
import { prEvents, type ReadPullRequest } from "./task-events"
import { roomWaits, writeBeatWaits } from "./beat-waits"
import { mergedIds } from "../../entities/events/index"
import { pollBaseCi, readBaseCi, type ReadBaseCi } from "../../features/merging-a-pr/index"
import { type ReadUpstream, readUpstream, watchUpstream } from "./upstream"
import type { Command } from "../../shared/process/index"
import { runBeatUpdates } from "./beat-update"

export type { BeatAction } from "../../entities/attention/index"
export type { MachineRoom } from "./beat-place"
export { placeTask } from "./beat-place"

interface TaskPlacement {
  readonly task: string
  readonly machines: ReadonlyArray<MachinePlacement>
}

export interface BeatReport {
  readonly beat: string
  readonly at: string
  readonly quota: QuotaReading
  readonly perTaskRouting?: true
  readonly room: ReadonlyArray<MachineRoom>
  readonly placements: ReadonlyArray<TaskPlacement>
  readonly actions: ReadonlyArray<BeatAction>
}

type BeatRequirements = FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner

const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso))

type StartResult = { readonly kind: "started" } | { readonly kind: "failed"; readonly reason: string }

// Effect's spawner takes no file for stdio, so a shell sends the start command's output to the task's log.
const logToTaskLog = ["sh", "-c", "exec \"$@\" >> \"$ORC_TASK_LOG\" 2>&1", "orc-start"] as const

const bytesOf = (text: string) => Stream.make(new TextEncoder().encode(text))

// The start command leads its own session and is unreferenced before the scope closes, so the spawner leaves it running and the beat exits without it.
// The token is written whole before the scope closes, because closing the scope stops the fiber that writes it.
const handOn = (
  machine: Machine,
  env: Record<string, string>,
  stdin: string | null
): Effect.Effect<StartResult, never, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function*() {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const [shell, ...args] = logToTaskLog
    const handle = yield* spawner.spawn(ChildProcess.make(shell, [...args, ...machine.start], {
      env,
      extendEnv: true,
      detached: true,
      stdin: stdin === null ? "ignore" : "pipe",
      stdout: "ignore",
      stderr: "ignore"
    }))
    if (stdin !== null) {
      yield* Stream.run(bytesOf(stdin), handle.stdin)
    }
    yield* Effect.asVoid(handle.unref)
    return { kind: "started" } satisfies StartResult
  }).pipe(
    Effect.scoped,
    Effect.catch((error) => Effect.succeed<StartResult>({ kind: "failed", reason: "the start command did not run: " + error.message }))
  )

const claimAndStartTask = (
  { root, beat, readClaims }: Pick<BeatContext, "root" | "beat" | "readClaims">,
  id: TaskRecord["spec"]["id"],
  deciderOwns: DeciderOwns,
  place: Placed,
  credential: Credential,
  route: Extract<TaskRoute, { readonly kind: "selected" }>
): Effect.Effect<BeatAction, BacklogError | TaskFileError, BeatRequirements> =>
  Effect.uninterruptibleMask((restore) => Effect.gen(function*() {
    const machine = place.machine
    const claim: Claim = { beat, machine: machine.name, account: route.account.name, takenAt: yield* nowIso }
    const claimed = yield* claimUnheld(root, id, deciderOwns)
    if (claimed.kind === "lost") return { kind: "lost", task: id } satisfies BeatAction
    if (claimed.kind === "held") return waitForTask(id, claimed.reason)

    const task = claimed.record
    const log = backlogPaths(root).logFile(id)
    const reservation = yield* claimed.reserve(claim)
    const hasRoom = yield* Effect.gen(function*() {
      if (machineOverfull(machine, yield* restore(readClaims))) return false
      yield* reservation.start({ at: yield* nowIso, log }, handAnswersToResume(task).parked)
      return true
    }).pipe(Effect.onExit((exit) =>
      Exit.isSuccess(exit) && exit.value ? Effect.void : reservation.release
    ))
    if (!hasRoom) {
      return { kind: "given-back", task: task.spec.id, machine: machine.name } satisfies BeatAction
    }
    yield* reservation.discard.pipe(Effect.catchTag("BacklogError", (error) => Effect.logWarning(error.detail)))
    const models = route.routed === undefined ? route.account.models : undefined
    const env = {
      ORC_TASK_LOG: log,
      ORC_TASK_ID: task.spec.id,
      ORC_TASK_FILE: backlogPaths(root).taskFile("taken", task.spec.id),
      ORC_TASK_PROJECT: task.spec.project,
      ORC_TASK_CHECKOUT: place.checkout,
      ORC_TASK_DELIVERY: place.delivery,
      ORC_TASK_INSTRUCTIONS: place.instructions ?? "",
      ORC_TASK_MACHINE: machine.name,
      ORC_RUN_MACHINE: machine.name,
      ORC_TASK_PROVIDER: credential.provider,
      ORC_TASK_ACCOUNT: claim.account,
      ORC_TASK_IMPLEMENTER_MODEL: models?.implementer ?? "",
      ORC_TASK_FIXER_MODEL: models?.fixer ?? "",
      ORC_TASK_ROUTED_MODELS: route.routed === undefined ? "" : JSON.stringify(route.routed),
      ORC_TASK_TOKEN_FILE: credential.kind === "file" ? credential.tokenFile : "",
      ORC_TASK_CLAUDE_CONFIG_DIR: credential.kind === "claude-config" ? credential.configDirs[machine.name] ?? "" : ""
    }
    const result = credential.kind === "token"
      ? yield* encodeToken(credential.token).pipe(
        Effect.flatMap((stdin) => handOn(machine, env, stdin)),
        Effect.catchTag("TokenEncodeError", (error) => Effect.succeed<StartResult>({ kind: "failed", reason: "the " + error.what + " would not encode" }))
      )
      : yield* handOn(machine, env, null)
    if (result.kind === "started") {
      return { kind: "started", task: task.spec.id, machine: machine.name, account: claim.account, log } satisfies BeatAction
    }
    const at = yield* nowIso
    const closed = yield* publishClosed(root, {
      ...task,
      state: { kind: "closed", claim, closing: { outcome: "start-failed", reason: result.reason }, closedAt: at, postedAt: null }
    })
    if (closed) {
      yield* withdrawTaskItems(root, [task.spec.id], at)
    }
    return { kind: "start-failed", task: task.spec.id, machine: machine.name, reason: result.reason } satisfies BeatAction
  }))

interface BeatContext {
  readonly root: string
  readonly home: string
  readonly beat: string
  readonly config: DispatchConfig
  readonly projects: ReadonlyArray<Project>
  readonly tasks: ReadonlyArray<TaskRecord>
  readonly merged: ReadonlySet<string>
  readonly quota: QuotaReading
  readonly tokens: TokenCache
  readonly readClaims: ReturnType<typeof readActiveTasks>
}

const waitForTask = (task: string, reason: string): BeatAction => ({ kind: "waits", task, reason })

interface TaskConsideration {
  readonly action: BeatAction
  readonly placement: TaskPlacement | null
}

interface PlacementPass {
  readonly fullMachines: Set<string>
  overloaded: ReadonlyMap<string, string>
  readonly readLoad: ReturnType<typeof readOverloaded>
}

const considerTask = Effect.fnUntraced(function*(
  context: BeatContext,
  deciderOwns: DeciderOwns,
  task: TaskRecord,
  pass: PlacementPass
): Effect.fn.Return<TaskConsideration, BacklogError | TaskFileError, BeatRequirements> {
  const waiting = taskWait(task, context.tasks, context.merged, deciderOwns)
  if (waiting !== null) {
    return { action: waitForTask(task.spec.id, waiting), placement: null }
  }
  const report = (placement: ReturnType<typeof placeTask>, action: BeatAction): TaskConsideration =>
    ({ action, placement: { task: task.spec.id, machines: placement.machines } })
  const waits = (reason: string) => waitForTask(task.spec.id, reason)
  const placeWithCurrentRoom = context.readClaims.pipe(
    Effect.map((tasks) => {
      const room = readRoom(context.config.machines, tasks).map((entry) =>
        pass.fullMachines.has(entry.machine) ? { ...entry, busy: entry.slots } : entry
      )
      return placeTask(task, context.config, context.projects, room, pass.overloaded)
    })
  )
  const initial = yield* placeWithCurrentRoom
  if (initial.kind === "waits") return report(initial, waits(initial.reason))

  const route = selectTaskRoute(context.config, context.quota, task.spec)
  if (route.kind === "waits") return report(initial, waits(route.reason))
  const readsToken = route.account.kind === "token-command" && !context.tokens.has(route.account.name)
  const credential = yield* credentialFor(context.tokens, context.config.quota, route.account)
  if (credential.kind === "waits") return report(initial, waits(credential.reason))
  const resumeWait = yield* parkedResumeWait(task, context.home, initial.machine)
  if (resumeWait !== null) return report(initial, waits(resumeWait))

  const checkedRemotely = readsToken || task.parked?.origin !== undefined
  if (checkedRemotely) pass.overloaded = yield* pass.readLoad
  const placement = checkedRemotely ? yield* placeWithCurrentRoom : initial
  if (placement.kind === "waits") return report(placement, waits(placement.reason))

  return report(placement, yield* claimAndStartTask(context, task.spec.id, deciderOwns, placement, credential, route))
})

const settledProgress = (
  progress: ReadonlyArray<Progress>
): { readonly closed: ReadonlyArray<BeatAction>; readonly asking: ReadonlyArray<BeatAction> } => ({
  closed: progress.flatMap((entry) => entry.kind === "ended" ? [entry.action] : []),
  asking: progress.flatMap((entry) => entry.kind === "running" && entry.action !== null ? [entry.action] : [])
})

const failingReads = (started: ReadonlyArray<TaskRecord>, progress: ReadonlyArray<Progress>): ReadonlyArray<FailingRead> =>
  started.flatMap((task, index): ReadonlyArray<FailingRead> => {
    const entry = progress[index]
    if (entry.kind === "running") {
      return [{ task: task.spec.id, failing: entry.failing }]
    }
    if (entry.kind === "ended" && (entry.action.kind === "retry" || entry.action.kind === "closed" || entry.action.kind === "parked" || entry.action.kind === "held" || entry.action.kind === "split")) {
      return [{ task: task.spec.id, failing: null }]
    }
    return []
  })

const routeRunItems = (root: string, started: ReadonlyArray<TaskRecord>, progress: ReadonlyArray<Progress>, closed: ReadonlyArray<BeatAction>, at: string) =>
  openRunDeaths(root, closed, at).pipe(Effect.andThen(routeFailingCommands(root, failingReads(started, progress), at)))

const renewSeconds = 30

const sendRenewal = (renew: Machine["renew"] & {}, stdin: string): Effect.Effect<string | null, never, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function*() {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const [program, ...args] = renew
    const handle = yield* spawner.spawn(ChildProcess.make(program, args, { stdin: "pipe", stdout: "ignore", stderr: "ignore" }))
    yield* Stream.run(bytesOf(stdin), handle.stdin)
    const exitCode = yield* handle.exitCode
    return exitCode === 0 ? null : "the renew command exited " + exitCode
  }).pipe(
    Effect.scoped,
    Effect.timeoutOrElse({ duration: Duration.seconds(renewSeconds), orElse: () => Effect.succeed("the renew command timed out") }),
    Effect.catch((error) => Effect.succeed("the renew command did not run: " + error.message))
  )

// A started run holds only the token it was handed, so each beat hands it the account's current one before that runs out.
const renewTask = (context: BeatContext, task: TaskRecord): Effect.Effect<Option.Option<BeatAction>, never, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function*() {
    if (task.state.kind !== "started") {
      return Option.none()
    }
    const claim = task.state.claim
    const machine = context.config.machines.find((entry) => entry.name === claim.machine)
    const account = context.config.quota.accounts.find((entry) => entry.name === claim.account)
    if (machine?.renew === undefined || account === undefined || account.kind !== "token-command") {
      return Option.none()
    }
    const failed = (reason: string): BeatAction => ({ kind: "renew-failed", task: task.spec.id, machine: machine.name, reason })
    const check = yield* checkToken(context.tokens, account)
    if (check.kind === "waits") {
      return Option.some(failed(check.reason))
    }
    const renew = machine.renew
    const refused = yield* encodeRenewal({ task: task.spec.id, ...check.token, label: runLabel(context.home, task.spec.id, task.spec.kind) }).pipe(
      Effect.flatMap((renewal) => sendRenewal(renew, renewal)),
      Effect.catchTag("TokenEncodeError", (error) => Effect.succeed("the " + error.what + " would not encode"))
    )
    return Option.some(refused === null ? { kind: "renewed", task: task.spec.id, machine: machine.name } : failed(refused))
  })

export interface BeatSources {
  readonly update: Command | null
  readonly readLoad: ReadLoad
  readonly readPullRequest: ReadPullRequest
  readonly readUpstream: ReadUpstream
  readonly askDecider: AskDecider
  readonly readBaseCi: ReadBaseCi
}

export const liveSources = (home: string, update: Command | null): BeatSources =>
  ({ update, readLoad: readMachineLoad, readPullRequest, readUpstream, askDecider: askDeciderWithPi(home), readBaseCi })

const decideAndRelay = (
  root: string,
  context: BeatContext,
  started: ReadonlyArray<TaskRecord>,
  progress: ReadonlyArray<Progress>,
  current: ReadonlyArray<TaskRecord>,
  askDecider: AskDecider
): Effect.Effect<{ readonly latest: ReadonlyArray<TaskRecord>; readonly relayed: ReturnType<typeof settledProgress> }, BacklogError | TaskFileError, BeatRequirements> =>
  Effect.gen(function*() {
    const decided = yield* decideReviewQuestions(root, current, askDecider)
    const latest = decided.some((entry) => entry.verdict.kind !== "escalated") ? yield* listTasks(root) : current
    const answeredTasks = new Set(decided.flatMap((entry) => entry.verdict.kind !== "escalated" ? [entry.task] : []))
    const firstRunning = new Set(started.flatMap((task, index) => progress[index]?.kind === "running" ? [task.spec.id] : []))
    const relayProgress = answeredTasks.size === 0
      ? []
      : yield* Effect.forEach(latest.filter((task) => task.state.kind === "started" && answeredTasks.has(task.spec.id) && firstRunning.has(task.spec.id)), (task) => closeFinished(context, task))
    return { latest, relayed: settledProgress(relayProgress) }
  })

const yoloTask = (projects: ReadonlyArray<Project>, task: TaskRecord): boolean =>
  projects.some((project) => project.name === task.spec.project && isYolo(project))

export const runBeat = (
  root: string,
  home: string,
  sources: BeatSources
): Effect.Effect<BeatReport, BacklogError | ConfigError | TaskFileError, BeatRequirements> =>
  Effect.gen(function*() {
    const paths = backlogPaths(root)
    const beat = "beat-" + crypto.randomUUID().slice(0, 8)
    const at = yield* nowIso
    const config = yield* readDispatchConfig(paths.dispatchConfig)
    const projects = yield* readProjects(paths.projects, config.machines)
    yield* ensureBacklog(root)
    const quota = yield* readQuota({ ...config.quota, perTaskRouting: config.routing !== undefined })
    const tasks = yield* listTasks(root)
    const merged = yield* mergedIds(root)
    const context: BeatContext = {
      root,
      home,
      beat,
      config,
      projects,
      tasks,
      merged,
      quota,
      tokens: new Map(),
      readClaims: readActiveTasks(root)
    }
    const started = tasks.filter((task) => task.state.kind === "started")
    const { progress, stalls } = yield* checkStalledRuns(context, started)
    const settled = settledProgress(progress)
    const upstream = yield* watchUpstream(root, projects, sources.readUpstream, at)
    const current = yield* carryRecordedAnswers(root, yield* listTasks(root))
    yield* routeTaskItems(root, current, at)
    yield* routeRunItems(root, started, progress, settled.closed, at)
    const { latest, relayed } = yield* decideAndRelay(root, context, started, progress, current, sources.askDecider)
    const { reported, queue, deciderOwns } = yield* attentionActions(root, latest, [...settled.closed, ...relayed.closed, ...settled.asking, ...relayed.asking], at)
    const queued = startable(latest, settled.closed)
    const readLoad = readOverloaded(config.machines, home, sources.readLoad)
    const pass: PlacementPass = {
      fullMachines: new Set(),
      overloaded: queued.length === 0 ? new Map() : yield* readLoad,
      readLoad
    }
    const fresh: BeatContext = { ...context, tasks: latest }
    const renewals = yield* Effect.forEach(latest, (task) => renewTask(fresh, task))
    const considerInOrder = (task: TaskRecord) => considerTask(fresh, deciderOwns, task, pass).pipe(
      Effect.tap(({ action }) => Effect.sync(() => {
        if (action.kind === "given-back") pass.fullMachines.add(action.machine)
      }))
    )
    const { actions, placements } = yield* Effect.forEach(queued, considerInOrder).pipe(
      Effect.map((considered) => ({
        actions: considered.map(({ action }) => action),
        placements: considered.flatMap(({ placement }) => placement === null ? [] : [placement])
      }))
    )
    yield* openRunDeaths(root, actions, at).pipe(Effect.andThen(writeBeatWaits(root, at, roomWaits(queued, actions, fresh.tasks, fresh.merged, deciderOwns))))
    const prs = yield* Effect.forEach(latest, (task) => prEvents(root, task, sources.readPullRequest, at, yoloTask(projects, task), home, projects.some((project) => project.name === task.spec.project && deliveryFor(project, task.spec.internal) === "orc"))).pipe(
      Effect.tap(() => pollBaseCi(root, sources.readBaseCi, projects, latest.map(taskPr).filter((url) => url !== null), at))
    )
    const updates = sources.update === null ? [] : yield* runBeatUpdates(root, home, beat, config.machines, sources.update)
    return { beat, at, quota, ...(config.routing === undefined ? {} : { perTaskRouting: true }), room: readRoom(config.machines, latest), placements, actions: [
        ...reported,
        ...stalls.flatMap(Option.toArray),
        ...upstream,
        ...queue,
        ...renewals.flatMap(Option.toArray),
        ...actions,
        ...prs.flatMap(Option.toArray),
        ...updates
      ]
    }
  })
