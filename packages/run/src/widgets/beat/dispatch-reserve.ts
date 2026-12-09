import { Result } from "effect"
import type { DispatchTransaction, StoreResult } from "../../entities/dispatch-store/index"
import type { QueueInput } from "../../entities/executor/index"
import { reserveTask } from "../../shared/dispatch-rules/index"
import { reportKinds } from "../../shared/lib/index"

type Placement = Parameters<typeof reserveTask>[2]

export type DispatchPlacement = Omit<Placement, "attemptId" | "machine"> & {
  readonly taskId: string
  readonly taskRevision: number
  readonly checkout: QueueInput["checkout"]
  readonly provider: QueueInput["provider"]
  readonly account: string
}

export const reserveForBeat = (
  tx: DispatchTransaction,
  homeId: string,
  placement: DispatchPlacement,
  runner: { readonly machine: string; readonly slots: number },
  placedThisPass: number,
  pass: { readonly id: string; readonly at: string }
): StoreResult<boolean> => Result.gen(function*() {
  const task = yield* tx.getTask({ homeId, taskId: placement.taskId })
  if (task === null) return false
  const reservations = yield* tx.listReservations(placement.runnerId)
  const confirmedFreeSlots = placement.confirmedFreeSlots === null ? null
    : Math.min(placement.confirmedFreeSlots - placedThisPass, runner.slots - reservations.length)
  const questions = yield* tx.listOpenQuestions()
  const reservation = reserveTask(task, placement.taskRevision, {
    ...placement, machine: runner.machine, attemptId: crypto.randomUUID(), confirmedFreeSlots
  }, questions)
  if (reservation.kind !== "reserved") return false
  const kind = reportKinds.find((candidate) => candidate === task.kind)
  yield* tx.insertAttempt(reservation.attempt)
  yield* tx.updateTask(task.revision, reservation.task)
  const display = (yield* tx.taskDisplay(task.taskId)) ?? {}
  yield* tx.putTaskDisplay(task.taskId, { ...display, claim: {
    beat: pass.id, takenAt: pass.at, machine: runner.machine, account: placement.account
  } })
  yield* tx.enqueueCommand({
    kind: "execute", key: reservation.startKey, operation: "enqueue",
    input: { checkout: placement.checkout, provider: placement.provider, body: task.body, ...(kind === undefined ? {} : { kind }) }
  })
  return true
})
