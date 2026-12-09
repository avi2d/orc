import { Console, DateTime, Effect, type FileSystem, type Path } from "effect"
import type { PlatformError } from "effect/PlatformError"
import type { ChildProcessSpawner } from "effect/process"
import { BacklogError, backlogRoot } from "../entities/backlog/index"
import { type DispatchStore, type DispatchStoreError, OpenDispatchStoreError, openDispatchStore } from "../entities/dispatch-store/index"
import { markEventPosted, mergedIds } from "../entities/events/index"
import { attentionJson, formatAttention } from "../features/attention-list/index"
import { type AddPlace, renderPlan } from "../features/backlog-planning/index"
import { ConfigError } from "../shared/config/index"
import { backlogJson, formatBoard } from "../widgets/beat/index"
import type { DispatchArgs } from "./dispatch-args"
import { readBacklogView } from "./dispatch-backlog-view"
import { addSqlite } from "./dispatch-sqlite-add"
import { answerSqlite } from "./dispatch-sqlite-answer"
import { holdSqlite } from "./dispatch-sqlite-hold"
import { answerInbox, sqliteSnapshot } from "./dispatch-sqlite-inbox"
import { refuse } from "./dispatch-sqlite-records"
import { closeLandedSqlite, closeSqlite, dependSqlite, dropChildSqlite, editSqlite, markPostedSqlite, prioritizeSqlite } from "./dispatch-sqlite-tasks"
import { drop } from "./dispatch-sqlite-write"

type Command = Exclude<DispatchArgs, { readonly kind: "UsageError" }>

const printView = (store: DispatchStore, args: Extract<Command, { kind: "ShowAttention" | "ShowBacklog" | "ShowPlan" }>, root: string, at: string) =>
  Effect.gen(function*() {
    const { tasks, inbox } = yield* Effect.fromResult(store.transaction((tx) => sqliteSnapshot(tx, at)))
    if (args.kind === "ShowAttention") return args.json ? JSON.stringify(attentionJson(inbox.open, at, inbox.decided)) : formatAttention(inbox.open, inbox.decided, at)
    if (args.kind === "ShowPlan") return yield* renderPlan(tasks, yield* mergedIds(root), args.parent)
    const view = yield* readBacklogView(root, tasks, inbox)
    return args.json ? JSON.stringify(backlogJson(view)) : formatBoard(view)
  })

const execute = (store: DispatchStore, args: Command, place: AddPlace, at: string) => {
  const root = backlogRoot(place.home)
  switch (args.kind) {
    case "ShowBacklog":
    case "ShowAttention":
    case "ShowPlan": return printView(store, args, root, at)
    case "AddTask": return addSqlite(store, args, place, at)
    case "EditTask": return editSqlite(store, args, place)
    case "HoldTask": return Effect.fromResult(holdSqlite(store, args, at))
    case "AnswerTask": return Effect.fromResult(answerSqlite(store, args.id, args.words, at, args.expect))
    case "AnswerItem": return Effect.fromResult(answerInbox(store, args.id, args.words, at))
    case "CloseTask": return Effect.fromResult(closeSqlite(store, args, at))
    case "CloseLandedTask": return Effect.fromResult(closeLandedSqlite(store, args, at))
    case "DropTask": return Effect.fromResult(drop(store, args.id, args.reason, at))
    case "DependTask": return Effect.fromResult(dependSqlite(store, args, at))
    case "PrioritizeTask": return Effect.fromResult(prioritizeSqlite(store, args))
    case "DropChild": return Effect.flatMap(mergedIds(root), (merged) => Effect.fromResult(dropChildSqlite(store, args, at, merged)))
    case "MarkPosted": return Effect.fromResult(markPostedSqlite(store, args.id, at))
    case "MarkEventPosted": return Effect.map(markEventPosted(root, args.key), (marked) => (marked ? "posted " : "already posted ") + args.key)
    case "RecordOrigin":
    case "SendBack":
    case "NoteTask":
    case "ShowThread":
    case "StopTask":
    case "RetryTask":
    case "MergeTask":
    case "Beat":
    case "HeavyCheck":
    case "HeavyPath":
    case "HeavyWatch":
    case "HeavyWatchOnce":
    case "RunnerStart":
    case "RunnerRenew":
    case "RunnerResult":
    case "RunnerHold":
    case "RunnerKill":
    case "RunnerToken":
    case "RunnerQueue":
    case "RunnerAnswer":
    case "RunnerLoad": return Effect.fromResult(refuse("This command is not connected to the SQLite dispatcher yet: " + args.kind))
  }
}

const failure = (error: BacklogError | ConfigError | OpenDispatchStoreError | DispatchStoreError | PlatformError): string =>
  error instanceof BacklogError ? error.detail
  : error instanceof ConfigError ? error.file + ": " + error.detail
  : error instanceof OpenDispatchStoreError ? "cannot open dispatch.sqlite: " + String(error.cause)
  : error.message

export const runSqliteDispatch = (args: Command, place: AddPlace): Effect.Effect<void, string, FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.acquireUseRelease(
    openDispatchStore(place.home),
    (store) => DateTime.now.pipe(Effect.flatMap((now) => execute(store, args, place, DateTime.formatIso(now))), Effect.flatMap(Console.log)),
    (store) => Effect.sync(store.close)
  ).pipe(Effect.mapError(failure))
