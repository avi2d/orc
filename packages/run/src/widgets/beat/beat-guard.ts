import { Effect, type FileSystem } from "effect"
import type { BeatAction } from "../../entities/attention/index"
import { type BacklogError, listTasks, releaseTask, writeTaken, type Claim, type TaskFileError, type TaskRecord } from "../../entities/backlog/index"
import { type DispatchConfig, machinePriorityOrder, type Project } from "../../shared/config/index"
import { type Placed, placeTask, readRoom } from "./beat-place"

interface GuardContext {
  readonly root: string
  readonly config: DispatchConfig
  readonly projects: ReadonlyArray<Project>
  readonly overloaded: ReadonlyMap<string, string>
  readonly live: Array<{ readonly machine: string; readonly slots: number; busy: number }>
}

type ClaimGuard =
  | { readonly kind: "ready"; readonly place: Placed; readonly claim: Claim }
  | Extract<BeatAction, { readonly kind: "given-back" }>

export const guardClaim = Effect.fnUntraced(function*(
  context: GuardContext,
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
