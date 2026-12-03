import { Effect } from "effect"
import { taskBranch } from "../../../packages/run/src/entities/backlog/index"
import { openRunDeaths } from "../../../packages/run/src/entities/attention/index"
import { fixtureTime, situations, type Stage } from "./manifest"
import { machine } from "./seed-config"
import { writeRun } from "./seed-run"
import { claim, task, writeTask } from "./seed-task"

const at = (minutes: number) => fixtureTime("run-died", minutes)

export const seedRunDeath = Effect.fnUntraced(function*(home: string, stage: Stage) {
  const backlog = home + "/backlog"
  const record = task(situations["run-died"].task, "Restore the plant catalogue export", "Create a CSV download of the plant catalogue.", at(-48))
  const claimed = claim(at(-22))
  const started = { at: at(-20), log: backlog + "/logs/garden-1.log" }
  const reason = "The process exited before it wrote a report."
  yield* writeTask(backlog, {
    ...record,
    state: stage === "before" ? { kind: "started", claim: claimed, started } : {
      kind: "closed", claim: claimed, closedAt: at(-8), postedAt: null,
      closing: { outcome: "failed", started, reason, pr: null, report: null }
    }
  })
  const run = yield* writeRun(home, record, {
    id: situations["run-died"].run, branch: taskBranch(record.spec.id), started: started.at,
    end: stage === "before" ? { status: "running" } : { status: "failed", ended: at(-8), reason },
    log: stage === "before" ? "Reading the catalogue." : "Reading the catalogue.\nThe worker process exited."
  })
  if (stage === "after") {
    yield* openRunDeaths(backlog, [{
      kind: "closed", task: record.spec.id, machine, outcome: "failed", reason, pr: null, report: null
    }], at(-7))
  }
  return { tasks: [record.spec.id], runs: [run] }
})
