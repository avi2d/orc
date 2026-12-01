import type { Context, Element } from "gpui-kit"
import { h_flex, v_flex } from "gpui-base"
import { vendorOf } from "./agent-row"
import type { ShownStep } from "./guard-show"
import { novaIcon } from "./nova-icon"
import { button, card, checkIcon, vendorLogo } from "./nova-orc"
import { novaDivider, novaProgress, novaText } from "./nova-surfaces"
import type { Palette } from "./nova-theme-values"
import { counted, modelLabel, reviewDuration, reviewText } from "./review-copy"
import { type ReviewStep, type ReviewTurn, type RunReview, findingCount, finishedReviewFixes } from "./run-review"

type StepStatus = "Running" | "Passed" | "Failed" | "Skipped" | "Stopped" | "Waiting"

const stepStatus = (step: ShownStep, active: boolean): StepStatus => {
  switch (step.status) {
    case "running": return active ? "Running" : "Stopped"
    case "passed": return "Passed"
    case "failed": return "Failed"
    case "skipped": return "Skipped"
  }
}

const statusMark = (t: Palette, status: StepStatus): Element => {
  switch (status) {
    case "Running": return checkIcon(t, "running")
    case "Passed": return checkIcon(t, "passed")
    case "Failed": return checkIcon(t, "failed")
    case "Stopped": return novaIcon("circle-alert", 14, t.blocked).flex_none()
    case "Skipped":
    case "Waiting": return novaIcon("circle-dashed", 14, t.muted).flex_none()
  }
}

export const reviewModel = (t: Palette, step: Pick<ShownStep, "model" | "thinking">): ReadonlyArray<Element> => {
  if (step.model === null) return []
  const vendor = vendorOf(step.model)
  const model = modelLabel(step.model)
  return [h_flex().gap(6).items_start().min_w_0()
    .child(vendor === null ? novaIcon("bot", 14, t.muted).flex_none() : vendorLogo(vendor))
    .child(novaText(step.thinking === null ? model : `${model} · ${step.thinking} thinking`, "xs").min_w_0().text_color(t.muted))]
}

const stepLabel = ({ kind, step }: ReviewStep): string => {
  switch (kind) {
    case "checks": return step.attempt === 1 ? "Local checks" : "Local checks again"
    case "review": return `Review ${step.attempt}`
    case "fix": return `Fix ${step.attempt}`
    case "pr": return "Open the pull request"
  }
}

const reviewDetail = (item: ReviewTurn, steps: ReadonlyArray<ReviewStep>): string => {
  const count = findingCount(item)
  if (count === null) return "Findings unavailable"
  const decisions = item.findings?.filter((finding) => finding.action === "ask-user").length ?? 0
  const sent = steps.find((step) => step.kind === "fix" && step.input?.round === item.step.attempt)
  const sentCount = sent?.kind === "fix" ? sent.input?.findings?.length ?? 0 : 0
  return [
    counted(count, "finding", "findings"),
    ...(sentCount === 0 ? [] : [`${sentCount} sent to fixer`]),
    ...(decisions === 0 ? [] : [counted(decisions, "owner decision", "owner decisions")])
  ].join(" · ")
}

const stepDetail = (item: ReviewStep, steps: ReadonlyArray<ReviewStep>): string | null => {
  if (item.step.status !== "passed") return null
  if (item.kind === "review") return reviewDetail(item, steps)
  if (item.kind !== "fix") return null
  const targets = item.input?.findings ?? []
  const actions = targets.map((finding) => reviewText(finding.action)).filter((action) => action !== "")
  return actions.length === 0 ? null : `Fix requested: ${actions.join(" · ")}`
}

export const activeReviewStep = (review: RunReview, live: boolean): ReviewStep | undefined =>
  live && review.steps.at(-1)?.step.status === "running" ? review.steps.at(-1) : undefined

const stepFrame = (t: Palette, id: string, label: string, status: StepStatus, duration: string): Element =>
  novaDivider(t.mode, v_flex().id(id).min_w_0().gap(4).px(12).py(8), "top")
    .child(h_flex().gap(8).items_center().min_w_0()
      .child(statusMark(t, status))
      .child(novaText(label, "sm", "semibold").flex_1().min_w_0())
      .child(novaText(status, "xs").text_color(t.muted).flex_none())
      .child(novaText(duration, "xs").text_color(t.muted).flex_none()))

interface TimelineOptions {
  readonly active: ReviewStep | undefined
  readonly now: number
  readonly waitingForPr: boolean
  readonly openTurn?: (cx: Context, id: number) => void
}

const stepRow = (t: Palette, item: ReviewStep, options: TimelineOptions, detail: string | null): Element => {
  const { step } = item
  const active = item === options.active
  const row = stepFrame(t, `review-step-${step.id}`, stepLabel(item), stepStatus(step, active), reviewDuration(step, active, options.now))
  const openTurn = options.openTurn
  return row.child(v_flex().pl(22).min_w_0().items_start().gap(4)
    .children(active && item.kind === "review" && openTurn === undefined ? [] : reviewModel(t, step))
    .children(detail === null ? [] : [novaText(detail, "xs").text_color(t.muted)])
    .children(item.kind !== "review" || openTurn === undefined ? [] : [
      button(t, `review-turn-${step.id}`, "Open round", "ghost", 24, (cx) => openTurn(cx, step.id))
    ]))
}

export const reviewStepList = (t: Palette, steps: ReadonlyArray<ReviewStep>, options: TimelineOptions): Element =>
  card(t).id("review-steps").min_w_0().flex_shrink_0()
    .child(novaText("Steps", "xs", "semibold").text_color(t.muted).px(12).py(8))
    .children(steps.map((item) => stepRow(t, item, options, stepDetail(item, steps))))
    .children(options.waitingForPr ? [stepFrame(t, "review-step-pr-waiting", "Open the pull request", "Waiting", "—")] : [])

const reviewing = (round: number, limit: number | null): string =>
  limit === null || limit < round ? `Reviewing: round ${round}` : `Reviewing: round ${round} of up to ${limit}`

export const progressCopy = (
  review: RunReview, active: ReviewStep | undefined
): { readonly title: string; readonly note: string } => {
  switch (active?.kind) {
    case "review": return { title: reviewing(active.step.attempt, review.maxReviewRounds), note: "Orc records findings before deciding what to do next." }
    case "fix": return { title: "Fixing findings", note: "Orc runs local checks before reviewing the changes again." }
    case "checks": return {
      title: "Running local checks",
      note: "Orc checks the changes before sending them to a reviewer."
    }
    case "pr": return { title: "Opening the pull request", note: "Orc is preparing the pull request for you to read." }
    case undefined: return review.phase === "quota"
      ? { title: "Waiting for reviewer quota", note: reviewText(review.reason ?? "No reviewer has room yet.") }
      : review.steps.length === 0
        ? { title: "Review has not started", note: "Orc is waiting for the changes to review." }
        : { title: "Between steps", note: "Orc has not recorded the next step yet." }
  }
}

export const reviewProgress = (t: Palette, review: RunReview): Element => {
  const finished = review.steps.filter(({ step }) => step.status === "passed" || step.status === "skipped").length
  const pendingPr = review.steps.some(({ kind }) => kind === "pr") ? 0 : 1
  const total = review.steps.length + pendingPr
  return novaProgress(t.mode, finished / total, { fill: t.done }).id("review-progress")
    .accessibility_label("Recorded step progress")
}

export const fixBadge = (review: RunReview): string | null => {
  const count = finishedReviewFixes(review.steps).length
  return count === 0 ? null : counted(count, "fix round done", "fix rounds done")
}
