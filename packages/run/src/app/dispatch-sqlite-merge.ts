import { Effect, Result } from "effect"
import { BacklogError, type MergeRecord } from "../entities/backlog/index"
import type { DispatchStore, StoreResult, TaskDisplay } from "../entities/dispatch-store/index"
import { mergeFrom, type MergeError, type MergeRepository, type MergeRequirements, type MergeState } from "../features/merging-a-pr/index"
import type { DispatchArgs } from "./dispatch-args"
import { boardTask, questionsFor, refuse, taskById } from "./dispatch-sqlite-records"
import { update } from "./dispatch-sqlite-write"

const read = <A>(query: () => StoreResult<A>) => Effect.suspend(() =>
  Effect.fromResult(query()).pipe(Effect.mapError(({ message }) => new BacklogError({ detail: message }))))

const writeDisplay = (store: DispatchStore, id: string, write: (display: TaskDisplay) => StoreResult<TaskDisplay>) =>
  read(() => update(store, id, (tx, task) => Result.gen(function*() {
    if (task.state.kind !== "closed") return yield* refuse(id + " changed while orc merge was running")
    const display = (yield* tx.taskDisplay(id)) ?? {}
    const next = yield* write(display)
    yield* tx.putTaskDisplay(id, next)
  })))

const withStage = ({ merge: _merge, ...display }: TaskDisplay, merge: MergeRecord | null) =>
  merge === null ? display : { ...display, merge }

const mergeState = (store: DispatchStore, id: string): MergeState => ({
  writeStage: (url, merge) => writeDisplay(store, id, (display) =>
    display.pr !== url ? refuse(id + " changed while orc merge was running") : Result.succeed(withStage(display, merge))),
  readPending: read(() => Result.map(store.taskDisplay(id), (display) => display?.pendingUpdate ?? null)),
  savePending: (pending) => writeDisplay(store, id, (display) =>
    display.pr !== pending.url ? refuse(id + " changed while orc merge was running") : Result.succeed({ ...display, pendingUpdate: pending })),
  clearPending: writeDisplay(store, id, ({ pendingUpdate: _pending, ...display }) => Result.succeed(display))
})

export const mergeSqlite = (store: DispatchStore, root: string, { id, basis, noWait }: Extract<DispatchArgs, { kind: "MergeTask" }>, repository: MergeRepository): Effect.Effect<string, MergeError, MergeRequirements> =>
  mergeFrom(root, id, basis,
    () => Effect.fail(new BacklogError({ detail: "This home cannot send back the run from SQLite" })),
    read(() => store.transaction((tx) => Result.gen(function*() {
      const task = yield* taskById(store, id)
      return yield* boardTask(task, (yield* tx.taskDisplay(id)) ?? {}, yield* questionsFor(tx, task))
    }))),
    mergeState(store, id),
    { noWait }, repository
  ).pipe(Effect.map(({ message }) => message))
