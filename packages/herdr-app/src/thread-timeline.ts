import { div, type Context, type Element } from "gpui-kit"
import { v_flex } from "gpui-base"
import { optionTile, optionView, type Sent } from "./ask-view"
import { questionnaire, trace, type PickControls, type PickQuestion } from "./conversation-kit"
import { waitsOnLabel } from "./inbox"
import { linkedText } from "./links-view"
import { messageMarkdown, messageProse } from "./message-view"
import { novaSpinner } from "./nova-spinner"
import { nova } from "./nova-tokens"
import type { Palette } from "./nova-theme-values"
import { threadRow } from "./thread-row"
import { whoLabel, type AskText, type ThreadCard } from "./thread"
import { threadDecided, type ThreadControls } from "./thread-view"
import { threadRunFailure } from "./run-failure"
import { failureCause, failureEvidence, failureHeading } from "./run-failure-view"

export interface ThreadActions extends Pick<ThreadControls, "reply" | "failure"> {
  readonly draft: (card: ThreadCard) => string | undefined
  readonly choose: (card: ThreadCard, words: string, cx: Context) => void
  readonly submit: (card: ThreadCard, cx: Context) => void
  readonly sent: (card: ThreadCard) => Sent | undefined
}

const original = (t: Palette, id: string, ask: AskText, mode: PickControls["mode"]): PickQuestion => ({
  title: messageProse(`${id}-title`, ask.question).text_size(nova.size.body).font_family(nova.font.sans),
  description: ask.context === null ? null : messageProse(`${id}-context`, ask.context),
  choices: ask.options.map(option => {
    const choice = `${id}-choice-${option.letter}`
    if (mode === "answer") return option.picture === null ? linkedText(choice, option.text)
      : optionView(t, choice, option, shown => shown)
    return option.picture === null ? messageProse(choice, option.text)
      : optionTile(t, choice, option, label => messageProse(`${choice}-label`, label))
  })
})

const selectedChoice = (ask: AskText, words: string): number | null => {
  const selected = ask.options.findIndex(option => option.text === words)
  return selected < 0 ? null : selected
}

const selectedAnswer = (ask: AskText, words: string): number | null =>
  selectedChoice(ask, words) ?? selectedChoice(ask, words.replace(/ \(attribution inferred\)$/, ""))

const displayAnswers = (cards: readonly ThreadCard[]): readonly ThreadCard[] => {
  const prior = new Map<string, ThreadCard["line"]>()
  return cards.map(card => {
    const { line } = card
    if (line.kind !== "answer" || line.id === null) return card
    const previous = prior.get(line.id)
    prior.set(line.id, line)
    if (previous === undefined) return card
    const author = previous.who === "user" ? "owner" : "agent"
    const suffix = ` (replaces the ${author}'s answer ${JSON.stringify(previous.text)})`
    return line.text.endsWith(suffix)
      ? { ...card, line: { ...line, text: line.text.slice(0, -suffix.length) } }
      : card
  })
}

interface TimelineOptions {
  readonly expandAnswers: boolean
}

export class ThreadTimeline {
  private readonly toggled = new Set<string>()

  private readonly options: TimelineOptions

  constructor(options: TimelineOptions = { expandAnswers: false }) {
    this.options = options
  }

  private toggle(id: string, cx: Context): void {
    if (!this.toggled.delete(id)) this.toggled.add(id)
    cx.notify()
  }

  private disclosure(t: Palette, id: string, title: string, body: () => Element, initiallyOpen = false): Element {
    return trace(t, id, title, initiallyOpen !== this.toggled.has(id), cx => this.toggle(id, cx), body)
  }

  rows(t: Palette, task: string, history: readonly ThreadCard[], actions?: ThreadActions,
    liveEvents?: ReadonlyMap<string, () => Element>): Element[] {
    const cards = displayAnswers(history)
    const questions = new Map(cards.flatMap(({ key, ask, line }) => ask === null ? [] : [[key, { ask, line }] as const]))
    const answered = new Set(cards.flatMap(({ line, questionKey }) => line.kind === "answer" && questionKey !== null ? [questionKey] : []))
    const rows = cards.filter(card => !answered.has(card.key)).map(card => {
      const id = `${task}-${card.key}`
      const { line } = card
      const source = line.kind === "answer" && card.questionKey !== null ? questions.get(card.questionKey) : undefined
      const event = line.kind === "question" && line.id !== null ? liveEvents?.get(line.id) : undefined
      const failure = threadRunFailure(task, source?.line ?? line)
      const answer = `${line.who === "user" ? "You chose" : "Chose"}: ${line.text}`
      const body = event !== undefined ? event()
        : failure !== null ? v_flex().gap(8)
          .child(source === undefined ? failureHeading(t, id) : messageProse(`${id}-answer`, answer))
          .child(failureCause(t, id, failure))
          .children(failureEvidence(t, id, failure, this.toggled.has(id), cx => this.toggle(id, cx)))
        : source === undefined ? this.entry(t, id, card, actions)
        : this.disclosure(t, id, answer, () => questionnaire(t, id, original(t, id, source.ask, "review"),
          { mode: "review", selected: selectedAnswer(source.ask, line.text) }), this.options.expandAnswers)
      return threadRow(t, whoLabel(line), line.who === "user" ? "user-round" : "bot", body)
    })
    const decisions = threadDecided(t, { task, entries: cards.filter(({ line, questionKey }) =>
      line.kind !== "answer" || questionKey === null || !questions.has(questionKey)).map(({ line }) => line) })
    if (decisions.length > 0) rows.push(this.disclosure(t, `${task}-decided`, "Decision record",
      () => v_flex().gap(8).children(decisions)))
    return rows
  }

  private question(t: Palette, id: string, card: ThreadCard, ask: AskText, actions?: ThreadActions): Element {
    const draft = actions?.draft(card)
    const controls: PickControls = actions !== undefined && card.reply !== null && draft !== undefined && ask.options.length > 0 ? {
      mode: "answer", selected: selectedChoice(ask, draft),
      select: (i, cx) => actions.choose(card, ask.options[i].text, cx),
      submit: actions.sent(card)?.kind === "sending" ? null : cx => actions.submit(card, cx)
    } : { mode: "review", selected: null }
    return questionnaire(t, id, original(t, id, ask, controls.mode), controls)
  }

  private entry(t: Palette, id: string, card: ThreadCard, actions?: ThreadActions): Element {
    const { ask } = card
    const form = v_flex().w_full().min_w_0().gap(8)
    if (ask === null) form.child(messageMarkdown(t, id, card.line.text))
    else form.child(this.question(t, id, card, ask, actions))
    if (actions !== undefined && card.reply !== null) {
      const reply = actions.reply(card)
      if (ask !== null && ask.options.length > 0 && reply.length > 0) {
        form.child(this.disclosure(t, `${id}-write`, "Write a different answer", () => v_flex().children(reply)))
      } else form.children(reply)
      if (actions.sent(card)?.kind === "sending") form.child(novaSpinner(t.foreground, 16))
      form.children(actions.failure(card))
    }
    if (card.waitsOn.length > 0) form.child(div().text_color(t.muted).child(waitsOnLabel(card.waitsOn)))
    return form
  }
}
