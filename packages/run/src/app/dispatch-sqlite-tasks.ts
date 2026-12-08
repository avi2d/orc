import { Effect, type FileSystem, type Path, Result } from "effect"
import { BacklogError, childCount, fullPrUrl, landedClosing } from "../entities/backlog/index"
import type { DispatchStore, DispatchStoreError, StoreResult, TaskRecord } from "../entities/dispatch-store/index"
import { circularDependency, type AddPlace, type EditTask, priorityLine, readTaskText, refusedLinks, titleOf } from "../features/backlog-planning/index"
import type { DispatchArgs } from "./dispatch-args"
import { sqliteSnapshot } from "./dispatch-sqlite-inbox"
import { questionsFor, refuse, taskById, taskRef } from "./dispatch-sqlite-records"
import { commitClose, dependencyRefusal, drop, update, waiting, withRevision } from "./dispatch-sqlite-write"

type Of<K extends DispatchArgs["kind"]> = Extract<DispatchArgs, { readonly kind: K }>

export const editSqlite = (store: DispatchStore, args: EditTask, place: AddPlace): Effect.Effect<string, BacklogError | DispatchStoreError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function*() {
    const expected = yield* Effect.fromResult(taskById(store, args.id))
    const { from, body } = yield* readTaskText(args.task, place, "orc backlog edit")
    const title = titleOf(body)
    if (title === "") return yield* new BacklogError({ detail: from + " holds no title" })
    yield* Effect.fromResult(withRevision(store, expected, (tx, fresh) => Result.gen(function*() {
      yield* waiting(fresh, "is edited", true)
      yield* tx.updateTask(fresh.revision, { ...fresh, revision: fresh.revision + 1, title, body })
    })))
    return "edited " + args.id + ": " + title
  })

export const dependSqlite = (store: DispatchStore, args: Of<"DependTask">, at: string): StoreResult<string> =>
  update(store, args.id, (tx, fresh) => Result.gen(function*() {
    yield* waiting(fresh, "takes other dependencies", true)
    const questions = yield* questionsFor(tx, fresh)
    if (questions.some(({ record, display }) => record.state.kind === "open" && display.role === "parked")) {
      return yield* refuse(args.id + " is parked for the owner's answer, and only a new or held task takes other dependencies")
    }
    const { tasks } = yield* sqliteSnapshot(tx, at)
    const blocked = refusedLinks(null, args.dependsOn, tasks) ?? circularDependency(args.id, args.dependsOn, tasks)
    if (blocked !== null) return yield* refuse(blocked)
    const waits = args.dependsOn.length === 0 ? "no task" : args.dependsOn.join(", ")
    if (fresh.dependsOn.length === args.dependsOn.length && fresh.dependsOn.every(({ homeId, taskId }, i) => homeId === fresh.homeId && taskId === args.dependsOn[i])) {
      return args.id + " already waits on " + waits
    }
    yield* tx.updateTask(fresh.revision, { ...fresh, revision: fresh.revision + 1, dependsOn: args.dependsOn.map((id) => taskRef(fresh.homeId, id)) })
    return args.id + " now waits on " + waits
  }))

export const prioritizeSqlite = (store: DispatchStore, { id, priority }: Of<"PrioritizeTask">): StoreResult<string> =>
  update(store, id, (tx, task) => Result.gen(function*() {
    yield* waiting(task, "takes a priority")
    if (task.priority === priority) return priorityLine(id, priority, "unchanged")
    yield* tx.updateTask(task.revision, { ...task, revision: task.revision + 1, priority })
    return priorityLine(id, priority, "set")
  }))

export const closeSqlite = (store: DispatchStore, { id, outcome, reason }: Of<"CloseTask">, at: string): StoreResult<string> =>
  Result.gen(function*() {
    const expected = yield* taskById(store, id)
    if (expected.kind === "decision") {
      return yield* (outcome === "done" ? refuse(id + " is a decision, so it closes done only by its answer: orc backlog answer " + id + " <words>")
        : drop(store, id, reason.trim() === "" ? "the owner dropped the decision" : reason, at))
    }
    return yield* withRevision(store, expected, (tx, task) => Result.gen(function*() {
      if (task.state.kind !== "assigned") return yield* refuse(id + " is " + task.state.kind + ", and only a started task closes")
      const display = (yield* tx.taskDisplay(id)) ?? {}
      if (display.claim === undefined || display.started === undefined) return yield* refuse(id + " has no confirmed start")
      yield* commitClose(tx, task, { outcome, reason }, { ...display, closedAt: at })
      return "closed " + id + " " + outcome
    }))
  })

export const closeLandedSqlite = (store: DispatchStore, { id, pr }: Of<"CloseLandedTask">, at: string): StoreResult<string> =>
  update(store, id, (tx, task) => Result.gen(function*() {
    const url = fullPrUrl(pr)
    if (url === null) return yield* refuse("orc backlog close --landed-in takes the full URL of the merged PR")
    const display = (yield* tx.taskDisplay(id)) ?? {}
    if (task.state.kind !== "waiting" || task.kind === "decision" || display.parked === undefined) {
      return yield* refuse(id + " is not a parked task in the new backlog, so it cannot close with --landed-in")
    }
    const { outcome, reason, landedIn } = landedClosing(url)
    yield* commitClose(tx, task, { outcome, reason }, { ...display, landedIn, closedAt: at })
    return "closed " + id + " done: " + reason
  }))

export const markPostedSqlite = (store: DispatchStore, id: string, at: string): StoreResult<string> =>
  update(store, id, (tx, task) => Result.gen(function*() {
    if (task.state.kind !== "closed") return yield* refuse(id + " is not closed")
    const display = (yield* tx.taskDisplay(id)) ?? {}
    if (display.postedAt !== undefined) return "already posted " + id
    yield* tx.updateTask(task.revision, { ...task, revision: task.revision + 1 })
    yield* tx.putTaskDisplay(id, { ...display, postedAt: at })
    return "posted " + id
  }))

export const dropChildSqlite = (store: DispatchStore, { parent, child }: Of<"DropChild">, at: string, merged: ReadonlySet<string>): StoreResult<string> =>
  update(store, child, (tx, task) => Result.gen(function*() {
    const { tasks } = yield* sqliteSnapshot(tx, at)
    const record = tasks.find((candidate) => candidate.spec.id === parent)
    if (record?.spec.kind !== "parent") return yield* refuse(parent + " has no plan")
    if (task.parent?.taskId !== parent || task.parent.homeId !== task.homeId) return yield* refuse(child + " is not a child of " + parent)
    yield* waiting(task, "leaves the plan", true)
    const display = (yield* tx.taskDisplay(child)) ?? {}
    if (display.parked !== undefined) return yield* refuse(child + " is parked, and only a child that never ran leaves the plan")
    const candidates: ReadonlyArray<TaskRecord> = yield* tx.listCurrentTasks()
    const blocked = dependencyRefusal(task, candidates)
    if (blocked !== null) return yield* refuse(blocked)
    yield* commitClose(tx, task, { outcome: "dropped", reason: "removed from the plan" }, { ...display, closedAt: at, removedFromPlan: true })
    const left = childCount(record, tasks.filter(({ spec }) => spec.id !== child), merged)
    return "dropped " + child + " from the plan of " + parent + ", which now waits on " + left.total + " children, " + left.done + " of them done"
  }))
