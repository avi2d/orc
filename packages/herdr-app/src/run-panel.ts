import { readTextFile } from "herdr"
import type { Card } from "./agents"
import { type Chosen, runPane } from "./agents-target"
import type { Show } from "./guard-show"
import type { Reading } from "./orc-read"
import { type RunReview, readRunReview } from "./run-review"

export type RunPanel = { readonly of: string } & (
  | { readonly kind: "report"; readonly reading: Reading<string | null> }
  | { readonly kind: "review"; readonly reading: Reading<RunReview> }
)

export const readRunPanel = async (of: string, card: Card, target: Chosen | null, show: Show): Promise<RunPanel | null> => {
  const pane = runPane(card)
  if (pane === "ship" && (target?.kind === "review" || target?.kind === "review-turn")) {
    return { of, kind: "review", reading: { kind: "ok", value: await readRunReview(show, card.delivery, readTextFile) } }
  }
  if (pane !== "report" || target?.kind !== "report") return null
  const file = show.report
  const value = file == null ? null : await readTextFile(file).catch(() => null)
  return {
    of, kind: "report",
    reading: file != null && value === null
      ? { kind: "failed", reason: `Could not read ${file}` }
      : { kind: "ok", value }
  }
}

export const runPanelReading = (card: Card | null, steps: Reading<Show> | null, panel: RunPanel | null): {
  readonly reviewHistory: Reading<RunReview>
  readonly report: Reading<string | null>
} => {
  const active = steps?.kind === "ok" && card?.runId === panel?.of ? panel : null
  const empty = steps?.kind === "failed" ? steps : { kind: "reading" } as const
  return {
    reviewHistory: active?.kind === "review" ? active.reading : empty,
    report: active?.kind === "report" ? active.reading : empty
  }
}
