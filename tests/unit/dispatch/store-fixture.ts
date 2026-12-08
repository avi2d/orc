import { afterEach } from "bun:test"
import * as BunServices from "@effect/platform-bun/BunServices"
import { Effect, Result } from "effect"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DispatchStoreError, type DispatchStore, type DispatchTransaction, openDispatchStore, type QuestionRecord, type StoreResult, type TaskRecord } from "../../../packages/run/src/entities/dispatch-store/index"

const newHome = (): string => mkdtempSync(join(tmpdir(), "orc-dispatch-"))

export const homeFactory = (): (() => string) => {
  const homes: string[] = []
  afterEach(() => {
    for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
  })
  return () => {
    const home = newHome()
    homes.push(home)
    return home
  }
}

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

export const ok = <A>(result: StoreResult<A>): A => Result.getOrThrow(result)

export const failureOf = (result: StoreResult<unknown>): string =>
  Result.match(result, { onSuccess: () => "", onFailure: (error) => error.message })

export const commit = (store: DispatchStore, write: (tx: DispatchTransaction) => void): void => {
  ok(store.transaction((tx) => Result.try({
    try: () => write(tx),
    catch: (cause) => new DispatchStoreError({ message: String(cause) })
  })))
}

export const seedQuestion = (store: DispatchStore): void => {
  const task = taskFor(store.homeId)
  commit(store, (tx) => {
    ok(tx.insertTask(task))
    ok(tx.insertQuestion(questionFor(task)))
  })
}
