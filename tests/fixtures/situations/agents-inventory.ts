import { Effect, FileSystem } from "effect"
import { runDirFor, taskBranch } from "../../../packages/run/src/entities/backlog/index"
import { reportPathOf } from "../../../packages/run/src/entities/run-history/index"
import { seedEscalation } from "./decider-escalated"
import { fixtureTime, type Stage } from "./manifest"
import { writeRun } from "./seed-run"
import { claim, task, writeTask } from "./seed-task"

export const inventoryProject = "meadow"

const inventoryReport = {
  run: "fixture-greenhouse",
  name: "Survey the greenhouse",
  heading: "Greenhouse survey",
  body: "The south vent needs a new latch."
} as const

export const reportFile = (home: string): string => reportPathOf(runDirFor(home, inventoryReport.run))

export const seedAgentsInventory = Effect.fnUntraced(function*(home: string, stage: Stage) {
  const fs = yield* FileSystem.FileSystem
  const at = (minutes: number) => fixtureTime("agents-inventory", minutes)
  const backlog = home + "/backlog"
  const claimed = claim(at(-35))
  const running = task("garden-81", "Prune the hedge", "Clear the path beside the hedge.", at(-60))
  const finishedTask = task("garden-82", inventoryReport.name, "Inspect the vents.", at(-65))
  const finished = { ...finishedTask, spec: { ...finishedTask.spec, kind: "task" as const } }
  const started = (id: string) => ({ at: at(-30), log: backlog + "/logs/" + id + ".log" })
  yield* writeTask(backlog, { ...running, state: { kind: "started", claim: claimed, started: started(running.spec.id) } })
  yield* writeTask(backlog, {
    ...finished, state: {
      kind: "closed", claim: claimed, closedAt: at(-10), postedAt: null,
      closing: { outcome: "done", started: started(finished.spec.id), reason: "Survey saved.", pr: null, report: reportFile(home) }
    }
  })
  const active = yield* writeRun(home, running, {
    id: "fixture-hedge", branch: taskBranch(running.spec.id), started: at(-30), end: { status: "running" },
    log: "Pruning the hedge."
  })
  const complete = yield* writeRun(home, finished, {
    id: inventoryReport.run, branch: taskBranch(finished.spec.id), started: at(-30),
    end: { status: "succeeded", ended: at(-10) }, log: "Survey complete."
  })
  yield* fs.writeFileString(reportFile(home), "# " + inventoryReport.heading + "\n\n" + inventoryReport.body + "\n")
  const tasks = [running.spec.id, finished.spec.id]
  const runs = [active, complete]
  if (stage === "before") return { tasks, runs }
  const queued = task("garden-83", "Sort the seed trays", "Sort the trays by plant.", at(-5))
  yield* writeTask(backlog, queued)
  const waiting = yield* seedEscalation(home, "after")
  const otherTask = task("orchard-1", "Count the apple trees", "Count trees along the fence.", at(-60))
  const other = yield* writeRun(home, { ...otherTask, spec: { ...otherTask.spec, project: "orchard" } }, {
    id: otherTask.spec.id, branch: taskBranch(otherTask.spec.id), started: at(-30),
    end: { status: "succeeded", ended: at(-15) }, log: "Trees counted."
  })
  const meadowTask = task(inventoryProject + "-1", "Mow the meadow", "Cut the grass beside the pond.", at(-60))
  const meadow = yield* writeRun(home, { ...meadowTask, spec: { ...meadowTask.spec, project: inventoryProject } }, {
    id: meadowTask.spec.id, branch: taskBranch(meadowTask.spec.id), started: at(-30),
    end: { status: "succeeded", ended: at(-15) }, log: "Grass cut."
  })
  return { tasks: [...tasks, queued.spec.id, ...waiting.tasks], runs: [...runs, ...waiting.runs, other, meadow] }
})
