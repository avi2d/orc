import { Effect, Result } from "effect"
import { BacklogError, parseTaskFile } from "../../entities/backlog/index"
import type { DispatchStore, LegacySnapshot } from "../../entities/dispatch-store/index"
import { taskIdPattern } from "../../shared/lib/index"
import { convertTask } from "./records"
import { readSource } from "./source"

export type LegacyImportReport =
  | { readonly status: "blocked"; readonly reason: string }
  | {
    readonly status: "matched"
    readonly sourceHash: string
    readonly tasks: number
    readonly questions: number
    readonly answers: number
    readonly links: number
    readonly inboxItems: number
    readonly nextNumbers: LegacySnapshot["numbers"]
  }

const nextNumbers = (records: LegacySnapshot["tasks"], reservations: ReadonlyArray<string>) => Result.gen(function*() {
  const next = new Map<string, number>()
  const entries = [
    ...records.map(({ taskId, project }) => ({ taskId, project })),
    ...reservations.map((taskId) => ({ taskId, project: undefined }))
  ]
  for (const { taskId, project } of entries) {
    const parts = taskIdPattern.exec(taskId)
    const following = Number(parts?.[2]) + 1
    if (parts === null || !Number.isSafeInteger(following)) {
      return yield* Result.fail(new BacklogError({ detail: "Cannot compute a safe next number after " + taskId }))
    }
    const key = project ?? parts[1]
    next.set(key, Math.max(following, next.get(key) ?? 1))
  }
  return Array.from(next.keys()).sort().map((project) => ({ project, next: next.get(project) ?? 1 }))
})

const importSnapshot = Effect.fnUntraced(function*(root: string, store: DispatchStore) {
  const source = yield* readSource(root)
  const seen = new Set<string>()
  const converted = yield* Effect.forEach(source.files, (file) => Effect.gen(function*() {
    const record = yield* parseTaskFile(`${file.folder}/${file.name}`, file.folder, file.text)
    if (seen.has(record.spec.id)) {
      return yield* new BacklogError({ detail: "More than one legacy record for " + record.spec.id })
    }
    seen.add(record.spec.id)
    return yield* Effect.fromResult(convertTask(record, store.homeId))
  }))
  const tasks = converted.map(({ task }) => task)
  const questions = converted.flatMap(({ rows }) => rows)
  const numbers = yield* Effect.fromResult(nextNumbers(tasks, source.reservations))
  if ((yield* readSource(root)).hash !== source.hash) {
    return yield* new BacklogError({ detail: "The legacy backlog changed during reconciliation; take a new frozen copy" })
  }
  yield* Effect.fromResult(store.importLegacySnapshot({
    sourceHash: source.hash, tasks, questions, numbers, inbox: source.inbox,
    taskDisplays: converted.map(({ display }) => display), questionDisplays: converted.flatMap(({ displays }) => displays)
  }))
  return {
    status: "matched", sourceHash: source.hash, tasks: tasks.length, questions: questions.length,
    answers: questions.filter(({ state }) => state.kind === "answered").length,
    links: tasks.reduce((count, task) => count + task.dependsOn.length + (task.parent === null ? 0 : 1), 0),
    nextNumbers: numbers, inboxItems: source.inbox.length
  } satisfies LegacyImportReport
})

// Stages a frozen legacy copy; never switches readers or writers.
export const importLegacyBacklog = (root: string, store: DispatchStore): Effect.Effect<
  LegacyImportReport, never, Effect.Services<ReturnType<typeof importSnapshot>>
> => Effect.map(Effect.result(importSnapshot(root, store)), (result): LegacyImportReport => {
  if (Result.isSuccess(result)) return result.success
  const error = result.failure
  const reason = error["_tag"] === "TaskFileError" ? `${error.file}: ${error.detail}`
    : error["_tag"] === "BacklogError" ? error.detail : error.message
  return { status: "blocked", reason }
})
