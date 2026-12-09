import { Clock, Effect, Result } from "effect"
import type { DispatchStore } from "../../entities/dispatch-store/index"
import { exchangeExecutor } from "../../features/queueing-a-task/index"
import type { Command } from "../../shared/process/index"
import { attemptQuery, type DispatchAttempt, reconcileRunnerFact } from "./dispatch-attempt"
import { acceptRunnerResult, type RunnerCommand, type RunnerReply, type RunnerRequest, runnerForCommand } from "./dispatch-delivery"
import { type DispatchPlacement, reserveForBeat } from "./dispatch-reserve"

export interface DispatchRunner {
  readonly machine: string
  readonly slots: number
  readonly reach: Command
}

interface Batch {
  readonly runner: DispatchRunner
  readonly attempts: ReadonlyArray<DispatchAttempt>
  readonly request: RunnerRequest
}

const prepareBatches = (
  store: DispatchStore, runners: ReadonlyMap<string, DispatchRunner>, placements: ReadonlyArray<DispatchPlacement>,
  pass: { readonly id: string; readonly at: string }
) => store.transaction((tx) => Result.gen(function*() {
  const placed = new Map<string, number>()
  for (const placement of placements) {
    const runner = runners.get(placement.runnerId)
    const count = placed.get(placement.runnerId) ?? 0
    if (runner !== undefined && (yield* reserveForBeat(tx, store.homeId, placement, runner, count, pass))) {
      placed.set(placement.runnerId, count + 1)
    }
  }
  const pending = yield* tx.listPendingCommands()
  const uncertain = yield* tx.listUncertainCommands()
  const commands = new Map<string, Array<RunnerCommand>>()
  for (const command of [...pending, ...uncertain.map((entry) => entry.command)]) {
    const runner = yield* runnerForCommand(tx, command)
    if (runner === null || !runners.has(runner)) continue
    // Mark the intent before I/O. An interrupted exchange replays the identical key and payload.
    yield* tx.beginCommandDelivery(command.key)
    const list = commands.get(runner) ?? []
    list.push(command)
    commands.set(runner, list)
  }
  const batches: Array<Batch> = []
  for (const [runnerId, runner] of runners) {
    const attempts = yield* tx.listReservations(runnerId)
    const queries = attempts.map(attemptQuery)
    const deliver = commands.get(runnerId) ?? []
    if (queries.length === 0 && deliver.length === 0) continue
    batches.push({ runner, attempts, request: { schema: "orc.adapter.request.v1", queries, commands: deliver } })
  }
  return batches
}))

const saveReply = (store: DispatchStore, batch: Batch, reply: RunnerReply, checkedAt: number) =>
  store.transaction((tx) => Result.gen(function*() {
    const observations: Array<RunnerReply["observations"][number]> = []
    for (const [index, query] of batch.request.queries.entries()) {
      const observation = reply.observations.at(index)
      if (observation?.kind === query.kind && observation.objectId === query.objectId &&
          (yield* reconcileRunnerFact(tx, batch.attempts[index], observation))) observations.push(observation)
    }
    const results: Array<RunnerReply["results"][number]> = []
    for (const [index, command] of batch.request.commands.entries()) {
      const result = reply.results.at(index)
      if (result !== undefined && (yield* acceptRunnerResult(tx, command, result))) results.push(result)
    }
    yield* tx.recordAdapterResponse({ schema: "orc.adapter.response.v1", observations, results }, checkedAt)
  }))

export const runDispatchBeat = Effect.fnUntraced(function*(
  store: DispatchStore,
  runners: ReadonlyMap<string, DispatchRunner>,
  placements: ReadonlyArray<DispatchPlacement>,
  exchange: typeof exchangeExecutor = exchangeExecutor
) {
  const at = new Date(yield* Clock.currentTimeMillis).toISOString()
  const batches = yield* Effect.fromResult(prepareBatches(store, runners, placements, { id: crypto.randomUUID(), at }))
  yield* Effect.forEach(batches, (batch) => Effect.gen(function*() {
    const reply = yield* exchange(batch.runner.reach, batch.request)
    const checkedAt = yield* Clock.currentTimeMillis
    yield* Effect.fromResult(saveReply(store, batch, reply, checkedAt))
  }), { concurrency: "unbounded", discard: true })
  return batches.length
})
