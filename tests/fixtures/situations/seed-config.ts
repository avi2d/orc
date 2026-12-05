import { Effect, FileSystem, Schema } from "effect"
import { PueueState } from "../../../packages/run/src/shared/process/index"

export const project = "garden"
export const machine = "fixture-build"
const spare = "fixture-spare"
export const account = "fixture-account"

const file = Schema.fromJsonString(PueueState)

export const writeConfig = Effect.fnUntraced(function*(home: string, orcHome: string, additionalProjects: ReadonlyArray<string> = []) {
  const fs = yield* FileSystem.FileSystem
  const backlog = orcHome + "/backlog"
  const dispatch = {
    machines: [machine, spare].map((name) => ({ name, slots: 2, start: ["fixture-denied"] })),
    quota: { provider: "fixture", command: ["fixture-denied"], accounts: [{ name: account, kind: "none" }], floorPercent: 15 }
  }
  yield* fs.makeDirectory(backlog, { recursive: true })
  yield* fs.writeFileString(orcHome + "/config.json", JSON.stringify({ providers: [] }))
  yield* fs.writeFileString(backlog + "/dispatch.json", JSON.stringify(dispatch))
  yield* fs.writeFileString(backlog + "/projects.json", JSON.stringify({
    projects: [
      { name: project, checkouts: { [machine]: home + "/checkout", [spare]: home + "/spare" } },
      ...additionalProjects.map(name => ({ name, checkouts: { [machine]: home + "/" + name } }))
    ]
  }))
  const queue = yield* Schema.encodeEffect(file)({ tasks: {} })
  const pueue = home + "/bin/pueue"
  yield* fs.writeFileString(pueue, [
    "#!/bin/sh",
    'if [ "$#" -eq 2 ] && [ "$1" = status ] && [ "$2" = --json ]; then',
    `  printf '%s\\n' '${queue}'`,
    "else",
    "  printf '%s\\n' 'Read-only fixture: queue command refused.' >&2",
    "  exit 126",
    "fi",
    ""
  ].join("\n"))
  yield* fs.chmod(pueue, 0o700)
})
