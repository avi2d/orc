import { Effect, FileSystem } from "effect"
import { taskBranch } from "../../../packages/run/src/entities/backlog/index"
import { openRunDeaths } from "../../../packages/run/src/entities/attention/index"
import { fixtureTime, situations, type Stage } from "./manifest"
import { machine } from "./seed-config"
import { writeRun } from "./seed-run"
import { claim, task, writeTask } from "./seed-task"

export const seedRunDeath = Effect.fnUntraced(function*(home: string, stage: Stage, fixture: "run-died" | "run-died-unknown" = "run-died") {
  const at = (minutes: number) => fixtureTime(fixture, minutes)
  const { task: taskId, run: runId } = situations[fixture]
  const known = fixture === "run-died"
  const backlog = home + "/backlog"
  const record = task(taskId, "Restore the plant catalogue export", "Create a CSV download of the plant catalogue.", at(-48))
  const claimed = claim(at(-22))
  const started = { at: at(-20), log: backlog + "/logs/" + taskId + ".log" }
  const reason = known ? "The login expired." : "The process exited without a report."
  yield* writeTask(backlog, {
    ...record,
    state: stage === "before" ? { kind: "started", claim: claimed, started } : {
      kind: "closed", claim: claimed, closedAt: at(-8), postedAt: null,
      closing: { outcome: "failed", started, reason, pr: null, report: null }
    }
  })
  const run = yield* writeRun(home, record, {
    id: runId, branch: taskBranch(record.spec.id), started: started.at,
    end: stage === "before" ? { status: "running" } : { status: "failed", ended: at(-8), reason },
    log: stage === "before" ? "Reading the catalogue." : "Reading the catalogue.\nThe worker process exited."
  })
  if (stage === "after") {
    const fs = yield* FileSystem.FileSystem
    yield* fs.makeDirectory(backlog + "/logs", { recursive: true })
    yield* fs.writeFileString(started.log, [
      `queued ${taskId} as pueue task 42 in group fixture`,
      `queued ${taskId} as pueue task 42 in group fixture`,
      "The export did not finish."
    ].join("\n"))
    yield* openRunDeaths(backlog, [{
      kind: "closed", task: taskId, machine, outcome: "failed", reason: known ? reason : "", pr: null, report: null,
      ...(known ? { signInNeeded: { provider: "claude", account: null } } : {}),
      remoteRun: { id: runId, through: ["orc"] }
    }], at(-7))
  }
  return { tasks: [record.spec.id], runs: [run] }
})
