import { Effect, FileSystem } from "effect"
import { parseTaskFile, renderTaskFile, type Claim, type TaskRecord } from "../../../packages/run/src/entities/backlog/index"
import { account, machine, project } from "./seed-config"

export const task = (id: string, title: string, body: string, created: string): TaskRecord => ({
  spec: {
    id, title, body, created, project, kind: "ship", internal: false, machine: null,
    parent: null, split: null, dependsOn: [], priority: 2
  },
  hold: null, parked: null, state: { kind: "new" }
})

export const claim = (takenAt: string): Claim => ({ beat: "fixture", machine, account, takenAt })

export const writeTask = Effect.fnUntraced(function*(backlog: string, record: TaskRecord) {
  const fs = yield* FileSystem.FileSystem
  const folder = record.state.kind === "started" ? "taken" : record.state.kind
  const dir = backlog + "/" + folder
  const file = dir + "/" + record.spec.id + ".md"
  const content = renderTaskFile(record)
  yield* parseTaskFile(file, folder, content)
  yield* fs.makeDirectory(dir, { recursive: true })
  yield* fs.writeFileString(file, content)
})
