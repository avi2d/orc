import { resourceSituations } from "./resource-cases"

export const stages = ["before", "after"] as const
export type Stage = typeof stages[number]

type ExpectedState =
  | { readonly runStatus: "running" | "failed"; readonly deathReported: boolean }
  | { readonly threadEntries: ReadonlyArray<"question" | "answer"> }
  | { readonly waitsOn: string | null }
  | { readonly updateFailure: string | null }
  | { readonly questionOwner: "decider" | "user"; readonly recommendation: string | null }

interface Situation {
  readonly title: string
  readonly clock: string
  readonly focus: Stage
  readonly expected: Readonly<Record<Stage, ExpectedState>>
}

const clock = "2026-01-15T12:00:00.000Z"
const updateFailure = "The installer refused the release because its checksum did not match."

const taskSituations = {
  "run-died": {
    title: "A run died", clock, focus: "after", task: "garden-1", run: "fixture-died",
    expected: { before: { runStatus: "running", deathReported: false }, after: { runStatus: "failed", deathReported: true } }
  },
  "thread-late": {
    title: "An answer was recorded after a run stopped", clock, focus: "after", task: "garden-2", run: "fixture-late",
    expected: { before: { threadEntries: ["question"] }, after: { threadEntries: ["question", "answer"] } }
  },
  "task-held": {
    title: "A task waits on another task", clock, focus: "before", task: "garden-3", prerequisite: "garden-4",
    expected: { before: { waitsOn: "garden-4" }, after: { waitsOn: null } }
  },
  "update-failed": {
    title: "A machine update failed", clock, focus: "before",
    expected: { before: { updateFailure }, after: { updateFailure: null } }
  },
  "decider-escalated": {
    title: "The decider passed a question to the owner", clock, focus: "after", task: "garden-5", run: "fixture-escalated",
    expected: {
      before: { questionOwner: "decider", recommendation: null },
      after: { questionOwner: "user", recommendation: "Keep the announced date" }
    }
  }
} as const satisfies Readonly<Record<string, Situation & Partial<Record<"task" | "run" | "prerequisite", string>>>>

export const resourceCases = resourceSituations(clock)
export const situations = { ...taskSituations, ...resourceCases }
type TaskSituationId = keyof typeof taskSituations
export const isTaskSituationId = (value: SituationId): value is TaskSituationId => Object.hasOwn(taskSituations, value)
export type SituationId = keyof typeof situations
export const isSituationId = (value: string): value is SituationId => Object.hasOwn(situations, value)

export const fixtureTime = (id: SituationId, minutes: number): string =>
  new Date(Date.parse(situations[id].clock) + minutes * 60_000).toISOString()
