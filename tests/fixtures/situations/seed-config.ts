import { Effect, FileSystem, Schema } from "effect"
import { PueueState } from "../../../packages/run/src/shared/process/index"

export const project = "garden"
export const machine = "fixture-build"
const spare = "fixture-spare"
export const account = "fixture-account"

const file = Schema.fromJsonString(PueueState)

export const fixtureDispatch = (machines: readonly { readonly name: string; readonly priority?: number }[]): {
  readonly machines: readonly { readonly name: string; readonly priority?: number; readonly slots: number; readonly start: readonly string[] }[]
  readonly quota: { readonly provider: string; readonly command: readonly string[]; readonly accounts: readonly { readonly name: string; readonly kind: string }[]; readonly floorPercent: number }
} => ({
  machines: machines.map(entry => ({ ...entry, slots: 2, start: ["fixture-denied"] })),
  quota: { provider: "fixture", command: ["fixture-denied"], accounts: [{ name: account, kind: "none" }], floorPercent: 15 }
})

export const writeConfig = Effect.fnUntraced(function*(
  home: string, orcHome: string,
  machines: readonly { readonly name: string; readonly priority?: number }[] = [{ name: machine }, { name: spare }],
  additionalProjects: readonly string[] = []
) {
  const fs = yield* FileSystem.FileSystem
  const backlog = orcHome + "/backlog"
  yield* fs.makeDirectory(backlog, { recursive: true })
  yield* fs.writeFileString(orcHome + "/config.json", JSON.stringify({ providers: [] }))
  yield* fs.writeFileString(backlog + "/dispatch.json", JSON.stringify(fixtureDispatch(machines)))
  yield* fs.writeFileString(backlog + "/projects.json", JSON.stringify({
    projects: [project, ...additionalProjects].map((name) => ({
      name, checkouts: { [machine]: home + "/checkout-" + name, [spare]: home + "/spare-" + name }
    }))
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
