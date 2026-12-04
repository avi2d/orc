import { type Context, type Element, div } from "gpui-kit"
import { InputState, h_flex, v_flex } from "gpui-base"
import { type Sent, failureLine, optionTile, section, sendOrc } from "./ask-view"
import { linkedCardText } from "./links-view"
import { messageMarkdown, messageProse } from "./message-view"
import { button, card, field, fieldWithButton, kbd, radio, watchFieldFocus } from "./nova-orc"
import { eventText, failureCause, failureDisclosure, failureEvidence, failureHeading, failureOption } from "./run-failure-view"
import type { RunFailure } from "./run-failure"
import { type InboxApproval, type InboxItem, choice, inboxArgv, optionByNumber } from "./inbox"
import type { palette } from "./nova-theme"
import { shortTime } from "./task"
import { type AskOption, whoLabel } from "./thread"
import { novaBadge, novaHighlight, novaItemRow, novaSpeakerAvatar } from "./nova-surfaces"

type Palette = ReturnType<typeof palette>

const inboxKind: Readonly<Record<InboxItem["kind"], string>> = {
  question: "Question", decision: "Decision", hold: "Hold", pr: "PR", event: "Event"
}

const ageLabel = (seconds: number): string => {
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor(seconds / 3600) % 24
  const minutes = Math.floor(seconds / 60) % 60
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${minutes}m`
  return minutes > 0 ? `${minutes}m` : `${seconds}s`
}

type Choice = ReturnType<typeof choice>
type WriteChoice = Extract<Choice, { kind: "write" }>
type AskMerge = (item: InboxApproval) => void

export interface AnswerBoxes {
  readonly placeholder: string
  readonly pick: "send" | "fill"
}

const inboxBoxes: AnswerBoxes = { placeholder: "Write an answer", pick: "send" }

export const threadBoxes: AnswerBoxes = { placeholder: "Or write your own answer", pick: "fill" }

const keyedOptions = 9

const usesQuestionCard = (item: InboxItem): boolean =>
  item.kind === "question" || item.kind === "decision"

const needsAnswerBox = (item: InboxItem): boolean =>
  item.action.kind !== "merge" && item.action.kind !== "unavailable"

// A drag over the TextView can also dispatch a click to the option row.
const optionDetail = (t: Palette, id: string, text: string): Element =>
  div().min_w_0().child(messageProse(id, text).text_size(12).text_color(t.muted).whitespace_normal())
    .on_click((_event, cx) => cx.stop_propagation())

export class InboxAnswers {
  readonly boxes = new Map<string, InputState>()
  readonly sent = new Map<string, Sent>()
  readonly recorded = new Set<string>()
  readonly writing = new Map<string, WriteChoice>()
  readonly picked = new Map<string, string>()
  private readonly eventDrafts = new Map<string, string>()
  private readonly eventDetails = new Set<string>()
  private readonly eventWriting = new Set<string>()
  readonly typed = new Map<string, string>()
  readonly items = new Map<string, InboxItem>()
  readonly reload: (cx: Context) => void
  readonly look: AnswerBoxes

  constructor(reload: (cx: Context) => void, look: AnswerBoxes = inboxBoxes) {
    this.reload = reload
    this.look = look
  }

  sync(cx: Context, items: ReadonlyArray<InboxItem>): void {
    const wanted = new Set(items.map((item) => item.key))
    for (const key of this.recorded) if (!wanted.has(key)) this.recorded.delete(key)
    for (const key of this.sent.keys()) if (!wanted.has(key)) this.sent.delete(key)
    for (const key of this.items.keys()) if (!wanted.has(key)) this.items.delete(key)
    for (const item of items) this.items.set(item.key, item)
    const dropped = this.dropBoxes(wanted)
    const added = this.addBoxes(items)
    if (dropped || added) cx.notify()
  }

  dropBoxes(wanted: ReadonlySet<string>): boolean {
    let dropped = false
    for (const [key, box] of this.boxes) {
      if (wanted.has(key)) continue
      box.release()
      this.boxes.delete(key)
      this.writing.delete(key)
      this.picked.delete(key)
      this.typed.delete(key)
      this.eventDrafts.delete(key)
      this.eventDetails.delete(key)
      this.eventWriting.delete(key)
      dropped = true
    }
    return dropped
  }

  addBoxes(items: ReadonlyArray<InboxItem>): boolean {
    let added = false
    for (const item of items) {
      if (this.boxes.has(item.key) || !needsAnswerBox(item)) continue
      const box = watchFieldFocus(InputState.new({ placeholder: this.look.placeholder }))
      if (item.action.kind === "run-died") {
        box.on("submit", (_event, submitCx) => this.sendEvent(submitCx, item))
        box.on("change", (_event, changeCx) => changeCx.notify())
      } else {
        box.on("submit", (_event, submitCx) => this.answerFromBox(submitCx, item))
        if (this.look.pick === "fill" || usesQuestionCard(item)) box.on("change", (_event, changeCx) => this.typedIn(changeCx, item.key))
      }
      this.boxes.set(item.key, box)
      added = true
    }
    return added
  }

  busy(key: string): boolean {
    return this.recorded.has(key) || this.sent.get(key)?.kind === "sending"
  }

  send(cx: Context, item: InboxItem, argv: ReadonlyArray<string>): void {
    if (this.busy(item.key)) return
    sendOrc(this, cx, item.key, argv, () => {
      this.recorded.add(item.key)
      this.picked.delete(item.key)
      this.eventDrafts.delete(item.key)
      this.boxes.get(item.key)?.set_value("")
    })
  }

  answerFromBox(cx: Context, item: InboxItem): void {
    const box = this.boxes.get(item.key)
    if (box === undefined) return
    const argv = inboxArgv(item, box.value(), this.writing.get(item.key)?.prefix)
    if (argv !== null) this.send(cx, item, argv)
  }

  choose(cx: Context, item: InboxItem, option: AskOption, askMerge: AskMerge): void {
    if (this.busy(item.key)) return
    const action = choice(item, option)
    switch (action.kind) {
      case "reply": {
        const argv = inboxArgv(item, action.words)
        if (argv !== null) this.send(cx, item, argv)
        break
      }
      case "write": {
        this.writing.set(item.key, action)
        this.boxes.get(item.key)?.focus()
        cx.notify()
        break
      }
      case "merge": {
        if (item.kind === "pr") askMerge(item)
        break
      }
      case "unavailable": break
    }
  }

  focusBox(key: string): boolean {
    const box = this.boxes.get(key)
    box?.focus()
    return box !== undefined
  }

  typedIn(cx: Context, key: string): void {
    const box = this.boxes.get(key)
    const item = this.items.get(key)
    if (box === undefined || item === undefined) return
    const before = this.typed.get(key) ?? ""
    const after = box.value()
    this.typed.set(key, after)
    const option = this.writing.has(key) ? null : optionByNumber(item, before, after)
    if (option !== null && !this.busy(key)) this.fill(item, option)
    cx.notify()
  }

  fill(item: InboxItem, option: AskOption): void {
    const box = this.boxes.get(item.key)
    const action = choice(item, option)
    if (box === undefined || (action.kind !== "reply" && action.kind !== "write")) return
    if (action.kind === "reply") this.writing.delete(item.key)
    else this.writing.set(item.key, action)
    box.set_value(action.kind === "reply" ? action.words : "")
    this.typed.set(item.key, box.value())
    this.picked.set(item.key, option.letter)
    box.focus()
  }

  pick(cx: Context, item: InboxItem, option: AskOption, askMerge: AskMerge): void {
    if (this.busy(item.key)) return
    if (choice(item, option).kind === "merge" && item.kind === "pr") askMerge(item)
    else this.fill(item, option)
    cx.notify()
  }

  isPicked(item: InboxItem, option: AskOption): boolean {
    if (this.picked.get(item.key) !== option.letter) return false
    const action = choice(item, option)
    if (action.kind === "write") return this.writing.get(item.key)?.prefix === action.prefix
    return action.kind === "reply" && this.boxes.get(item.key)?.value() === action.words
  }

  optionRow(t: Palette, item: InboxItem, option: AskOption, index: number, askMerge: AskMerge): Element {
    const enabled = !this.busy(item.key) && choice(item, option).kind !== "unavailable"
    const checked = this.isPicked(item, option)
    const id = `option-${item.key}-${option.letter}`
    const outcome = option.outcome ?? "No outcome recorded"
    const row = novaItemRow(t.mode, checked, enabled).id(id).gap(10).items_start().px(8).py(6).min_w_0()
      .child(div().h(20).flex().items_center().child(radio(t, checked)))
      .child(v_flex().flex_1().min_w_0().gap(2)
        .child(h_flex().gap(8).items_center().flex_wrap()
          .child(linkedCardText(`${id}-text`, option.text).min_w_0().text_size(13).font_weight(500).text_color(t.foreground).whitespace_normal())
          .children(option.text === item.recommendation
            ? [novaBadge(t.mode, "Recommended", "outline").text_color(t.working).border_color(t.working)] : []))
        .child(optionDetail(t, `${id}-outcome`, outcome))
        .children(option.picture === null ? [] : [optionDetail(t, `${id}-picture`, `Picture: ${option.picture}`)]))
      .children(index < keyedOptions ? [kbd(t, String(index + 1))] : [])
    return enabled
      ? row.on_click((_event, cx) => this.pick(cx, item, option, askMerge))
      : row.opacity(0.5)
  }

  askActions(t: Palette, item: InboxItem): ReadonlyArray<Element> {
    if (this.recorded.has(item.key)) return [div().text_color(t.done).child("Answer recorded")]
    if (this.sent.get(item.key)?.kind === "sending") return [div().text_color(t.muted).child("Sending answer")]
    if (item.action.kind === "unavailable") return [div().text_color(t.muted).child("This answer cannot be sent from the app.")]
    const box = this.boxes.get(item.key)
    if (box === undefined) return []
    const writing = this.writing.get(item.key)
    return [
      ...(writing === undefined ? [] : [div().text_size(12).text_color(t.muted).child(writing.label)]),
      fieldWithButton(t, box, button(t, `send-${item.key}`, "Send answer", "primary", 32,
        box.value().trim() === "" ? null : cx => this.answerFromBox(cx, item)))
    ]
  }

  private toggle(open: Set<string>, key: string, cx: Context): void {
    if (!open.delete(key)) open.add(key)
    cx.notify()
  }

  private eventArgv(item: InboxItem): ReadonlyArray<string> | null {
    const words = this.eventWriting.has(item.key) || item.ask.options.length === 0
      ? this.boxes.get(item.key)?.value() : this.eventDrafts.get(item.key)
    return words === undefined ? null : inboxArgv(item, words)
  }

  private sendEvent(cx: Context, item: InboxItem): void {
    const argv = this.eventArgv(item)
    if (argv !== null) this.send(cx, item, argv)
  }

  private eventControls(t: Palette, item: InboxItem, id: string): readonly Element[] {
    const key = item.key
    if (this.recorded.has(key)) return [eventText(`${id}-recorded`, "Answer recorded").text_color(t.done)]
    if (this.busy(key)) return [eventText(`${id}-sending`, "Sending answer")]
    const box = this.boxes.get(key)
    if (box === undefined) return []
    const writing = this.eventWriting.has(key)
    return [
      ...(item.ask.options.length === 0 ? [] : [
        eventText(`${id}-question`, item.ask.question).font_semibold(),
        v_flex().gap(4).children(item.ask.options.map(option => {
          const action = choice(item, option)
          return failureOption(t, `${id}-pick-${option.letter}`, option,
            !writing && this.eventDrafts.get(key) === option.text, option.text === item.recommendation,
            action.kind !== "reply" ? null : cx => {
              this.eventDrafts.set(key, action.words)
              this.eventWriting.delete(key)
              cx.notify()
            })
        })),
        failureDisclosure(t, `${id}-write`, "Write a different answer", writing, cx => {
          this.toggle(this.eventWriting, key, cx)
          if (!writing) box.focus()
        })
      ]),
      ...(!writing && item.ask.options.length > 0 ? [] : [field(t, box, 32).w_full().flex_none()]),
      h_flex().items_center().justify_between().gap(8).flex_wrap()
        .child(eventText(`${id}-effect`, "Sending an answer does not start a run."))
        .child(button(t, `send-${key}`, "Send answer", "primary", 32,
          this.eventArgv(item) === null ? null : cx => this.sendEvent(cx, item))),
      ...failureLine(t, this.sent.get(key))
    ]
  }

  private eventCard(t: Palette, item: InboxItem, failure: RunFailure): Element {
    const id = `run-died-${item.key}`
    const label = [this.look.pick === "send" ? item.task : null, "Event", item.asked === null ? null : shortTime(item.asked)]
      .filter(part => part !== null).join(" · ")
    const open = this.eventDetails.has(item.key)
    const outcomes = item.ask.options.flatMap(option => option.outcome === undefined ? [] : [
      eventText(`${id}-outcome-${option.letter}`, option.outcome)
    ])
    return card(t).id(`item-${item.key}`).w_full().min_w_0().flex_shrink_0().p(12).gap(8)
      .child(eventText(`${id}-meta`, label, "xs").text_color(t.muted))
      .child(failureHeading(t, id))
      .child(failureCause(t, id, failure))
      .children(this.eventControls(t, item, id))
      .children(failureEvidence(t, id, failure, open, cx => this.toggle(this.eventDetails, item.key, cx), outcomes))
  }

  askCard(t: Palette, item: InboxItem, askMerge: AskMerge): Element {
    if (item.action.kind === "run-died") return this.eventCard(t, item, item.action.failure)
    const ask = item.ask
    const asked = [inboxKind[item.kind], ...(item.asked === null ? [] : [shortTime(item.asked)])].join(" · ")
    return card(t).id(`${this.look.pick === "send" ? "item" : "ask"}-${item.key}`).p(12).gap(8).w_full().min_w_0().flex_shrink_0()
      .child(h_flex().gap(8).items_center().text_size(12).flex_wrap()
        .children(this.look.pick === "fill" ? [] : [novaSpeakerAvatar(t.mode, whoLabel(item), item.who === "user" ? "user-round" : "bot", 16)])
        .child(div().text_color(t.muted).child(asked))
        .children(item.overdueSeconds === undefined ? [] : [div().text_color(t.blocked).child(`Overdue · Waited ${ageLabel(item.overdueSeconds)}`)]))
      .child(messageMarkdown(t, `question-${item.key}`, ask.question).font_weight(600))
      .children(ask.context === null ? [] : [messageMarkdown(t, `context-${item.key}`, ask.context)])
      .child(ask.options.length === 0 ? div().text_size(12).text_color(t.muted).child("No options recorded")
        : v_flex().gap(2).children(ask.options.map((option, index) => this.optionRow(t, item, option, index, askMerge))))
      .children(item.recommendation === null || ask.options.some((option) => option.text === item.recommendation) ? []
        : [messageProse(`ask-recommendation-${item.key}`, `Recommended: ${item.recommendation}`).text_size(12).text_color(t.muted).whitespace_normal()])
      .children(item.action.kind !== "event" ? [] : [div().text_size(12).text_color(t.muted).whitespace_normal().child("An answer records your choice. It does not run the command in the outcome.")])
      .children(this.askActions(t, item))
      .children(failureLine(t, this.sent.get(item.key)))
  }

  option(t: Palette, item: InboxItem, option: AskOption, askMerge: AskMerge): Element {
    const enabled = !this.busy(item.key) && choice(item, option).kind !== "unavailable"
    const id = `option-${item.key}-${option.letter}`
    const tile = optionTile(t, id, option, label => messageMarkdown(t, `${id}-label`, label, enabled ? t.foreground : t.dim))
      .max_w_full().when(option.text === item.recommendation, shown => shown.border_color(t.ring))
    const display = enabled ? novaHighlight(t.mode, tile, false)
      .on_click((_event, cx) => this.choose(cx, item, option, askMerge)) : tile.text_color(t.dim)
    return v_flex().gap(3).min_w_0().items_start()
      .child(display)
      .child(messageMarkdown(t, `${id}-outcome`, option.outcome ?? "No outcome recorded", t.muted))
  }

  actions(t: Palette, item: InboxItem, askMerge: AskMerge): ReadonlyArray<Element> {
    if (this.recorded.has(item.key)) return [div().text_color(t.done).child("Answer recorded")]
    if (this.sent.get(item.key)?.kind === "sending") return [div().text_color(t.muted).child("Sending answer")]
    if (item.action.kind === "unavailable") return [div().text_color(t.muted).child("This answer cannot be sent from the app.")]
    if (item.kind === "pr" && item.ask.options.length === 0) return [h_flex().justify_end().child(button(t, `approve-${item.key}`, "Merge PR", "primary", 32, () => askMerge(item)))]
    const box = this.boxes.get(item.key)
    if (box === undefined) return []
    return [section(t, this.writing.get(item.key)?.label ?? "Your answer",
      fieldWithButton(t, box, button(t, `send-${item.key}`, "Send", "primary", 32, (cx) => this.answerFromBox(cx, item))))]
  }

  item(t: Palette, item: InboxItem, askMerge: AskMerge): Element {
    if (item.action.kind === "run-died") return this.eventCard(t, item, item.action.failure)
    if (usesQuestionCard(item)) return this.askCard(t, item, askMerge)
    const ask = item.ask
    return card(t).id(`item-${item.key}`).gap(6).p(12).min_w_0().flex_shrink_0()
      .child(h_flex().gap(8).items_start()
        .child(div().flex_none().font_semibold().child(item.task))
        .child(div().flex_1().min_w_0().child(messageMarkdown(t, `title-${item.key}`, item.title, t.muted))))
      .child(h_flex().gap(6).items_center().text_size(12).flex_wrap()
        .child(novaSpeakerAvatar(t.mode, whoLabel(item), item.who === "user" ? "user-round" : "bot", 16))
        .child(div().text_color(t.muted).child(inboxKind[item.kind]))
        .children(item.asked === null ? [] : [div().text_color(t.muted).child(shortTime(item.asked))])
        .children(item.overdueSeconds === undefined ? [] : [div().text_color(t.blocked).child(`Overdue · Waited ${ageLabel(item.overdueSeconds)}`)]))
      .child(section(t, "About", messageMarkdown(t, `question-${item.key}`, ask.question)))
      .child(ask.options.length === 0 ? div().text_color(t.muted).child("No options recorded")
        : section(t, "Options", v_flex().gap(8).children(ask.options.map((option) => this.option(t, item, option, askMerge)))))
      .children(item.action.kind !== "event" ? [] : [div().text_color(t.muted).whitespace_normal().child("An answer records your choice. It does not run the command in the outcome.")])
      .child(section(t, "Recommendation", messageMarkdown(t, `recommendation-${item.key}`, item.recommendation ?? "No recommendation recorded")))
      .children(this.actions(t, item, askMerge))
      .children(failureLine(t, this.sent.get(item.key)))
      .children(ask.context === null ? [] : [section(t, "Details", messageMarkdown(t, `context-${item.key}`, ask.context))])
  }
}
