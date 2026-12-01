import { readTextFile } from "herdr"
import type { Card } from "./agents"
import { type Chosen, runPane } from "./agents-target"
import { type Guard, child, fields, literal, ok } from "./guard"
import type { Show } from "./guard-show"
import { type Reading, readJson } from "./orc-read"
import { type RunReview, readRunReview } from "./run-review"

export type RunPanel = { readonly of: string } & (
  | { readonly kind: "report"; readonly reading: Reading<string | null> }
  | { readonly kind: "review"; readonly reading: Reading<RunReview> }
)

const maxFixRounds: Guard<number | null> = (value, at) => {
  const doc = fields(value, at)
  if (doc.kind === "refused") return doc
  const schema = literal(doc.value, "schema", at, "orc.app.settings.v1")
  if (schema.kind === "refused") return schema
  let field: unknown = doc.value
  let path = at
  for (const key of ["config", "value", "review", "maxFixRounds", "value"]) {
    const record = fields(field, path)
    if (record.kind === "refused") return ok(null)
    field = record.value[key]
    path = child(path, key)
  }
  return ok(typeof field === "number" && Number.isSafeInteger(field) && field >= 1 ? field : null)
}

const readFixLimit = async (): Promise<number | null> => {
  const reading = await readJson("orc", ["app", "settings", "--json"], maxFixRounds)
  return reading.kind === "ok" ? reading.value : null
}

export const readRunPanel = async (of: string, card: Card, target: Chosen | null, show: Show): Promise<RunPanel | null> => {
  const pane = runPane(card)
  if (pane === "ship" && (target?.kind === "review" || target?.kind === "review-turns" || target?.kind === "review-turn")) {
    const limit = card.delivery === "orc" && show.ended === null ? await readFixLimit() : null
    return { of, kind: "review", reading: { kind: "ok", value: await readRunReview(show, card.delivery, readTextFile, limit) } }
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
