import * as BunServices from "@effect/platform-bun/BunServices"
import { Effect } from "effect"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type DispatchStore, openDispatchStore, type QuestionRecord, type TaskRecord } from "../../../packages/run/src/entities/dispatch-store/index"

export const newHome = (): string => mkdtempSync(join(tmpdir(), "orc-dispatch-"))

export const openStore = (home: string): Promise<DispatchStore> =>
  Effect.runPromise(openDispatchStore(home).pipe(Effect.provide(BunServices.layer)))

export const taskFor = (homeId: string): TaskRecord => ({
  schema: "orc.task.v1", homeId, taskId: "sample-1", revision: 1,
  project: "sample", title: "Decide whether to proceed", body: "Keep this separate from run history.",
  machine: null, internal: false, parent: null, split: null, created: 10, hold: null,
  dependsOn: [], priority: 2, kind: "ship", state: { kind: "waiting" }
})

export const closeTask = (task: TaskRecord): TaskRecord => ({
  ...task, revision: 2, state: { kind: "closed", outcome: "dropped", reason: "Duplicate" }
})

export const questionFor = (task: TaskRecord): QuestionRecord => ({
  schema: "orc.question.v1", homeId: task.homeId, taskId: task.taskId, attemptId: null,
  questionId: "overdue-hold", questionRevision: 1, text: "Keep waiting?", state: { kind: "open" }
})

export const seedQuestion = (store: DispatchStore): void => {
  const task = taskFor(store.homeId)
  store.transaction((tx) => {
    tx.insertTask(task)
    tx.insertQuestion(questionFor(task))
  })
}
