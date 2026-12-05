import { Effect, FileSystem } from "effect"
import { runDirFor, taskBranch } from "../../../packages/run/src/entities/backlog/index"
import { openRunDeaths } from "../../../packages/run/src/entities/attention/index"
import { parkForReviewerQuota } from "../../../packages/run/src/entities/parked-runs/index"
import { openDatabase, recordEvidence, recordRun, recordStep, reviewerWaitFileName } from "../../../packages/run/src/entities/run-history/index"
import { fixtureTime, type Stage } from "./manifest"
import { machine } from "./seed-config"
import { claim, task, writeTask } from "./seed-task"

export const reviewerWaitRuns = [
  { task: "garden-71", title: "Fix roses", run: "fixture-roses", status: "failed", output: "Rose checks passed." },
  { task: "garden-72", title: "Fix tulips", run: "fixture-tulips", status: "failed", output: "Tulip checks passed." },
  { task: "garden-73", title: "Fix lilies", run: "fixture-lilies", status: "stopped", output: "Lily checks passed." }
] as const

export const seedReviewerWait = Effect.fnUntraced(function*(home: string, stage: Stage) {
  const fs = yield* FileSystem.FileSystem
  const at = (minutes: number) => fixtureTime("reviewer-wait", minutes)
  const backlog = home + "/backlog"
  const model = "kimi-k3.1-pro"
  const reason = "No reviewer model has quota left."
  const stopped = stage === "after"
  yield* fs.makeDirectory(backlog + "/new", { recursive: true })
  const runs = yield* Effect.acquireUseRelease(openDatabase(home), (db) => Effect.forEach(reviewerWaitRuns, (sample, index) => Effect.gen(function*() {
    const record = task(sample.task, sample.title.replace("Fix", "Update"), "Update the garden catalogue.", at(-60))
    const started = { at: at(-20 - index), log: backlog + "/logs/" + sample.task + ".log" }
    const branch = taskBranch(sample.task)
    yield* writeTask(backlog, { ...record, state: { kind: "started", claim: claim(at(-25)), started } })
    const dir = runDirFor(home, sample.run)
    const taskFile = dir + "/task.md"
    const implementation = dir + "/implement-1.md"
    const checks = dir + "/session/checks-1.txt"
    yield* fs.makeDirectory(dir + "/session", { recursive: true })
    yield* fs.writeFileString(taskFile, "# " + sample.title + "\n\n" + record.spec.body + "\n")
    yield* fs.writeFileString(implementation, "Updated the garden catalogue.\n")
    yield* fs.writeFileString(checks, sample.output + "\n")
    yield* recordRun(db, {
      id: sample.run, branch, project: record.spec.project, task: sample.task, taskFile,
      machine, kind: "ship", delivery: "orc", status: stopped ? sample.status : "running",
      started: started.at, ended: stopped ? at(-10) : null, endReason: stopped ? reason : null
    })
    const implement = yield* recordStep(db, {
      runId: sample.run, name: "implement", attempt: 1, status: "passed",
      started: started.at, ended: at(-13), model, thinking: "high"
    })
    const check = yield* recordStep(db, {
      runId: sample.run, name: "checks", attempt: 1, status: "passed", started: at(-13), ended: at(-12)
    })
    yield* recordEvidence(db, { stepId: implement, path: implementation, kind: "evidence", direction: "out" })
    yield* recordEvidence(db, { stepId: check, path: checks, kind: "checks", direction: "out" })
    if (stopped) {
      yield* fs.writeFileString(dir + "/" + reviewerWaitFileName, JSON.stringify({
        reason, change: { writerModel: model, sandbox: "none" }, appliedSendBackIds: [], sentPerRound: [], askUserFindings: []
      }) + "\n")
      yield* parkForReviewerQuota(backlog, sample.task, sample.run, reason, at(-10))
      yield* openRunDeaths(backlog, [{
        kind: "closed", task: sample.task, machine, outcome: "failed", reason, pr: null, report: null,
        remoteRun: { id: sample.run, through: ["orc"] }
      }], at(-9))
    }
    return { id: sample.run, steps: [check] }
  })), (db) => Effect.sync(() => db.close()))
  return { tasks: reviewerWaitRuns.map(({ task: id }) => id), runs }
})
