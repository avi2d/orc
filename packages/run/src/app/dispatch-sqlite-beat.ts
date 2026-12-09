import { Effect, Result, Schema } from "effect"
import { backlogPaths, type TaskRecord, backlogRoot } from "../entities/backlog/index"
import type { DispatchStore } from "../entities/dispatch-store/index"
import { mergedIds } from "../entities/events/index"
import { providerOf, readDispatchConfig, readJsonFileIfPresent, readProjects } from "../shared/config/index"
import { reportKinds } from "../shared/lib/index"
import { type DispatchPlacement, type DispatchRunner, placeTask, readQuota, runDispatchBeat, startable, taskWaiting } from "../widgets/beat/index"
import { sqliteSnapshot } from "./dispatch-sqlite-inbox"

const Executors = Schema.Record(Schema.String, Schema.NonEmptyArray(Schema.NonEmptyString))
type Executors = typeof Executors.Type

const readPlacements = Effect.fnUntraced(function*(
  store: DispatchStore, home: string, at: string, executors: Executors
) {
  const paths = backlogPaths(backlogRoot(home))
  const config = yield* readDispatchConfig(paths.dispatchConfig)
  const runners = new Map<string, DispatchRunner>()
  for (const machine of config.machines) {
    if (machine.slots > 0 && Object.hasOwn(executors, machine.name)) {
      runners.set(machine.name, { machine: machine.name, slots: machine.slots, reach: executors[machine.name] })
    }
  }
  const { tasks, revisions } = yield* Effect.fromResult(store.transaction((tx) => Result.gen(function*() {
    const snapshot = yield* sqliteSnapshot(tx, at)
    const current = new Map((yield* tx.listCurrentTasks()).map(({ taskId, revision }) => [taskId, revision]))
    return { tasks: snapshot.tasks, revisions: current }
  })))
  const candidates = startable(tasks, []).filter((task) =>
    task.parked === null && reportKinds.some((kind) => kind === task.spec.kind))
  if (candidates.length === 0 || config.routing !== undefined) return { runners, placements: [] }
  const projects = yield* readProjects(paths.projects, config.machines)
  const merged = yield* mergedIds(paths.root)
  const rooms = yield* Effect.forEach(runners.values(), (runner) =>
    Effect.fromResult(store.listReservations(runner.machine)).pipe(
      Effect.map((attempts) => ({ ...runner, busy: attempts.length }))
    ))
  const byMachine = new Map(rooms.map((reading) => [reading.machine, reading]))
  const machines = config.machines.filter(({ name, loadLimit }) => runners.has(name) && loadLimit === undefined)
  const proposed = candidates.flatMap((task: TaskRecord) => {
    if (taskWaiting(task, tasks, merged, () => false) !== null) return []
    const revision = revisions.get(task.spec.id)
    const project = projects.find(({ name }) => name === task.spec.project)
    const placed = placeTask(task, { machines }, projects, rooms)
    return placed.kind === "place" && revision !== undefined && project?.instructions === undefined
      ? [{ revision, placed, task }] : []
  })
  if (proposed.length === 0) return { runners, placements: [] }
  const quota = yield* readQuota(config.quota)
  const account = quota.kind === "read" ? config.quota.accounts.find(({ name }) => name === quota.pick) : undefined
  if (account?.kind !== "none") return { runners, placements: [] }
  const placements = proposed.map(({ revision, placed, task }) => {
    const room = byMachine.get(placed.machine.name)
    return {
      taskId: task.spec.id, taskRevision: revision, runnerId: placed.machine.name,
      prerequisites: "met", quota: "available", confirmedFreeSlots: room === undefined ? null : room.slots - room.busy,
      checkout: placed.checkout, provider: providerOf(config.quota, account), account: account.name
    } satisfies DispatchPlacement
  })
  return { runners, placements }
})

export const beatSqlite = Effect.fnUntraced(function*(store: DispatchStore, home: string, at: string, json: boolean) {
  const executors = yield* readJsonFileIfPresent(home + "/dispatch-executors.json", Executors)
  const batches = yield* executors === null ? Effect.succeed(0) : Effect.gen(function*() {
    const plan = yield* readPlacements(store, home, at, executors)
    return yield* runDispatchBeat(store, plan.runners, plan.placements)
  })
  return json ? JSON.stringify({ schema: "orc.dispatch.beat.v1", at, executorBatches: batches })
    : "Sent " + batches + " executor batches"
})
