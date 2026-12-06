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

const sameRoute = (route: Route, command: string, args: ReadonlyArray<string>): boolean =>
  route.command === command && route.args.length === args.length && route.args.every((word, index) => word === args[index])

const refusedReply: Reply = { code: 126, stdout: "", stderr: "Read-only fixture: command refused." }

const knownReply = (reads: ReadonlyArray<SavedReply>, command: string, args: ReadonlyArray<string>): Reply | undefined =>
  reads.find((route) => sameRoute(route, command, args))?.reply

export const savedReply = (reads: ReadonlyArray<SavedReply>, command: string, args: ReadonlyArray<string>): Reply =>
  knownReply(reads, command, args) ?? refusedReply

export const unknownReadsFile = "fixture-unknown-reads.json"
export const phaseFile = "fixture-phase"

export const readFailure = "The Orc home folder is locked by another process."

type ReadStep = "saved" | "pending" | "failed" | "unavailable" | Reply

// The driver advances the phase; a phase past the last step keeps the last step.
export interface ReadPlan {
  readonly route: Route
  readonly phases: readonly [ReadStep, ...ReadStep[]]
}

export type PlannedAnswer =
  | { readonly kind: "reply"; readonly reply: Reply }
  | { readonly kind: "pending" | "unavailable" | "unknown" }

export const plannedAnswer = (
  reads: ReadonlyArray<SavedReply>, plans: ReadonlyArray<ReadPlan>, phase: number, command: string, args: ReadonlyArray<string>
): PlannedAnswer => {
  const plan = plans.find(({ route }) => sameRoute(route, command, args))
  const step = plan === undefined ? "saved" : plan.phases[Math.min(phase, plan.phases.length - 1)] ?? plan.phases[0]
  if (typeof step !== "string") return { kind: "reply", reply: step }
  switch (step) {
    case "pending":
    case "unavailable": return { kind: step }
    case "failed": return { kind: "reply", reply: { code: 1, stdout: "", stderr: readFailure } }
    case "saved": {
      const reply = knownReply(reads, command, args)
      return reply === undefined ? { kind: "unknown" } : { kind: "reply", reply }
    }
  }
}

export const uninstalledPlans = (reads: ReadonlyArray<SavedReply>, plans: ReadonlyArray<ReadPlan>): ReadonlyArray<string> =>
  plans.filter(({ route }) => knownReply(reads, route.command, route.args) === undefined)
    .map(({ route }) => [route.command, ...route.args].join(" "))
