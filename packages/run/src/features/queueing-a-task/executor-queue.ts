import { Effect, FileSystem, Option, Schema } from "effect"
import type { ChildProcessSpawner } from "effect/process"
import {
  activeAttempts, attemptById, attemptInputPath, attemptObjectId, type AttemptKey, type CommandOutcome, type Executor, executorGroup, executorLaunchEnv,
  finishAttempt, markQueued, openQuestions, type QueueInput, receiptLabel, recordAnswer, reserveAttempt
} from "../../entities/executor/index"
import { runDirFor } from "../../entities/backlog/index"
import { writtenReport } from "../../entities/run-history/index"
import type { AdapterResponseV1 } from "../../shared/dispatch-contract/index"
import { type Command, decodeJson, PueueState, PueueStatus, type PueueTask, pueue, ensureGroup, type RunnerError } from "../../shared/process/index"
import { resolveProjectDir } from "./runner-project"

type Receipt = NonNullable<Effect.Success<ReturnType<typeof attemptById>>>
type Reading = (typeof AdapterResponseV1.Type)["observations"][number]["reading"]

const readQueue = pueue(["status", "--json"]).pipe(Effect.flatMap((text) => decodeJson(text, PueueState, "pueue status --json")))
const queueIdFrom = Schema.decodeUnknownOption(Schema.String.check(Schema.isPattern(/^(0|[1-9][0-9]*)$/)))

const matchingJob = (tasks: PueueState["tasks"], receipt: Receipt): PueueTask | null => {
  const matches = Object.values(tasks).filter((job) => job.group === executorGroup && job.label === receiptLabel(receipt.id))
  const job = matches.length === 1 ? matches[0] : undefined
  return job === undefined || (receipt.queue_id !== null && receipt.queue_id !== String(job.id)) ? null : job
}

const stateOf = Schema.decodeUnknownOption(PueueStatus)

const terminalOutcome = (status: typeof PueueStatus.Type) =>
  "Done" in status ? status.Done.result === "Success" ? "succeeded" : status.Done.result === "Killed" ? "stopped" : "failed" : null

const reconcile = (executor: Executor, receipt: Receipt, tasks: PueueState["tasks"], now: number) =>
  Effect.gen(function*() {
    const job = matchingJob(tasks, receipt)
    if (job === null) return null
    const queueId = String(job.id)
    yield* markQueued(executor.db, receipt.id, queueId)
    const status = Option.getOrNull(stateOf(job.status))
    const outcome = status === null ? null : terminalOutcome(status)
    if (outcome !== null) yield* finishAttempt(executor.db, receipt.id, outcome, now)
    return { queueId, status }
  })

export const refreshAttempts = (executor: Executor, now: number): Effect.Effect<PueueState["tasks"] | null, RunnerError, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function*() {
    const active = yield* activeAttempts(executor.db)
    if (active.length === 0) return null
    const queue = yield* Effect.option(readQueue)
    if (Option.isNone(queue)) return null
    yield* Effect.forEach(active, (receipt) => reconcile(executor, receipt, queue.value.tasks, now), { discard: true })
    return queue.value.tasks
  })

export const answerQuestion = Effect.fnUntraced(function*(executor: Executor, key: AttemptKey, answer: Parameters<typeof recordAnswer>[2], tasks: PueueState["tasks"] | null): Effect.fn.Return<CommandOutcome, RunnerError> {
  const receipt = yield* attemptById(executor.db, attemptObjectId(key))
  const job = receipt === null || tasks === null ? null : matchingJob(tasks, receipt)
  const status = job === null ? null : Option.getOrNull(stateOf(job.status))
  return yield* recordAnswer(executor, key, answer, status !== null && ("Running" in status || "Paused" in status))
})

const ExecutorGroups = Schema.Struct({ [executorGroup]: Schema.Struct({ parallel_tasks: Schema.Int }) })

const prepareGroup = Effect.fnUntraced(function*(slots: number) {
  yield* ensureGroup(executorGroup, ["--parallel", String(slots)])
  const groups = yield* pueue(["group", "--json"]).pipe(Effect.flatMap((text) => decodeJson(text, ExecutorGroups, "pueue group --json")))
  if (groups[executorGroup].parallel_tasks !== slots) yield* pueue(["parallel", String(slots), "--group", executorGroup])
})

const accepted = (queueId: string): CommandOutcome => ({ status: "confirmed", value: { queueId } })
const unknown = (reason: string): CommandOutcome => ({ status: "unknown", reason })
const rejected = (reason: string): CommandOutcome => ({ status: "rejected", reason })

export const enqueue = (executor: Executor, self: Command, key: AttemptKey, input: QueueInput): Effect.Effect<CommandOutcome, RunnerError, FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function*() {
    const home = Object.hasOwn(executor.machine.homes, key.homeId) ? executor.machine.homes[key.homeId] : undefined
    if (home === undefined) return rejected("The runner does not serve this home")
    const existing = yield* attemptById(executor.db, attemptObjectId(key))
    if (existing === null) {
      const ready = yield* Effect.option(prepareGroup(executor.machine.slots))
      if (Option.isNone(ready)) return rejected("The runner cannot prepare the Pueue group")
    }
    const fs = yield* FileSystem.FileSystem
    const checkout = yield* Effect.option(fs.stat(input.checkout))
    const project = Option.isSome(checkout) && checkout.value.type === "Directory"
      ? Option.getOrNull(yield* resolveProjectDir(input.checkout).pipe(Effect.flatMap((path) => fs.realPath(path)), Effect.option))
      : null
    const reservation = yield* reserveAttempt(executor, key, input, project)
    if (reservation.kind === "rejected") return rejected(reservation.reason)
    const { receipt } = reservation
    if (reservation.kind === "recorded") {
      if (receipt.queue_id !== null) return accepted(receipt.queue_id)
      // A missing job cannot distinguish a lost request from a removed job.
      return unknown("The runner cannot prove whether Pueue accepted the attempt")
    }
    const queued = yield* Effect.option(Effect.gen(function*() {
      const run = [
        "env", "ORC_HOME=" + home.path, executorLaunchEnv + "=" + JSON.stringify({ dir: executor.dir, id: receipt.id }),
        ...self, "run", attemptInputPath(home.path, receipt.id), "--branch", receipt.branch, "--sandbox", "none", "--provider", input.provider,
        ...(input.kind === undefined ? [] : ["--kind", input.kind])
      ]
      const raw = yield* pueue(["add", "--group", executorGroup, "--label", receiptLabel(receipt.id), "--working-directory", receipt.project, "--print-task-id", "--escape", "--", ...run])
      return Option.getOrNull(queueIdFrom(raw.trim()))
    }))
    const queueId = Option.getOrNull(queued)
    if (queueId === null) return unknown("The runner cannot prove whether Pueue accepted the attempt")
    yield* markQueued(executor.db, receipt.id, queueId)
    return accepted(queueId)
  })

const noReading = (reason: string): Reading => ({ status: "unknown", reason })

const liveState = (status: typeof PueueStatus.Type, waiting: boolean): "waiting-for-answer" | "running" | "paused" | "stashed" | "locked" | "queued" => {
  if (waiting) return "waiting-for-answer"
  if ("Running" in status) return "running"
  if ("Paused" in status) return "paused"
  if ("Stashed" in status) return "stashed"
  return "Locked" in status ? "locked" : "queued"
}

const startOf = (status: typeof PueueStatus.Type | null): string | undefined => {
  if (status === null) return undefined
  if ("Done" in status) return status.Done.start
  if ("Running" in status) return status.Running.start
  return "Paused" in status ? status.Paused.start : undefined
}

const executionOf = Effect.fnUntraced(function*(executor: Executor, receipt: Receipt, start: string | undefined, finished: boolean) {
  const home = Object.hasOwn(executor.machine.homes, receipt.home_id) ? executor.machine.homes[receipt.home_id] : undefined
  const at = receipt.started_at ?? start
  if (receipt.started !== 1 || home === undefined || at === undefined || !Number.isFinite(Date.parse(at))) return null
  const dir = runDirFor(home.path, receipt.id)
  return { at: new Date(at).toISOString(), log: dir + "/agent.log", report: finished ? yield* writtenReport(dir) : null }
})

export const readAttempt = (executor: Executor, id: string, tasks: PueueState["tasks"] | null, now: number): Effect.Effect<Reading, RunnerError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const receipt = yield* attemptById(executor.db, id)
    if (receipt === null) return noReading("The runner has no receipt for this attempt")
    const job = tasks === null ? null : matchingJob(tasks, receipt)
    const status = job === null ? null : Option.getOrNull(stateOf(job.status))
    const execution = yield* executionOf(executor, receipt, startOf(status), receipt.outcome !== null)
    const runId = receipt.started === 1 ? receipt.id : null
    if (receipt.outcome !== null && receipt.observed_at !== null) return {
      status: "fresh", observedAt: now, value: { state: "finished", outcome: receipt.outcome, queueId: receipt.queue_id, runId, execution }
    }
    if (job === null || status === null) return noReading("The runner cannot verify the Pueue job")
    const questions = "Running" in status || "Paused" in status
      ? yield* openQuestions(executor.db, id, now)
      : []
    const state = liveState(status, questions.some((question) => question.deadline !== null))
    return {
      status: "fresh", observedAt: now,
      value: { state, queueId: String(job.id), runId, execution, questions: questions.map(({ question, revision, text, deadline }) => ({ questionId: question, questionRevision: revision, text, deadline })) }
    }
  })
