import { Effect } from "effect"
import { fixtureTime, type Stage } from "./manifest"
import { claim, task, writeTask } from "./seed-task"

export const archiveProject = "archive"

const at = (minutes: number) => fixtureTime("board-inventory", minutes)

export const seedBoardInventory = Effect.fnUntraced(function*(home: string, stage: Stage) {
  if (stage === "before") return { tasks: [], runs: [] }
  const backlog = home + "/backlog"
  const planned = task("garden-11", "Label the seed trays", "Label the seed trays\n\nAdd a label to each tray.", at(-45))
  const active = task("garden-12", "Water the seedlings", "Check the soil after watering.", at(-30))
  const closed = task("archive-1", "Scan the index cards", "Store the scans by date.", at(-15))
  const started = { at: at(-12), log: backlog + "/logs/" + closed.spec.id + ".log" }
  yield* writeTask(backlog, planned)
  yield* writeTask(backlog, { ...active, state: {
    kind: "started", claim: claim(at(-20)), started: { at: at(-18), log: backlog + "/logs/" + active.spec.id + ".log" }
  } })
  yield* writeTask(backlog, { ...closed, spec: { ...closed.spec, project: archiveProject }, state: {
    kind: "closed", claim: claim(at(-14)), closedAt: at(-3), postedAt: null,
    closing: { outcome: "done", started, reason: "Scans filed by date.", pr: null, report: null }
  } })
  return { tasks: [planned.spec.id, active.spec.id, closed.spec.id], runs: [] }
})
