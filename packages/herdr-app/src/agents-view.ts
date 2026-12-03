import { type Context, type Element, div } from "gpui-kit"
import { type InputState, type ScrollHandle, TextView, h_flex, v_flex } from "gpui-base"
import { openOverlay } from "herdr"
import { type MergeOutcome, approvalShown } from "./approval-stage"
import { novaCodeWell, novaDivider } from "./nova-surfaces"
import { type Card, type StepTab, approvalOf, goesOn, lastTab, prNumber, recordedStatus, sendBackArgs, stepTabs } from "./agents"
import { namedModels, opensTurns } from "./run-agent"
import { type Chosen, primaryOf, runPane } from "./agents-target"
import type { RunReview } from "./run-review"
import type { ReviewControls } from "./review-controls"
import { reviewHistoryView, reviewRound, runReviewView } from "./run-review-view"
import { type ChecksSummary, logLines } from "./checks"
import { checksView } from "./checks-view"
import type { RunsActions } from "./runs-view"
import type { Show, ShownStep } from "./guard-show"
import type { InboxApproval } from "./inbox"
import { type AlertShown, alert, button, card as kitCard, fieldWithButton, statusDot, tab } from "./nova-orc"
import { linkedCardText, linkedText } from "./links-view"
import { type Reading, readText } from "./orc-read"
import type { palette } from "./nova-theme"
import { type Turn } from "./turns"
import { type TurnRows, turnsView } from "./turns-view"

type Palette = ReturnType<typeof palette>

export interface AgentsActions extends RunsActions {
  readonly choose: (cx: Context, chosen: Chosen) => void
  readonly askMerge: (card: Card, approval: InboxApproval) => void
}

const sameTarget = (a: Chosen, b: Chosen | null): boolean => {
  if (b === null) return false
  if (a.kind === "step" || a.kind === "review-turn") return b.kind === a.kind && b.id === a.id
  return a.kind === b.kind
}

const pane = (t: Palette, parts: ReadonlyArray<Element>): Element =>
  v_flex().flex_1().min_w_0().h_full().bg(t.background).children(parts)

const note = (t: Palette, id: string, shown: AlertShown): Element => v_flex().p(20).child(alert(t, id, shown))

const route = (card: Card): string | null => card.delivery ?? card.kind

const header = (t: Palette, card: Card, status: string | null): Element => {
  const where = [card.project, route(card), card.runId].filter((part) => part !== null).join(" · ")
  return v_flex().px(20).pt(14).pb(10).gap(6)
    .child(div().text_size(15).font_semibold().whitespace_normal().child(card.title))
    .children(status === null ? [] : [h_flex().gap(8).items_center().min_w_0().text_size(13)
      .child(statusDot(t, card.standing.status).tooltip(card.standing.status))
      .child(div().min_w_0().truncate().child(status))])
    .child(div().text_size(12).text_color(t.muted).truncate().child(where))
}

const stepTabView = (t: Palette, step: StepTab, index: number, target: Chosen | null, models: ReadonlyMap<number, string>, act: AgentsActions): Element => {
  if (step.kind === "next") return tab(t, `tab-next-${index.toString()}`, step.label, false, null)
  const chosen: Chosen = { kind: "step", id: step.id }
  const made = tab(t, `tab-step-${step.id.toString()}`, step.label, sameTarget(chosen, target), (cx) => act.choose(cx, chosen))
  const model = models.get(step.id)
  return model === undefined ? made : made.tooltip(model)
}

const tabRow = (t: Palette, card: Card, reading: Reading<Show> | null, target: Chosen | null, act: AgentsActions): Element => {
  const tabs = novaDivider(t.mode, h_flex().id("tabs").px(16).pb(8).gap(4).flex_shrink_0().overflow_x_scroll(), "bottom")
  const kind = runPane(card)
  const primary = primaryOf(target, kind)
  tabs.child(tab(t, "tab-thread", "Thread", primary === "thread", (cx) => act.choose(cx, { kind: "thread" })))
  if (kind !== "legacy") {
    const last = kind === "ship" ? { kind: "review", label: "Review" } as const : { kind: "report", label: "Report" } as const
    return tabs.child(tab(t, "tab-agent", "Agent", primary === "agent", (cx) => act.choose(cx, { kind: "agent" })))
      .child(tab(t, `tab-${last.kind}`, last.label, primary === last.kind, (cx) => act.choose(cx, { kind: last.kind })))
  }
  const steps = reading?.kind === "ok" ? reading.value.steps : []
  const shownSteps = card.runId === null || reading?.kind !== "ok" ? [] : stepTabs(card.standing, steps, card.kind)
  const models = namedModels(steps)
  const last = lastTab(card)
  const approve: Chosen = { kind: "approve" }
  return tabs
    .children(shownSteps.map((step, index) => stepTabView(t, step, index, target, models, act)))
    .children(last === null ? [] : [tab(t, "tab-approve", last, sameTarget(approve, target), (cx) => act.choose(cx, approve))])
}

const openOnGitHub = (t: Palette, link: string): Element =>
  button(t, "open-pr", "Open on GitHub", "secondary", 32, (cx) => cx.open_url(link))

const approveBody = (t: Palette, card: Card, approval: InboxApproval, merge: MergeOutcome | null, blocked: string | null, act: AgentsActions, withLink = true): Element => {
  const merging = merge?.kind === "merging"
  const shown = approvalShown(merge, card.merge)
  return kitCard(t).p(12).gap(8)
    .children(withLink ? [
      div().text_size(12).text_color(t.muted).child(`Approve and merge the pull request for ${approval.task}.`),
      linkedCardText(`approve-${card.key}`, approval.link)
    ] : [])
    .child(h_flex().pt(4).gap(8).justify_end()
      .children(withLink ? [openOnGitHub(t, approval.link)] : [])
      .child(button(t, "approve-merge", shown.button, "primary", 32, merging || blocked !== null ? null : () => act.askMerge(card, approval))))
    .children(blocked === null ? [] : [div().id("merge-blocked").text_size(12).text_color(t.muted).child(blocked)])
    .children(shown.notice === null ? [] : [alert(t, "merge-notice", { tone: "error", title: "The merge stopped", body: shown.notice })])
}

interface SendBackShown {
  readonly review: InputState
  readonly sent: Reading<string> | null
  readonly send: (cx: Context) => void
}

const sendBackResult = (t: Palette, card: Card, sent: Reading<string>): Element => {
  if (sent.kind === "failed") return alert(t, "send-back-failed", { tone: "error", title: "Could not send it back", body: sent.reason })
  const resultText = card.sendBack === null ? linkedText : linkedCardText
  return resultText("send-back-result", sent.kind === "reading" ? "Sending it back" : sent.value.trim()).text_size(12).text_color(t.muted).whitespace_normal()
}

const sendBackBody = (t: Palette, card: Card, back: SendBackShown, withLink: boolean): ReadonlyArray<Element> => {
  const sent = back.sent
  const said = sent === null ? [] : [sendBackResult(t, card, sent)]
  if (card.sendBack === null) return sent?.kind === "ok" ? said : []
  const ready = sendBackArgs(card, back.review.value()) !== null && sent?.kind !== "reading"
  const label = sent?.kind === "reading" ? "Sending back" : "Send back"
  const send = button(t, "send-back", label, withLink ? "primary" : "secondary", 32, ready ? back.send : null)
  return [kitCard(t).p(12).gap(8)
    .child(div().text_size(12).text_color(t.muted).child("What to change before this PR merges"))
    .child(fieldWithButton(t, back.review, send))
    .children(withLink && card.openPr !== null ? [h_flex().justify_end().child(openOnGitHub(t, card.openPr))] : [])
    .children(said)]
}

const approveTab = (t: Palette, card: Card, shown: DetailShown, act: AgentsActions): Element => {
  const approval = approvalOf(card)
  return v_flex().id("approve").flex_1().min_h_0().overflow_y_scrollbar().p(20).gap(12)
    .children(approval === null ? [] : [approveBody(t, card, approval, shown.merge, shown.mergeBlocked, act)])
    .children(sendBackBody(t, card, shown.back, approval === null))
}

const logBody = (t: Palette, reading: Reading<string>, scroll: ScrollHandle): Element => {
  if (reading.kind === "failed") return note(t, "log-failed", { tone: "error", title: "Could not read the step's output", body: reading.reason })
  if (reading.kind === "reading") return note(t, "log-reading", { tone: "info", title: "Reading the step's output" })
  if (reading.value === "") return note(t, "log-empty", { tone: "neutral", title: "Nothing written yet" })
  return novaCodeWell(t.mode).id("log").flex_1().min_h_0().overflow_y_scrollbar().track_scroll(scroll).m(12)
    .children(logLines(reading.value).map((text, index) => linkedText(`log-${index}`, text === "" ? " " : text)))
}

const askedLine = (t: Palette, card: Card, act: AgentsActions): ReadonlyArray<Element> =>
  card.standing.status === "Awaiting you" && card.standing.waiting.on === "answer"
    ? [h_flex().px(20).pt(12).gap(8).items_center().text_color(t.muted)
      .child(div().child(card.where))
      .child(button(t, "open-thread", "Open in Thread", "ghost", 24, (cx) => act.choose(cx, { kind: "thread" })))]
    : []

export interface RunThread {
  readonly rows: ReadonlyArray<Element>
  readonly explainsFailure: boolean
}

export interface DetailShown {
  readonly reading: Reading<Show> | null
  readonly target: Chosen | null
  readonly reviewHistory: Reading<RunReview>
  readonly report: Reading<string | null>
  readonly merge: MergeOutcome | null
  readonly mergeBlocked: string | null
  readonly step: ShownStep | null
  readonly thread: RunThread
  readonly back: SendBackShown
  readonly changesProblem: string | null
  readonly turns: Reading<ReadonlyArray<Turn>>
  readonly log: Reading<string>
  readonly summary: Reading<ChecksSummary>
  readonly thinking: ReadonlySet<string>
  readonly calls: ReadonlySet<string>
  readonly checks: ReadonlySet<string>
  readonly turnRows: TurnRows
  readonly turnsScroll: ScrollHandle
  readonly logScroll: ScrollHandle
  readonly checksScroll: ScrollHandle
  readonly reviewControls: Pick<ReviewControls, "reviewScroll" | "openFindings" | "flipFinding">
  readonly flipThinking: (turn: string, cx: Context) => void
  readonly flipCall: (call: string, cx: Context) => void
  readonly flipCheck: (check: string, cx: Context) => void
}

const stepBody = (t: Palette, card: Card, runId: string, prLink: string | null, step: ShownStep, shown: DetailShown, act: AgentsActions): ReadonlyArray<Element> => {
  const output = (): Element => step.withoutLog
    ? stepResult(t, step.name, recordedStatus(step.status, card.standing.status), prLink)
    : logBody(t, shown.log, shown.logScroll)
  if (step.name === "checks") {
    return [div().flex_1().min_h_0().pt(12).child(checksView(t, shown.summary, { of: `${runId}/${step.id.toString()}`, flipped: shown.checks, flip: shown.flipCheck }, shown.checksScroll, () => logBody(t, shown.log, shown.logScroll)))]
  }
  if (opensTurns(step)) {
    const asked = step.status === "running" ? askedLine(t, card, act) : []
    if (shown.turns.kind === "ok" && shown.turns.value.length === 0) return [...asked, output()]
    return [...asked,
      div().flex_1().min_h_0().child(turnsView(t, shown.turns, { thinking: shown.thinking, calls: shown.calls }, {
        toggleThinking: (turn, cx) => shown.flipThinking(turn, cx),
        toggleCall: (call, cx) => shown.flipCall(call, cx)
      }, shown.turnsScroll, { reading: "Reading the step's Pi session", empty: "No turn yet. Pi writes its session after its first reply." }, shown.turnRows))]
  }
  return [output()]
}

const stepResult = (t: Palette, name: string, status: ShownStep["status"], prLink: string | null): Element => {
  const label = name === "pr" ? "Pull request step" : "Step"
  const title = `${label} ${status}`
  switch (status) {
    case "passed":
      return v_flex().p(20).gap(8)
        .child(alert(t, "step-passed", { tone: "success", title }))
        .children(name !== "pr" || prLink === null ? [] : [linkedText("pr-link", prLink)])
    case "failed":
      return note(t, "step-failed", { tone: "error", title })
    case "running":
      return note(t, "step-running", { tone: "info", title })
    case "skipped":
      return note(t, "step-skipped", { tone: "neutral", title })
  }
}

const runBody = (t: Palette, card: Card, shown: DetailShown, act: AgentsActions): ReadonlyArray<Element> => {
  const reading = shown.reading
  if (card.runId === null || reading === null) return [note(t, "no-run", { tone: "neutral", title: "The task has not started a run yet" })]
  if (reading.kind === "reading") return [note(t, "steps-reading", { tone: "info", title: "Reading its steps" })]
  if (reading.kind === "failed") return [note(t, "steps-failed", { tone: "error", title: "Could not read its steps", body: reading.reason })]
  const step = shown.step
  if (step === null) {
    const settled = card.standing.status === "Failed" || card.standing.status === "Done"
    return [note(t, "no-step", { tone: "neutral", title: settled ? "This run ended before it recorded a step" : "No step has started yet" })]
  }
  return stepBody(t, card, card.runId, reading.value.prLink, step, shown, act)
}

const agentBody = (t: Palette, card: Card, shown: DetailShown, act: AgentsActions): ReadonlyArray<Element> => {
  const steps = shown.reading?.kind === "ok" ? shown.reading.value.steps.filter((step) => step.name !== "review") : []
  const choices = stepTabs(card.standing, steps, card.kind).filter((step) => step.kind === "step")
  return [
    ...(choices.length < 2 ? [] : [h_flex().id("agent-steps").px(20).py(8).flex_wrap().gap(4).flex_shrink_0()
      .children(choices.map((step) => button(t, `agent-step-${step.id}`, step.label,
        shown.step?.id === step.id ? "secondary" : "ghost", 24, (cx) => act.choose(cx, { kind: "step", id: step.id }))))]),
    ...runBody(t, card, shown, act)
  ]
}

const reviewActions = (t: Palette, card: Card, shown: DetailShown, act: AgentsActions): ReadonlyArray<Element> => {
  const approval = approvalOf(card)
  const review = shown.reviewHistory.kind === "ok" ? shown.reviewHistory.value : null
  const link = approval?.link ?? card.openPr ?? review?.prLink ?? null
  const pr = link === null ? null : prNumber(link)
  const prStatus = pr !== null && card.where !== pr && !card.where.startsWith("Approve ") && card.where.endsWith(pr) ? card.where : null
  const prFailed = review?.steps.some(({ kind, step }) => kind === "pr" && step.status === "failed") ?? false
  const decision = card.standing.status === "Awaiting you" && card.standing.waiting.on === "answer"
  return [
    ...(prFailed ? [alert(t, "review-pr-failed", { tone: "error", title: "Could not open the pull request" })] : []),
    ...(link === null ? [] : [h_flex().gap(8).items_center()
      .children(prStatus === null ? [] : [div().text_color(t.muted).child(prStatus)])
      .child(button(t, "open-pr", prStatus === null ? `Open ${pr ?? "PR"}` : "Open on GitHub", "secondary", 24, (cx) => cx.open_url(link)))]),
    ...(approval === null ? [] : [approveBody(t, card, approval, shown.merge, shown.mergeBlocked, act, false)]),
    ...(decision ? [kitCard(t).p(12).gap(8).items_start()
      .child(div().whitespace_normal().child(card.where))
      .child(button(t, "open-thread", "Open in Thread", "secondary", 24, (cx) => act.choose(cx, { kind: "thread" })))] : []),
    ...sendBackBody(t, card, shown.back, false)
  ]
}

const reportBody = (t: Palette, card: Card, reading: Reading<string | null>, act: AgentsActions): Element => {
  if (reading.kind === "reading") return note(t, "report-reading", { tone: "info", title: "Reading the report" })
  if (reading.kind === "failed") return note(t, "report-failed", {
    tone: "error", title: "Could not read the report", body: reading.reason, actions: [{ id: "report-retry", label: "Retry", press: act.retry }]
  })
  if (reading.value === null || reading.value.trim() === "") return note(t, "report-empty", {
    tone: "neutral", title: card.standing.status === "Done" || card.standing.status === "Failed" ? "No report was recorded" : "No report yet"
  })
  return v_flex().id("run-report").flex_1().min_h_0().overflow_y_scrollbar().p(20)
    .child(TextView.markdown(`report-${card.runId}`, reading.value))
}

const reviewTurnBody = (t: Palette, shown: DetailShown, id: number, act: AgentsActions): ReadonlyArray<Element> => [
  h_flex().px(20).py(10).flex_shrink_0()
    .child(button(t, "review-back", "Back to review turns", "ghost", 24, (cx) => act.choose(cx, { kind: "review-turns" }))),
  reviewRound(t, shown.reviewHistory, id, shown.reviewControls),
  div().flex_1().min_h_0().child(turnsView(t, shown.turns, { thinking: shown.thinking, calls: shown.calls }, {
    toggleThinking: shown.flipThinking, toggleCall: shown.flipCall
  }, shown.turnsScroll, { reading: "Reading review turns", empty: "No numbered turns were recorded for this round." }, shown.turnRows))
]

const liveReview = (card: Card, shown: DetailShown): boolean =>
  goesOn(card.standing) && card.delivery !== "no-mistakes"
  && !(shown.reading?.kind === "ok" && shown.reading.value.steps.some((step) => step.name === "no-mistakes"))

const tabBody = (t: Palette, card: Card, shown: DetailShown, act: AgentsActions): ReadonlyArray<Element> => {
  switch (shown.target?.kind) {
    case "thread":
      return [v_flex().id("thread").flex_1().min_h_0().overflow_y_scrollbar().p(20).gap(12).text_size(13).children(shown.thread.rows)]
    case "approve":
      return [approveTab(t, card, shown, act)]
    case "review":
      return [runReviewView(t, shown.reviewHistory, liveReview(card, shown), {
        choose: act.choose, approval: reviewActions(t, card, shown, act), canOpenApproval: approvalOf(card) !== null || card.sendBack !== null,
        scroll: shown.reviewControls.reviewScroll, openFindings: shown.reviewControls.openFindings, flipFinding: shown.reviewControls.flipFinding
      })]
    case "review-turns":
      return [reviewHistoryView(t, shown.reviewHistory, liveReview(card, shown), act.choose)]
    case "review-turn":
      return reviewTurnBody(t, shown, shown.target.id, act)
    case "report":
      return [reportBody(t, card, shown.report, act)]
    case "agent":
      return agentBody(t, card, shown, act)
    case "step":
      return runPane(card) === "legacy" ? runBody(t, card, shown, act) : agentBody(t, card, shown, act)
    case undefined:
      return runBody(t, card, shown, act)
  }
}

export const detailView = (t: Palette, card: Card | null, act: AgentsActions, shown: DetailShown): Element => {
  if (card === null) return pane(t, [note(t, "no-run-selected", { tone: "neutral", title: "No run selected" })])
  const primary = primaryOf(shown.target, runPane(card))
  const status = primary === "review" ? null
    : primary === "thread" && shown.thread.explainsFailure ? card.standing.status
    : card.where
  return pane(t, [
    header(t, card, status),
    tabRow(t, card, shown.reading, shown.target, act),
    ...(shown.changesProblem === null ? [] : [v_flex().px(20).pt(12).child(alert(t, "changes-problem", { tone: "warning", title: "No Changes column", body: shown.changesProblem }))]),
    ...tabBody(t, card, shown, act)
  ])
}

export const askMerge = (approval: InboxApproval, command: string): void => {
  const pr = prNumber(approval.link)
  openOverlay({
    mod: "confirm",
    kind: "dialog",
    width: 440,
    height: 190,
    props: {
      title: `Merge ${pr}?`,
      detail: `This squashes the pull request for ${approval.task} into its base branch.`,
      command: { name: command }
    }
  })
}

export interface Keyed<A> {
  readonly of: string
  readonly reading: Reading<A>
}

export interface SendBackMod {
  selectedCard(): Card | null
  readonly review: InputState
  sent: Keyed<string> | null
  refresh(cx: Context): void
}

export const submitSendBack = (mod: SendBackMod, cx: Context): void => {
  const card = mod.selectedCard()
  const args = card === null ? null : sendBackArgs(card, mod.review.value())
  if (card === null || args === null || mod.sent?.reading.kind === "reading") {
    return
  }
  mod.sent = { of: card.key, reading: { kind: "reading" } }
  cx.notify()
  cx.spawn((task) =>
    readText("orc", [...args]).then((reading) => {
      mod.sent = { of: card.key, reading }
      if (reading.kind === "ok") {
        mod.review.set_value("")
      }
      mod.refresh(task)
      task.notify()
    })
  )
}
