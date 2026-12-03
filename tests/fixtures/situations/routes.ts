export interface Reply {
  readonly stdout: string
  readonly stderr: string
  readonly code: number
}

export interface Route {
  readonly command: string
  readonly args: ReadonlyArray<string>
}

export interface SavedReply extends Route {
  readonly reply: Reply
}

export const resourceReports = ["subscription-overview", "machine-overview"] as const

export const isResourceReport = (command: string, args: ReadonlyArray<string>): boolean =>
  command === "orc-dash" && args.length === 2 && args[0] === "report" && resourceReports.some((report) => report === args[1])

export const orcReadRoutes = (
  tasks: ReadonlyArray<string>,
  runs: ReadonlyArray<{ readonly id: string; readonly steps: ReadonlyArray<number> }>
): ReadonlyArray<Route> => [
  { command: "orc", args: ["backlog", "--json"] },
  { command: "orc", args: ["attention", "--json"] },
  { command: "orc", args: ["runs", "--json"] },
  { command: "orc", args: ["runs", "--json", "--local"] },
  { command: "orc", args: ["app", "settings", "--json"] },
  ...tasks.map((id) => ({ command: "orc", args: ["backlog", "thread", id, "--json"] })),
  ...runs.flatMap(({ id, steps }) => [
    { command: "orc", args: ["show", id, "--json"] },
    ...steps.map((step) => ({ command: "orc", args: ["log", id, String(step)] }))
  ])
]

export const savedReply = (reads: ReadonlyArray<SavedReply>, command: string, args: ReadonlyArray<string>): Reply =>
  reads.find((route) =>
    route.command === command && route.args.length === args.length && route.args.every((word, index) => word === args[index])
  )?.reply ?? { code: 126, stdout: "", stderr: "Read-only fixture: command refused." }
