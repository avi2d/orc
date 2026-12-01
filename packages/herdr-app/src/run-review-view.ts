import { type Context, type Element, div } from "gpui-kit"
import { h_flex, v_flex } from "gpui-base"
import type { Chosen } from "./agents-target"
import { alert, button, card, checkIcon } from "./nova-orc"
import type { Palette } from "./nova-theme-values"
import type { Reading } from "./orc-read"
import { type ReviewFinding, type ReviewTurn, type RunReview, findingCount, lastPassedReview } from "./run-review"
import { speakerAvatar } from "./thread-row"

const phases = {
  pending: "Review has not started",
  "not-run": "No review was recorded",
  reviewing: "Review in progress",
  fixing: "Fixing review findings",
  checking: "Running checks after the fix",
  between: "Between review steps",
  complete: "Review complete",
  failed: "Review failed",
  interrupted: "Review stopped",
  quota: "Waiting for reviewer quota"
} satisfies Record<RunReview["phase"], string>

const numberText = (count: number | null): string => count === null ? "Unknown" : count.toString()

const stat = (t: Palette, label: string, count: number | null): Element =>
  card(t).flex_1().min_w(124).p(12).gap(4)
    .child(div().font_semibold().text_size(16).child(numberText(count)))
    .child(div().text_size(12).text_color(t.muted).child(label))

const heading = (label: string): Element => div().font_semibold().text_size(13).child(label)

const findingRow = (t: Palette, finding: ReviewFinding): Element => {
  const location = finding.line === null ? finding.file : `${finding.file}:${finding.line}`
  const critical = finding.severity === "error" || finding.severity === "blocker"
  return card(t).p(12).gap(6)
    .child(h_flex().gap(8).items_center().min_w_0()
      .child(div().text_size(12).flex_none().text_color(critical ? t.ansi1 : t.muted).child(finding.severity))
      .child(div().text_size(12).min_w_0().truncate().text_color(t.muted).tooltip(location).child(location)))
    .child(div().text_size(13).whitespace_normal().child(finding.description))
    .children(finding.action === "ask-user" || finding.action === "" ? [] : [
      div().text_size(12).whitespace_normal().text_color(t.muted).child(`Suggested fix: ${finding.action}`)
    ])
}

const roundTitle = (turn: ReviewTurn): string => `Round ${turn.step.attempt}`

const roundDetail = (turn: ReviewTurn): string => {
  const { step } = turn
  const reused = step.signals?.some((signal) => signal.name === "review-reused-from") ?? false
  const model = step.model ?? (reused ? "Reused review" : "Reviewer not recorded")
  if (step.status !== "passed") return `${model} · ${step.status}`
  const count = findingCount(turn)
  if (count === null) return `${model} · Findings unavailable`
  return `${model} · ${count} ${count === 1 ? "finding" : "findings"}`
}

const roundRow = (t: Palette, turn: ReviewTurn, choose: (cx: Context, target: Chosen) => void): Element =>
  card(t).p(10).gap(8)
    .child(h_flex().gap(8).items_center()
      .child(v_flex().gap(3).min_w_0().flex_1()
        .child(heading(roundTitle(turn)))
        .child(div().text_size(12).text_color(t.muted).whitespace_normal().child(roundDetail(turn))))
      .child(button(t, `review-turn-${turn.step.id}`, "View round", "secondary", 24, (cx) => choose(cx, { kind: "review-turn", id: turn.step.id }))))

export const reviewRound = (t: Palette, review: Reading<RunReview>, turnId: number): Element => {
  const turn = review.kind === "ok" ? review.value.turns.find(({ step }) => step.id === turnId) : undefined
  const title = turn === undefined ? "Review round" : roundTitle(turn)
  const findings = turn?.findings ?? null
  return v_flex().id("review-round").min_h_0().max_h(240).overflow_y_scrollbar().px(20).pb(12).gap(8)
    .child(heading(title))
    .children(turn === undefined ? [] : [div().text_color(t.muted).child(roundDetail(turn))])
    .children(findings?.map((finding) => findingRow(t, finding)) ?? [])
}

const phaseMark = (t: Palette, phase: RunReview["phase"]): ReadonlyArray<Element> => {
  switch (phase) {
    case "reviewing":
    case "fixing":
    case "checking": return [checkIcon(t, "running")]
    case "complete": return [checkIcon(t, "passed")]
    case "failed": return [checkIcon(t, "failed")]
    case "between":
    case "interrupted":
    case "not-run":
    case "pending":
    case "quota": return []
  }
}

const reviewStatus = (t: Palette, { phase, turns, reason }: RunReview): Element => {
  const current = turns.at(-1)
  return card(t).p(12).gap(8)
    .child(h_flex().gap(8).items_center().children(phaseMark(t, phase))
      .child(div().font_semibold().text_size(15).child(phases[phase])))
    .children(current === undefined ? [] : [h_flex().gap(8).items_center().min_w_0()
      .child(speakerAvatar(t, "Reviewer", "bot", 24))
      .child(div().min_w_0().whitespace_normal().text_color(t.muted).child(`${roundTitle(current)} · ${roundDetail(current)}`))])
    .children(reason === null ? [] : [div().whitespace_normal().text_color(t.muted).child(reason)])
}

const reviewStats = (t: Palette, { turns, fixRoundsFinished, notReportedAgain, incomplete }: RunReview): ReadonlyArray<Element> => {
  if (turns.length === 0) return []
  const counted = lastPassedReview(turns)
  const label = counted === undefined ? "Findings found" : `Found in round ${counted.step.attempt}`
  return [
    h_flex().flex_wrap().gap(8)
      .child(stat(t, label, counted === undefined ? null : findingCount(counted)))
      .children(fixRoundsFinished === 0 ? [] : [
        stat(t, "Fix rounds finished", fixRoundsFinished), stat(t, "Not reported after a fix", notReportedAgain)
      ]),
    ...(incomplete ? [alert(t, "review-partial", { tone: "warning", title: "Some review findings are unavailable" })] : [])
  ]
}

export const runReviewView = (t: Palette, review: Reading<RunReview>, choose: (cx: Context, target: Chosen) => void, actions: ReadonlyArray<Element>, awaitsYou: boolean): Element => {
  const body = v_flex().id("review").flex_1().min_h_0().overflow_y_scrollbar().p(20).gap(16)
  if (review.kind === "reading") return body.child(alert(t, "review-reading", { tone: "info", title: "Reading review history" })).children(actions)
  if (review.kind === "failed") return body.child(alert(t, "review-failed", { tone: "error", title: "Could not read review history", body: review.reason })).children(actions)
  const { phase, turns, lastFindings, decisions } = review.value
  body.child(reviewStatus(t, review.value)).children(reviewStats(t, review.value))
  if (awaitsYou) body.child(v_flex().gap(8).child(heading("Waiting on you")).children(actions))
  else body.children(actions)
  if (decisions.length > 0) {
    body.child(v_flex().gap(8).child(heading("Findings that need your decision"))
      .child(div().text_size(12).text_color(t.muted).child("These findings do not pause the run."))
      .children(decisions.map((finding) => findingRow(t, finding))))
  }
  if (turns.length > 0) body.child(v_flex().gap(8).child(heading("Review rounds")).children(turns.map((turn) => roundRow(t, turn, choose))))
  const remaining = lastFindings?.filter((finding) => finding.action !== "ask-user") ?? []
  if (remaining.length > 0) {
    body.child(v_flex().gap(8).child(heading(phase === "complete" ? "Findings left" : "Latest findings"))
      .children(remaining.map((finding) => findingRow(t, finding))))
  }
  return body
}
