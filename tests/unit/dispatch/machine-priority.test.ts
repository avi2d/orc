import { expect, test } from "bun:test"
import { Effect, Result } from "effect"
import type { TaskRecord } from "../../../packages/run/src/entities/backlog/index"
import { parseDispatchConfig, type Machine, type Project } from "../../../packages/run/src/shared/config/index"
import { placeTask, type MachineRoom } from "../../../packages/run/src/widgets/beat/beat-place"
import { spec } from "../../lib/dispatch-beat"

const task: TaskRecord = { spec: { ...spec, id: "garden-1", title: "Update the garden", project: "garden" }, hold: null, parked: null, state: { kind: "new" } }
const first = { name: "first-box", slots: 1, start: ["true"] } satisfies Machine
const second = { name: "second-box", slots: 4, start: ["true"] } satisfies Machine
const ranked = [{ ...first, priority: 1 }, { ...second, priority: 2 }]
const projects: ReadonlyArray<Project> = [{ name: "garden", checkouts: { "first-box": "/checkout/first", "second-box": "/checkout/second" } }]

const room = (firstBusy = 0, secondBusy = 0): ReadonlyArray<MachineRoom> => [
  { machine: first.name, slots: first.slots, busy: firstBusy },
  { machine: second.name, slots: second.slots, busy: secondBusy }
]

const machineFor = (
  machines: ReadonlyArray<Machine>,
  slots = room(),
  checkouts = projects,
  overloaded: ReadonlyMap<string, string> = new Map()
): string | null => {
  const result = placeTask(task, { machines }, checkouts, slots, overloaded)
  return result.kind === "place" ? result.machine.name : null
}

test("a lower priority number beats a roomier machine listed first", () => {
  expect(machineFor(ranked.toReversed())).toBe(first.name)
})

test("a full first-priority machine spills over instead of blocking a free slot", () => {
  expect(machineFor(ranked, room(1))).toBe(second.name)
})

test("an overloaded first-priority machine does not take a task", () => {
  expect(machineFor(ranked, room(), projects, new Map([[first.name, "first-box is over its load limit"]]))).toBe(second.name)
})

test("first priority cannot route a task to a machine with no checkout", () => {
  expect(machineFor(ranked, room(), [{ name: "garden", checkouts: { "second-box": "/checkout/second" } }])).toBe(second.name)
})

test("equal priorities prefer more free slots and keep file order on a slot tie", () => {
  const equal = [{ ...first, priority: 1 }, { ...second, priority: 1 }]
  expect(machineFor(equal)).toBe(second.name)
  expect(machineFor(equal, room(0, 3))).toBe(first.name)
  expect(machineFor(equal.toReversed(), room(0, 3))).toBe(second.name)
})

test("absent priorities keep the roomiest machine and the existing file-order tie break", () => {
  expect(machineFor([first, second])).toBe(second.name)
  expect(machineFor([first, second], room(0, 3))).toBe(first.name)
})

test("an unranked machine with more room does not beat a ranked machine", () => {
  expect(machineFor([second, { ...first, priority: 7 }])).toBe(first.name)
})

test("a pin is not overridden by machine priority and still permits a pin-only machine", () => {
  const pinned = { ...task, spec: { ...task.spec, machine: second.name } }
  const machines = [{ ...first, priority: 1 }, { ...second, priority: 2, pinnedOnly: true }]
  expect(placeTask(pinned, { machines }, projects, room())).toMatchObject({ kind: "place", machine: { name: second.name } })
})

test("a ranked capacity wait keeps the capacity summary even when another machine lacks a checkout", () => {
  const extra = { name: "no-checkout", slots: 3, priority: 3, start: ["true"] }
  expect(placeTask(task, { machines: [extra, ...ranked.toReversed()] }, projects, room(1, 4))).toMatchObject({
    kind: "waits",
    reason: "no machine with a checkout of garden has room (machine priority: first-box, second-box)",
    machines: [
      { kind: "rejected", code: "no-checkout", reason: "the project garden has no checkout on no-checkout" },
      { kind: "rejected", code: "capacity", reason: "second-box has no room" },
      { kind: "rejected", code: "capacity", reason: "first-box has no room" }
    ]
  })
})

test("starting on the spillover does not change the primary's rejection detail", () => {
  expect(placeTask(task, { machines: ranked }, projects, room(1))).toMatchObject({
    kind: "place",
    machine: { name: second.name },
    machines: [
      { kind: "rejected", machine: first.name, code: "capacity", reason: "first-box has no room" },
      { kind: "eligible", machine: second.name }
    ]
  })
})

test("dispatch rejects a non-positive, fractional, or non-numeric priority and names the machine", async () => {
  for (const priority of [0, -2, 1.5, "1", null]) {
    const text = JSON.stringify({
      machines: [{ ...first, priority }],
      quota: { provider: "demo", command: ["unused"], accounts: [{ name: "sample", kind: "none" }] }
    })
    const result = await Effect.runPromise(Effect.result(parseDispatchConfig("dispatch.json", text)))
    expect(Result.isFailure(result) ? result.failure.detail : null).toBe(
      "the machine first-box names the priority " + JSON.stringify(priority) + ", which is not a whole number above 0"
    )
  }
})
