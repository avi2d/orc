import { Effect, type FileSystem, type Path } from "effect"
import { backlogPaths, type BacklogError, type TaskRecord } from "../entities/backlog/index"
import type { AttentionSnapshot } from "../entities/attention/index"
import { mergedIds, taskPrState, unpostedEvents } from "../entities/events/index"
import { type ConfigError, type DispatchConfig, readDispatchConfig, readProjects } from "../shared/config/index"
import { type BacklogView, deciderOwnership, type ProjectList, readBeatWaits, readRoom, type RoomList } from "../widgets/beat/index"

type ConfigReading = { readonly kind: "read"; readonly config: DispatchConfig } | { readonly kind: "unread"; readonly reason: string }
const unreadConfig = (error: ConfigError) => ({ kind: "unread" as const, reason: error.file + ": " + error.detail })

export const readBacklogView = (root: string, tasks: ReadonlyArray<TaskRecord>, attention: AttentionSnapshot): Effect.Effect<BacklogView, BacklogError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function*() {
    const paths = backlogPaths(root)
    const reading = yield* readDispatchConfig(paths.dispatchConfig).pipe(
      Effect.map((config): ConfigReading => ({ kind: "read", config })),
      Effect.catchTag("ConfigError", (error) => Effect.succeed<ConfigReading>(unreadConfig(error)))
    )
    const events = yield* unpostedEvents(root)
    const merged = yield* mergedIds(root)
    const prStates = new Map(yield* Effect.forEach(tasks, (task) => Effect.map(taskPrState(root, task), (state) => [task.spec.id, state] as const)))
    const beatWaits = yield* readBeatWaits(root)
    const deciderOwns = deciderOwnership(attention)
    if (reading.kind === "unread") {
      return { tasks, events, projects: reading, room: reading, merged, prStates, beatWaits, deciderOwns }
    }
    const projects = yield* readProjects(paths.projects, reading.config.machines).pipe(
      Effect.map((list): ProjectList => ({ kind: "read", projects: list })),
      Effect.catchTag("ConfigError", (error) => Effect.succeed<ProjectList>(unreadConfig(error)))
    )
    const room: RoomList = { kind: "read", room: readRoom(reading.config.machines, tasks) }
    return { tasks, events, projects, room, merged, prStates, beatWaits, deciderOwns }
  })
