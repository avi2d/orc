import { type Context, type Element, div } from "gpui-kit"
import { type ScrollHandle, h_flex, v_flex } from "gpui-base"
import type { Chosen } from "./agents-target"
import { novaDisclosureTrigger } from "./nova-controls"
import { alert, button, card } from "./nova-orc"
import { novaBadge, novaText } from "./nova-surfaces"
import type { Palette } from "./nova-theme-values"
import type { Reading } from "./orc-read"
import { counted, findingCopy, reviewText, summaryCopy } from "./review-copy"
import { activeReviewStep, fixBadge, progressCopy, reviewModel, reviewProgress, reviewStepList } from "./review-steps-view"
import { type ReviewFinding, type RunReview, reviewTurns } from "./run-review"

export interface ReviewActions {
  readonly choose: (cx: Context, target: Chosen) => void
  readonly flipFinding: (id: string, cx: Context) => void
  readonly openFindings: ReadonlySet<string>
  readonly approval: ReadonlyArray<Element>
  readonly canOpenApproval: boolean
  readonly scroll: ScrollHandle
}

const label = (t: Palette, text: string): Element => novaText(text, "xs", "semibold").text_color(t.muted)
const muted = (t: Palette, text: string): Element => novaText(text, "xs").text_color(t.muted)

const findingRow = (t: Palette, finding: ReviewFinding, id: string, actions: Pick<ReviewActions, "openFindings" | "flipFinding">): Element => {
  const { title, note, detail } = findingCopy(finding)
  const location = finding.line === null ? finding.file : `${finding.file}:${finding.line}`
  const open = actions.openFindings.has(id)
  return card(t).id(id).min_w_0().p(10).gap(4).items_start()
    .child(novaText(title, "sm", "semibold"))
    .child(muted(t, location))
    .children(note === "" ? [] : [novaText(note)])
    .children(detail === "" ? [] : [
      novaDisclosureTrigger(t.mode, `${id}-details`, `Finding details: ${title}`, muted(t, "Finding details"), open,
        (cx) => actions.flipFinding(id, cx)),
      ...(open ? [novaText(detail)] : [])
    ])
}

const findingSection = (
  t: Palette, id: string, heading: string, findings: ReadonlyArray<ReviewFinding>,
  actions: ReviewActions, footer: ReadonlyArray<Element> = []
): ReadonlyArray<Element> => findings.length === 0 ? [] : [
  v_flex().id(id).gap(6).min_w_0().flex_shrink_0().child(label(t, heading))
    .children(findings.map((finding, index) => findingRow(t, finding, `${id}-${index}`, actions)))
    .children(footer)
]

const ownerDecisions = (
  t: Palette, review: RunReview, live: boolean, actions: ReviewActions, openApproval: () => void
): ReadonlyArray<Element> =>
  findingSection(t, "review-decisions", live ? "Owner decision so far" : "Owner decision", review.decisions, actions, live ? [] : [
    muted(t, review.decisions.length === 1
      ? "Orc noted this question but did not pause delivery."
      : "Orc noted these questions but did not pause delivery."),
    ...(actions.canOpenApproval ? [h_flex().child(button(t, "review-open-approve", "Open Approve", "secondary", 24, openApproval))] : [])
  ])

const reviewHeader = (t: Palette, title: string, badges: ReadonlyArray<string>): Element =>
  h_flex().gap(8).items_center().flex_wrap()
    .child(novaText(title, "base", "semibold"))
    .children(badges.map((badge) => novaBadge(t.mode, badge, "outline").flex_none()))

const progressHeader = (t: Palette, review: RunReview, active: ReturnType<typeof activeReviewStep>): Element => {
  const { title, note } = progressCopy(review, active)
  const fixes = fixBadge(review)
  return card(t).id("review-progress-header").p(12).gap(8).flex_shrink_0()
    .child(reviewHeader(t, title, fixes === null ? [] : [fixes]))
    .children(active?.kind === "review" ? reviewModel(t, active.step) : [])
    .child(novaText(note))
    .child(reviewProgress(t, review))
}

const summaryHeader = (t: Palette, review: RunReview, turnCount: number): Element => {
  const { title, note } = summaryCopy(review)
  const fixes = fixBadge(review)
  const badges = turnCount === 0 ? [] : [counted(turnCount, "review turn", "review turns")]
  return card(t).id("review-summary").p(12).gap(6).flex_shrink_0()
    .child(reviewHeader(t, title, fixes === null ? badges : [...badges, fixes]))
    .children(note === null || note === "" ? [] : [novaText(note)])
}

const reviewBody = (t: Palette, review: RunReview, live: boolean, actions: ReviewActions, openApproval: () => void): ReadonlyArray<Element> => {
  const turns = reviewTurns(review.steps)
  const active = activeReviewStep(review, live)
  const now = Date.now()
  const openFindings = review.lastFindings?.filter((finding) => finding.action !== "ask-user") ?? []
  return [
    ...(live
      ? [progressHeader(t, review, active), reviewStepList(t, review.steps, {
        active, now, waitingForPr: !review.steps.some(({ kind }) => kind === "pr")
      })]
      : [summaryHeader(t, review, turns.length)]),
    ...ownerDecisions(t, review, live, actions, openApproval),
    ...(review.incomplete && review.lastFindings !== null
      ? [alert(t, "review-partial", { tone: "warning", title: "Some earlier review findings are unavailable" })] : []),
    ...(live ? [] : [
      ...findingSection(t, "review-open", "Still open", openFindings, actions),
      ...findingSection(t, "review-gone", "Not reported after a fix", review.notReportedAgain ?? [], actions)
    ]),
    ...(turns.length === 0 && (live || review.steps.length === 0) ? [] : [
      h_flex().child(button(t, "review-open-turns", turns.length === 0 ? "Open step history" : "Open review turns", "secondary", 24,
        (cx) => actions.choose(cx, { kind: "review-turns" })))
    ])
  ]
}

export const runReviewView = (t: Palette, review: Reading<RunReview>, live: boolean, actions: ReviewActions): Element => {
  const body = v_flex().id("review").flex_1().min_h_0().overflow_y_scrollbar().track_scroll(actions.scroll).p(16).gap(12)
  const parts: ReadonlyArray<Element> = review.kind === "ok"
    ? reviewBody(t, review.value, live && review.value.ended === null, actions, () => actions.scroll.scroll_to_item(parts.length))
    : [review.kind === "reading"
      ? alert(t, "review-reading", { tone: "neutral", title: "Reading review history" })
      : alert(t, "review-failed", { tone: "error", title: "Could not read review history", body: reviewText(review.reason) })]
  return body.children(parts).children(actions.approval.length === 0 ? [] : [
    v_flex().id("review-approval").gap(8).flex_shrink_0().children(actions.approval)
  ])
}

export const reviewHistoryView = (t: Palette, reading: Reading<RunReview>, live: boolean, choose: ReviewActions["choose"]): Element => {
  const body = v_flex().id("review-turns").flex_1().min_h_0().overflow_y_scrollbar().p(16).gap(12)
    .child(h_flex().child(button(t, "review-history-back", "Back to Review", "ghost", 24, (cx) => choose(cx, { kind: "review" }))))
  if (reading.kind !== "ok") return body
  const review = reading.value
  return body.child(reviewStepList(t, review.steps, {
    active: activeReviewStep(review, live && review.ended === null), now: Date.now(), waitingForPr: false,
    openTurn: (cx, id) => choose(cx, { kind: "review-turn", id })
  }))
}

export const reviewRound = (
  t: Palette, reading: Reading<RunReview>, turnId: number, actions: Pick<ReviewActions, "openFindings" | "flipFinding">
): Element => {
  const turn = reading.kind === "ok" ? reviewTurns(reading.value.steps).find(({ step }) => step.id === turnId) : undefined
  return v_flex().id("review-round").min_h_0().max_h(240).overflow_y_scrollbar().px(16).pb(12).gap(6)
    .child(div().font_semibold().child(turn === undefined ? "Review round" : `Review ${turn.step.attempt}`))
    .children(turn === undefined ? [] : reviewModel(t, turn.step))
    .children(turn?.findings?.map((finding, index) => findingRow(t, finding, `review-round-${turnId}-${index}`, actions)) ?? [])
}
