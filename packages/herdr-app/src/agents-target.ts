import { type Card, approvalOf, lastTab, recordedStatus } from "./agents"
import { fields, number } from "./guard"
import type { ShownStep } from "./guard-show"

export type RunPane = "ship" | "report" | "legacy"
type Primary = "thread" | "agent" | "review" | "report" | "approve"

export type Chosen =
  | { readonly kind: Primary | "review-turns" }
  | { readonly kind: "step" | "review-turn"; readonly id: number }

interface AgentsStart {
  readonly selectedKey: string | null
  readonly chosen: Chosen | null
  readonly snapshotTime: number | null
}

export const initialAgents = (props: unknown): AgentsStart => {
  const parsed = fields(props, "props")
  if (parsed.kind !== "ok") return { selectedKey: null, chosen: null, snapshotTime: null }
  const run = parsed.value["initialThreadRun"]
  const clock = number(parsed.value, "snapshotTime", "props")
  return {
    selectedKey: typeof run === "string" ? run : null,
    chosen: typeof run === "string" ? { kind: "thread" } : null,
    snapshotTime: clock.kind === "ok" ? clock.value : null
  }
}

export const runPane = ({ kind, runId, delivery }: Pick<Card, "kind" | "runId" | "delivery">): RunPane =>
  runId === null ? "legacy" : kind === "ship" || (kind === null && delivery !== null) ? "ship"
    : kind === "scout" || kind === "task" ? "report" : "legacy"

const stepChoice = (card: Card, steps: ReadonlyArray<ShownStep>): Chosen | null => {
  const failed = card.standing.status === "Failed" ? steps.filter((step) => recordedStatus(step.status, card.standing.status) === "failed").at(-1) : undefined
  const step = failed ?? steps.at(-1)
  return step === undefined ? null : { kind: "step", id: step.id }
}

export const agentStep = (target: Chosen | null, steps: ReadonlyArray<ShownStep>): ShownStep | null => {
  if (target?.kind === "agent") return steps.filter((step) => step.name === "implement").at(-1) ?? steps.filter((step) => step.name !== "review").at(-1) ?? null
  if (target?.kind === "step" || target?.kind === "review-turn") return steps.find((step) => step.id === target.id) ?? null
  return null
}

export const primaryOf = (target: Chosen | null, pane: RunPane): Primary | null => {
  if (target?.kind === "review-turn" || target?.kind === "review-turns") return "review"
  if (target?.kind === "step") return pane === "legacy" ? null : "agent"
  return target?.kind ?? null
}

const valid = (card: Card, pane: RunPane, chosen: Chosen, steps: ReadonlyArray<ShownStep>): boolean => {
  switch (chosen.kind) {
    case "thread": return true
    case "agent": return pane !== "legacy"
    case "approve": return pane === "legacy" && lastTab(card) !== null
    case "report": return pane === "report"
    case "review":
    case "review-turns": return pane === "ship"
    case "review-turn": return pane === "ship" && steps.some((step) => step.id === chosen.id && step.name === "review")
    case "step": return steps.some((step) => step.id === chosen.id && (pane === "legacy" || step.name !== "review"))
  }
}

export const targetOf = (card: Card, chosen: Chosen | null, steps: ReadonlyArray<ShownStep>): Chosen | null => {
  const pane = runPane(card)
  if (chosen !== null && valid(card, pane, chosen, steps)) return chosen
  if (approvalOf(card) !== null || (card.standing.status === "Done" && lastTab(card) !== null)) {
    return { kind: pane === "ship" ? "review" : "approve" }
  }
  if (card.standing.status === "Awaiting you" || card.runId === null) return { kind: "thread" }
  if (pane === "report" && card.standing.status === "Done") return { kind: "report" }
  if (pane === "ship" && steps.some((step) => step.name === "review")) return { kind: "review" }
  return stepChoice(card, steps) ?? (pane === "legacy" ? null : { kind: "agent" })
}
