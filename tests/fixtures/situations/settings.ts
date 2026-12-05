import { Effect, FileSystem } from "effect"
import { fixtureTime, type Stage } from "./manifest"
import { machine } from "./seed-config"
import { task, writeTask } from "./seed-task"

export const dispatchMachines = (stage: Stage): readonly { readonly name: string; readonly priority?: number }[] => [
  { name: "fixture-spare" },
  { name: machine, priority: stage === "before" ? 2 : 3 },
  { name: "fixture-relay", priority: 1 }
]

export const seedSettingsWaits = Effect.fnUntraced(function*(home: string, stage: Stage) {
  const fs = yield* FileSystem.FileSystem
  const backlog = home + "/backlog"
  const on = (minutes: number) => fixtureTime("settings-waits", minutes)
  const tasks = stage === "before" ? [] : [
    task("garden-1", "Prune the pear trees", "Remove the dead branches.", on(-35)),
    task("garden-2", "Sow the spring peas", "Prepare the north bed.", on(-30))
  ]
  for (const record of tasks) yield* writeTask(backlog, record)
  const waits = tasks.map(({ spec }) => ({ task: spec.id, reason: "the token for fixture-account is unavailable" }))
  yield* fs.writeFileString(backlog + "/waits.json", JSON.stringify({ at: on(-20), waits }))
  return tasks.map(({ spec }) => spec.id)
})
