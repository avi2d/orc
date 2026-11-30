import { type Context, type Element, svg } from "gpui-kit"
import { h_flex, v_flex } from "gpui-base"
import { type AgentDecision, type DecisionDetail } from "./agent-decisions"
import type { DecisionReview } from "./decision-review"
import { linkedText } from "./links-view"
import { novaControl } from "./nova-button"
import { button, radio } from "./nova-orc"
import { novaSeparator } from "./nova-separator"
import { novaSpinner } from "./nova-spinner"
import { novaCardFrame, novaText } from "./nova-surfaces"
import type { Palette } from "./nova-theme-values"
import { nova, space } from "./nova-tokens"
import { speakerAvatar } from "./thread-row"

export const inboxWidth = space(252)

const icon = (name: "arrow-left" | "right", size = space(4)): Element =>
  svg(`mods/orc-design-system/icons/${name}.svg`).size(size).flex_none()

export const inboxGroupLabel = (t: Palette, label: string, count: number): Element =>
  h_flex().gap(space(2)).items_center()
    .child(novaText(label, "base", "semibold"))
    .child(novaText(String(count), "sm", "medium").text_color(t.muted))

const decisionRow = (t: Palette, decision: AgentDecision, open: (cx: Context) => void): Element => {
  const task = `${decision.task} · ${decision.title}`
  const body = h_flex().w_full().min_w_0().gap(space(3)).items_center()
    .child(speakerAvatar(t, "Decider", "bot", space(6)))
    .child(novaText(decision.answer.words, "sm", "medium").flex_1().min_w_0().truncate())
    .child(novaText(task, "xs").max_w("40%").min_w_0().truncate().text_color(t.muted))
    .child(icon("right").text_color(t.muted))
  return novaControl(t.mode, `open-decision-${decision.id}`, body, "ghost", open)
    .accessibility_label(`${decision.answer.words}. ${task}`).w_full().min_w_0().h(space(11)).px(space(3)).justify_start()
}

export const decisionsGroup = (t: Palette, unseen: ReadonlyArray<AgentDecision>, review: DecisionReview): Element =>
  v_flex().id("agent-decisions").w_full().max_w(inboxWidth).flex_shrink_0().gap(space(2))
    .child(inboxGroupLabel(t, "Agent decisions", unseen.length))
    .child(unseen.length === 0
      ? novaText("No new agent decisions").py(space(2)).text_color(t.muted)
      : novaCardFrame(t.mode).overflow_hidden().children(unseen.flatMap((entry, index) => [
        ...(index === 0 ? [] : [novaSeparator(t.mode)]),
        decisionRow(t, entry, (cx) => review.open(cx, entry))
      ])))

const bodyText = (id: string, words: string): Element =>
  linkedText(id, words).font_family(nova.font.sans).text_size(nova.size.sm).line_height(`${nova.lineHeight.sm}px`).whitespace_normal()

const answerCard = (t: Palette, words: string, reason: string | null, label: string, author: "decider" | "you"): Element =>
  h_flex().w_full().items_start().gap(space(3))
    .child(speakerAvatar(t, author === "decider" ? "Decider" : "You", author === "decider" ? "bot" : "user-round"))
    .child(novaCardFrame(t.mode).flex_1().min_w_0().gap(space(2)).p(space(4))
      .child(novaText(label, "xs", "medium").text_color(t.muted))
      .child(bodyText(`decision-${author}-answer`, words).font_weight(nova.weight.semibold))
      .children(reason === null ? [] : [bodyText("decision-reason", reason).text_color(t.muted)]))

const editCard = (t: Palette, review: DecisionReview, choices: ReadonlyArray<string>, current: string | null, error: string | undefined): Element =>
  novaCardFrame(t.mode).w_full().gap(space(3)).p(space(4))
    .child(novaText("Choose a replacement", "base", "semibold"))
    .children(choices.map((choice, index) => {
      const row = h_flex().gap(space(3)).items_center().min_w_0().py(space(2))
        .child(radio(t, current === choice)).child(novaText(choice).min_w_0())
      return novaControl(t.mode, `replacement-choice-${index}`, row, current === choice ? "secondary" : "ghost", (cx) => review.select(cx, choice))
        .w_full().justify_start().px(space(3)).accessibility_label(current === choice ? `${choice}, selected` : choice)
    }))
    .children(error === undefined ? [] : [novaText(error).text_color(t.blocked)])
    .child(h_flex().gap(space(2)).justify_end().flex_wrap()
      .child(button(t, "cancel-replacement", "Cancel", "secondary", 32, (cx) => review.cancel(cx)))
      .child(button(t, "save-replacement", "Save replacement", "primary", 32, current === null ? null : (cx) => review.save(cx))))

const decisionAnswers = (t: Palette, detail: DecisionDetail): ReadonlyArray<Element> =>
  detail.answer.kind === "replaced"
    ? [answerCard(t, detail.answer.words, null, "Current answer", "you"),
      answerCard(t, detail.answer.previous, detail.reason, "Previous answer", "decider")]
    : [answerCard(t, detail.answer.words, detail.reason ?? "No reason recorded", "Current answer", "decider")]

export const decisionPage = (t: Palette, review: DecisionReview): Element | null => {
  const screen = review.screen
  if (screen === null) return null
  const backBody = h_flex().gap(space(2)).items_center().child(icon("arrow-left")).child(novaText("Back", "sm", "medium"))
  const back = novaControl(t.mode, "back-to-inbox", backBody, "secondary", (cx) => review.close(cx))
    .h(space(8)).px(space(3)).accessibility_label("Back to Inbox")
  const page = v_flex().id("agent-decision-detail").w_full().max_w(inboxWidth).gap(space(4))
    .child(h_flex().child(back))
    .child(v_flex().gap(space(1)).child(novaText(screen.target.task, "xs").text_color(t.muted))
      .child(novaText(screen.target.title, "base", "semibold").text_size(nova.size["2xl"]).line_height(`${nova.lineHeight["2xl"]}px`)))
    .child(novaSeparator(t.mode))
  if (screen.kind === "loading") return page.child(h_flex().gap(space(2)).items_center().child(novaSpinner(t.foreground, space(4))).child(novaText("Opening decision")))
  if (screen.kind === "failed") return page.child(novaText(screen.reason).text_color(t.blocked))
  const { detail, editor } = screen
  page.child(v_flex().gap(space(1))
    .child(bodyText("decision-question", detail.question).text_size(nova.size.base).font_weight(nova.weight.semibold))
    .children(detail.context === null ? [] : [bodyText("decision-context", detail.context).text_color(t.muted)]))
  if (editor.kind === "saved" && detail.answer.kind !== "replaced") {
    return page.child(novaText("Replacement saved. Reopen the task to see the recorded answer."))
  }
  page.children(decisionAnswers(t, detail))
  if (editor.kind === "saved") return page.child(novaText("Replacement saved").text_color(t.muted))
  if (editor.kind === "saving") return page.child(h_flex().gap(space(2)).items_center().child(novaSpinner(t.foreground, space(4))).child(novaText("Saving replacement")))
  if (detail.answer.kind !== "agent" || detail.answer.replacement === null) return page
  if (editor.kind === "editing") return page.child(editCard(t, review, detail.answer.replacement.choices, editor.choice, editor.error))
  return page.child(h_flex().child(button(t, "replace-answer", "Replace answer", "secondary", 32, (cx) => review.edit(cx))))
}
