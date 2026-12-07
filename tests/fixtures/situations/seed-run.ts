import { Effect, FileSystem } from "effect"
import { runDirFor, type TaskRecord } from "../../../packages/run/src/entities/backlog/index"
import { openDatabase, recordEvidence, recordRun, recordStep } from "../../../packages/run/src/entities/run-history/index"
import { machine } from "./seed-config"

type RunEnd =
  | { readonly status: "running" }
  | { readonly status: "succeeded"; readonly ended: string }
  | { readonly status: "failed" | "stopped"; readonly ended: string; readonly reason: string }

export interface RunSeed {
  readonly id: string
  readonly branch: string
  readonly started: string
  readonly end: RunEnd
  readonly log: string
  readonly worktree?: string
}

export const writeRun = Effect.fnUntraced(function*(home: string, task: TaskRecord, run: RunSeed) {
  const fs = yield* FileSystem.FileSystem
  const dir = runDirFor(home, run.id)
  const taskFile = dir + "/task.md"
  const logFile = dir + "/agent.log"
  yield* fs.makeDirectory(dir, { recursive: true })
  yield* fs.writeFileString(taskFile, "# " + task.spec.title + "\n\n" + task.spec.body + "\n")
  yield* fs.writeFileString(logFile, run.log + "\n")
  return yield* Effect.acquireUseRelease(openDatabase(home), (db) => Effect.gen(function*() {
    const ended = run.end.status === "running" ? null : run.end.ended
    const stepStatus = run.end.status === "running" ? "running" : run.end.status === "succeeded" ? "passed" : "failed"
    yield* recordRun(db, {
      id: run.id, branch: run.branch, project: task.spec.project, task: task.spec.id, taskFile,
      machine, kind: task.spec.kind, status: run.end.status, started: run.started, ended,
      endReason: "reason" in run.end ? run.end.reason : null,
      worktree: run.worktree ?? null
    })
    const step = yield* recordStep(db, {
      runId: run.id, name: "implement", attempt: 1,
      status: stepStatus, started: run.started, ended
    })
    yield* recordEvidence(db, { stepId: step, path: logFile, kind: "log", direction: "out" })
    return { id: run.id, steps: [step] }
  }), (db) => Effect.sync(() => db.close()))
})
