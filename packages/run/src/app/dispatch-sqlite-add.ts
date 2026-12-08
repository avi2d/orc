import { Effect, type FileSystem, type Path, Result } from "effect"
import type { ChildProcessSpawner } from "effect/process"
import { BacklogError, backlogRoot, childBody, parentBody, type SplitPlan, splitEventText } from "../entities/backlog/index"
import type { DispatchStore, DispatchStoreError, DispatchTransaction, StoreResult, TaskRecord } from "../entities/dispatch-store/index"
import { recordEvent } from "../entities/events/index"
import { addedLine, addedProject, type AddPlace, type AddTask, planIntake, planNote, readTaskText, refusedLinks, titleOf } from "../features/backlog-planning/index"
import type { ConfigError } from "../shared/config/index"
import { taskIdPattern } from "../shared/lib/index"
import { boardTask, questionsFor, refuse, taskRef, tasksInOrder } from "./dispatch-sqlite-records"

type NewTask = TaskRecord & { readonly state: { readonly kind: "waiting" } }

const insert = (tx: DispatchTransaction, spec: NewTask): StoreResult<NewTask> => Result.map(tx.insertTask(spec), () => spec)

const addPlan = (tx: DispatchTransaction, task: NewTask, nextId: () => string, plan?: SplitPlan): StoreResult<ReadonlyArray<NewTask>> =>
  Result.gen(function*() {
    if (plan === undefined) return [yield* insert(tx, task)]
    const parent = yield* insert(tx, { ...task, kind: "parent", internal: false, split: { by: "intake", reason: plan.reason.trim() }, body: parentBody(task, plan.done) })
    const children: Array<NewTask> = []
    for (const child of plan.children) {
      const after = [...new Set(child.after)].flatMap((number) => {
        const known = children.at(number - 1)
        return known === undefined ? [] : [taskRef(task.homeId, known.taskId)]
      })
      children.push(yield* insert(tx, {
        ...task, taskId: nextId(), kind: "ship", title: child.title.trim(), parent: taskRef(task.homeId, parent.taskId),
        body: childBody(child, { id: parent.taskId, title: parent.title }), dependsOn: [...task.dependsOn, ...after]
      }))
    }
    return [parent, ...children]
  })

const allocate = (tx: DispatchTransaction, args: AddTask): StoreResult<number> =>
  Result.gen(function*() {
    const all = yield* tasksInOrder(tx)
    const board = []
    let highest = 0
    for (const task of all) {
      const split = taskIdPattern.exec(task.taskId)
      if (split !== null && (split[1] === args.project || task.project === args.project)) highest = Math.max(highest, Number(split[2]))
      const display = (yield* tx.taskDisplay(task.taskId)) ?? {}
      if (!display.removedFromPlan) board.push(yield* boardTask(task, display, yield* questionsFor(tx, task)))
    }
    const blocked = refusedLinks(args.parent, args.dependsOn, board)
    if (blocked !== null) return yield* refuse(blocked)
    return Math.max(highest + 1, (yield* tx.nextTaskNumber(args.project)) ?? 1)
  })

export const addSqlite = (store: DispatchStore, args: AddTask, place: AddPlace, at: string): Effect.Effect<string, BacklogError | ConfigError | DispatchStoreError, FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function*() {
    const root = backlogRoot(place.home)
    const project = yield* addedProject(root, args)
    const { from, body } = yield* readTaskText(args.task, place, "orc backlog add")
    const title = titleOf(body)
    if (title === "") return yield* new BacklogError({ detail: from + " holds no text" })
    const plan = args.taskKind === "ship" && args.parent === null ? yield* planIntake(place.home, body) : { kind: "off" as const }
    const split = plan.kind === "planned" && plan.plan.plan === "split" ? plan.plan : undefined
    const { homeId } = store
    const records = yield* Effect.fromResult(store.transaction((tx) => Result.gen(function*() {
      let next = yield* allocate(tx, args)
      const nextId = () => args.project + "-" + next++
      const created = yield* addPlan(tx, {
        schema: "orc.task.v1", homeId, taskId: nextId(), revision: 1, project: project.name, kind: args.taskKind, title,
        body, created: Date.parse(at), priority: args.priority, internal: args.internal, machine: args.machine,
        parent: args.parent === null ? null : taskRef(homeId, args.parent), dependsOn: args.dependsOn.map((id) => taskRef(homeId, id)),
        split: null, state: { kind: "waiting" }, hold: null
      }, nextId, split)
      yield* tx.putNextTaskNumber(args.project, next)
      return yield* Result.all(created.map((record) => boardTask(record, {}, [])))
    })))
    const [parent, ...children] = records
    if (split !== undefined) {
      yield* recordEvent(root, { key: parent.spec.id + ".split", at, text: splitEventText({ parent, children }, "intake", split.reason.trim()) })
    }
    return records.map(addedLine).join("\n") + (split === undefined ? planNote(plan) : "")
  })
