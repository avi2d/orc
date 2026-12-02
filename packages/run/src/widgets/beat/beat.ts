import { DateTime, Duration, Effect, FileSystem, Option, type Path, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { backlogPaths, type BacklogError, claimUnheld, ensureBacklog, listTasks, taskPr, publishClosed, releaseTask, writeTaken, type Claim, type DeciderOwns, type TaskFileError, type TaskRecord, runLabel } from "../../entities/backlog/index"
import { type Account, type ConfigError, type DispatchConfig, deliveryFor, isYolo, type Machine, machinePriorityOrder, type Project, readDispatchConfig, readProjects, type RoutedModels } from "../../shared/config/index"
import { type MachinePlacement, type MachineRoom, type Placed, placeTask, readRoom, startable, taskWait } from "./beat-place"
import { type QuotaReading, readQuota } from "./quota"
import { selectTaskRoute } from "./beat-route"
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

const startTask = (
  root: string,
  task: TaskRecord,
  claim: Claim,
  place: Placed,
  credential: Credential,
  models: { readonly legacy: Account["models"]; readonly routed?: RoutedModels }
): Effect.Effect<BeatAction, BacklogError, BeatRequirements> =>
  Effect.gen(function*() {
    const machine = place.machine
    const log = backlogPaths(root).logFile(task.spec.id)
    yield* writeTaken(root, { ...handAnswersToResume(task), state: { kind: "started", claim, started: { at: yield* nowIso, log } } })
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
      ORC_TASK_IMPLEMENTER_MODEL: models.legacy?.implementer ?? "",
      ORC_TASK_FIXER_MODEL: models.legacy?.fixer ?? "",
      ORC_TASK_ROUTED_MODELS: models.routed === undefined ? "" : JSON.stringify(models.routed),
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
  })

interface BeatContext {
  readonly root: string
  readonly home: string
  readonly beat: string
  readonly config: DispatchConfig
  readonly projects: ReadonlyArray<Project>
  readonly tasks: ReadonlyArray<TaskRecord>
  readonly merged: ReadonlySet<string>
  readonly quota: QuotaReading
  readonly live: Array<{ readonly machine: string; readonly slots: number; busy: number }>
  readonly overloaded: ReadonlyMap<string, string>
  readonly tokens: TokenCache
}

const waitForTask = (task: string, reason: string): BeatAction => ({ kind: "waits", task, reason })

type ClaimGuard =
  | { readonly kind: "ready"; readonly place: Placed; readonly claim: Claim }
  | Extract<BeatAction, { readonly kind: "given-back" }>

const guardClaim = Effect.fnUntraced(function*(
  context: Pick<BeatContext, "root" | "config" | "projects" | "overloaded" | "live">,
  task: TaskRecord,
  initial: Placed,
  identity: Omit<Claim, "machine">
): Effect.fn.Return<ClaimGuard, BacklogError | TaskFileError, FileSystem.FileSystem> {
  let place = initial
  for (;;) {
    const machine = place.machine.name
    const claim: Claim = { ...identity, machine }
    const taken = { ...task, state: { kind: "taken", claim } } satisfies TaskRecord
    // Counting before writing the claim would let two beats take the last slot.
    yield* writeTaken(context.root, taken)
    const room = readRoom(context.config.machines, yield* listTasks(context.root))
    const higher = context.config.machines.filter((candidate) => machinePriorityOrder(candidate, place.machine) < 0)
    const replacement = placeTask(task, { machines: higher }, context.projects, room, context.overloaded)
    if (replacement.kind === "place") {
      place = replacement
      continue
    }
    for (const slot of context.live) {
      slot.busy = room.find((entry) => entry.machine === slot.machine)?.busy ?? slot.busy
    }
    const slot = context.live.find((entry) => entry.machine === machine)
    if (slot !== undefined && slot.busy > slot.slots) {
      yield* releaseTask(context.root, taken)
      slot.busy -= 1
      return { kind: "given-back", task: task.spec.id, machine }
    }
    return { kind: "ready", place, claim }
  }
})

const dispatchPlacedTask = Effect.fnUntraced(function*(
  context: BeatContext,
  deciderOwns: DeciderOwns,
  task: TaskRecord,
  placement: Placed
): Effect.fn.Return<BeatAction, BacklogError | TaskFileError, BeatRequirements> {
  const waits = (reason: string): BeatAction => waitForTask(task.spec.id, reason)
  const route = selectTaskRoute(context.config, context.quota, task.spec)
  if (route.kind === "waits") {
    return waits(route.reason)
  }
  const credential = yield* credentialFor(context.tokens, context.config.quota, route.account)
  if (credential.kind === "waits") {
    return waits(credential.reason)
  }
  const resumeWait = yield* parkedResumeWait(task, context.home, placement.machine)
  if (resumeWait !== null) {
    return waits(resumeWait)
  }
  const claimed = yield* claimUnheld(context.root, task.spec.id, deciderOwns)
  if (claimed.kind !== "claimed") {
    return claimed.kind === "lost" ? { kind: "lost", task: task.spec.id } satisfies BeatAction : waits(claimed.reason)
  }
  const guarded = yield* guardClaim(context, claimed.record, placement, { beat: context.beat, account: route.account.name, takenAt: yield* nowIso })
  if (guarded.kind === "given-back") {
    return guarded
  }
  const models = route.routed === undefined ? { legacy: route.account.models } : { legacy: undefined, routed: route.routed }
  const action = yield* startTask(context.root, claimed.record, guarded.claim, guarded.place, credential, models)
  const slot = context.live.find((entry) => entry.machine === guarded.claim.machine)
  if (slot !== undefined && action.kind !== "started") {
    slot.busy -= 1
  }
  return action
})

interface TaskConsideration {
  readonly action: BeatAction
  readonly placement: TaskPlacement | null
}

const considerTask = Effect.fnUntraced(function*(
  context: BeatContext,
  deciderOwns: DeciderOwns,
  task: TaskRecord
): Effect.fn.Return<TaskConsideration, BacklogError | TaskFileError, BeatRequirements> {
  const waiting = taskWait(task, context.tasks, context.merged, deciderOwns)
  if (waiting !== null) {
    return { action: waitForTask(task.spec.id, waiting), placement: null }
  }
  const placement = placeTask(task, context.config, context.projects, context.live, context.overloaded)
  const action = placement.kind === "waits"
    ? waitForTask(task.spec.id, placement.reason)
    : yield* dispatchPlacedTask(context, deciderOwns, task, placement)
  return { action, placement: { task: task.spec.id, machines: placement.machines } }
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

const releaseClosedSlots = (live: BeatContext["live"], closed: ReadonlyArray<BeatAction>): void => {
  for (const action of closed) {
    if (action.kind === "retry" || action.kind === "closed" || action.kind === "parked" || action.kind === "held" || action.kind === "split") {
      const slot = live.find((entry) => entry.machine === action.machine)
      if (slot !== undefined) {
        slot.busy -= 1
      }
    }
  }
}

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
    const relayed = settledProgress(relayProgress)
    releaseClosedSlots(context.live, relayed.closed)
    return { latest, relayed }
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
      live: readRoom(config.machines, tasks).map((entry) => ({ ...entry })),
      overloaded: new Map(),
      tokens: new Map()
    }
    const started = tasks.filter((task) => task.state.kind === "started")
    const { progress, stalls } = yield* checkStalledRuns(context, started)
    const settled = settledProgress(progress)
    releaseClosedSlots(context.live, settled.closed)
    const upstream = yield* watchUpstream(root, projects, sources.readUpstream, at)
    const current = yield* carryRecordedAnswers(root, yield* listTasks(root))
    yield* routeTaskItems(root, current, at)
    yield* routeRunItems(root, started, progress, settled.closed, at)
    const { latest, relayed } = yield* decideAndRelay(root, context, started, progress, current, sources.askDecider)
    const { reported, queue, deciderOwns } = yield* attentionActions(root, latest, [...settled.closed, ...relayed.closed, ...settled.asking, ...relayed.asking], at)
    const queued = startable(latest, settled.closed)
    const overloaded = queued.length === 0 ? new Map<string, string>() : yield* readOverloaded(config.machines, home, sources.readLoad)
    const fresh: BeatContext = { ...context, tasks: latest, overloaded }
    const renewals = yield* Effect.forEach(latest, (task) => renewTask(fresh, task))
    const { actions, placements } = yield* Effect.forEach(queued, (task) => considerTask(fresh, deciderOwns, task)).pipe(
      Effect.map((considered) => ({
        actions: considered.map(({ action }) => action),
        placements: considered.flatMap(({ placement }) => placement === null ? [] : [placement])
      }))
    )
    yield* openRunDeaths(root, actions, at).pipe(Effect.andThen(writeBeatWaits(root, roomWaits(queued, actions, fresh.tasks, fresh.merged, deciderOwns))))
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
