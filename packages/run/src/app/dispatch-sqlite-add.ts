import { Effect, Result } from "effect"
import { BacklogError, backlogPaths, backlogRoot, childBody, parentBody, type SplitPlan, splitEventText } from "../entities/backlog/index"
import type { DispatchStore, DispatchTransaction, StoreResult, TaskRecord } from "../entities/dispatch-store/index"
import { recordEvent } from "../entities/events/index"
import { addedLine, type AddPlace, type AddTask, planIntake, planNote, readTaskText, refusedLinks, titleOf } from "../features/backlog-planning/index"
import { checkoutOn, readDispatchConfig, readProjects } from "../shared/config/index"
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
        const known = children[number - 1]
        return known === undefined ? [] : [taskRef(task.homeId, known.taskId)]
      })
      children.push(yield* insert(tx, {
        ...task, taskId: nextId(), kind: "ship", title: child.title.trim(), parent: taskRef(task.homeId, parent.taskId),
        body: childBody(child, { id: parent.taskId, title: parent.title }), dependsOn: [...task.dependsOn, ...after]
      }))
    }
    return [parent, ...children]
  })

const allocate = (tx: DispatchTransaction, args: AddTask): StoreResult<() => string> =>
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
    return () => args.project + "-" + ++highest
  })

export const addSqlite = (store: DispatchStore, args: AddTask, place: AddPlace, at: string) =>
  Effect.gen(function*() {
    const root = backlogRoot(place.home)
    const paths = backlogPaths(root)
    const config = yield* readDispatchConfig(paths.dispatchConfig)
    const project = (yield* readProjects(paths.projects, config.machines)).find(({ name }) => name === args.project)
    if (project === undefined) return yield* new BacklogError({ detail: "the project " + args.project + " is not in " + paths.projects })
    if (args.machine !== null && checkoutOn(project, args.machine) === null) {
      return yield* new BacklogError({ detail: "the project " + args.project + " has no checkout on " + args.machine + " in " + paths.projects })
    }
    const { from, body } = yield* readTaskText(args.task, place, "orc backlog add")
    const title = titleOf(body)
    if (title === "") return yield* new BacklogError({ detail: from + " holds no text" })
    const plan = args.taskKind === "ship" && args.parent === null ? yield* planIntake(place.home, body) : { kind: "off" as const }
    const split = plan.kind === "planned" && plan.plan.plan === "split" ? plan.plan : undefined
    const { homeId } = store
    const records = yield* Effect.fromResult(store.transaction((tx) => Result.gen(function*() {
      const nextId = yield* allocate(tx, args)
      const created = yield* addPlan(tx, {
        schema: "orc.task.v1", homeId, taskId: nextId(), revision: 1, project: project.name, kind: args.taskKind, title,
        body, created: Date.parse(at), priority: args.priority, internal: args.internal, machine: args.machine,
        parent: args.parent === null ? null : taskRef(homeId, args.parent), dependsOn: args.dependsOn.map((id) => taskRef(homeId, id)),
        split: null, state: { kind: "waiting" }, hold: null
      }, nextId, split)
      return yield* Result.all(created.map((record) => boardTask(record, {}, [])))
    })))
    const [parent, ...children] = records
    if (parent !== undefined && split !== undefined) {
      yield* recordEvent(root, { key: parent.spec.id + ".split", at, text: splitEventText({ parent, children }, "intake", split.reason.trim()) })
    }
    return records.map(addedLine).join("\n") + (split === undefined ? planNote(plan) : "")
  })
