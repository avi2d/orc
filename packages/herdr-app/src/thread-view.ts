import { type Element, div } from "gpui-kit"
import { h_flex, v_flex } from "gpui-base"
import { optionView, section } from "./ask-view"
import { waitsOnLabel } from "./inbox"
import { linkedText } from "./links-view"
import { messageProse } from "./message-view"
import { card as cardFrame } from "./nova-orc"
import { novaDivider, novaInset } from "./nova-surfaces"
import type { LinkPalette, palette } from "./nova-theme"
import { shortTime } from "./task"
import { threadRow } from "./thread-row"
import { type AgentDecidedLine, type AskOption, type DecidedLine, type Thread, type ThreadCard, type ThreadLine, threadDecisions, whoLabel } from "./thread"

type Palette = ReturnType<typeof palette>

export interface ThreadControls {
  readonly option: (card: ThreadCard, option: AskOption, shown: Element) => Element
  readonly reply: (card: ThreadCard) => ReadonlyArray<Element>
  readonly failure: (card: ThreadCard) => ReadonlyArray<Element>
}

export const readOnlyThread: ThreadControls = { option: (_card, _option, shown) => shown, reply: () => [], failure: () => [] }

const lineHeader = (t: Palette, line: ThreadLine, what: string): Element =>
  h_flex().gap(6).text_size(12)
    .child(div().text_color(t.muted).child(what))
    .children(line.at === null ? [] : [div().text_color(t.dim).child("·"), div().text_color(t.dim).child(shortTime(line.at))])

const askBody = (t: Palette, card: ThreadCard, controls: ThreadControls, links: LinkPalette | undefined): ReadonlyArray<Element> => {
  const ask = card.ask
  if (ask === null) return [linkedText(`text-${card.key}`, card.line.text, undefined, links)]
  const pictures = ask.options.flatMap((option) => option.picture === null ? [] : [`${option.letter}) ${option.picture}`])
  return [
    ...(ask.context === null ? [] : [section(t, "Context", linkedText(`context-${card.key}`, ask.context, undefined, links))]),
    section(t, "Question", linkedText(`question-${card.key}`, ask.question, undefined, links)),
    ...(ask.options.length === 0 ? [] : [section(t, "Options", h_flex().flex_wrap().gap(8).children(ask.options.map((option) =>
      optionView(t, `option-${card.key}-${option.letter}`, option, (shown) => controls.option(card, option, shown), links))))]),
    ...(pictures.length === 0 ? [] : [section(t, "Evidence", v_flex().text_color(t.muted).children(pictures.map((picture, index) => linkedText(`picture-${card.key}-${index}`, picture, undefined, links))))])
  ]
}

export const threadEntry = (t: Palette, card: ThreadCard, controls: ThreadControls, links?: LinkPalette): Element => {
  if (card.questionKey !== null) {
    const row = novaInset(t.mode).id(`entry-${card.key}`).gap(4).p(8)
    const body = (card.line.kind === "answer" ? row : novaDivider(t.mode, row.ml(24), "left"))
      .child(lineHeader(t, card.line, card.what)).child(linkedText(`text-${card.key}`, card.line.text, undefined, links))
    return threadRow(t, whoLabel(card.line), card.line.who === "user" ? "user-round" : "bot", body)
  }
  const body = cardFrame(t).id(`entry-${card.key}`).gap(6).p(10)
    .child(lineHeader(t, card.line, card.what)).children(askBody(t, card, controls, links))
    .children(controls.reply(card))
    .children(card.waitsOn.length === 0 ? [] : [div().text_color(t.muted).child(waitsOnLabel(card.waitsOn))])
    .children(controls.failure(card))
  return threadRow(t, whoLabel(card.line), card.line.who === "user" ? "user-round" : "bot", body)
}

const decisionProse = (id: string, text: string, links: LinkPalette | undefined): Element =>
  links === undefined ? messageProse(id, text) : linkedText(id, text, undefined, links)

const decidedGroup = (t: Palette, key: "owner" | "agent", lines: ReadonlyArray<DecidedLine | AgentDecidedLine>, links: LinkPalette | undefined): Element =>
  v_flex().id(`decided-by-${key}`).child(threadRow(t, key === "owner" ? "You" : "Decider", key === "owner" ? "user-round" : "bot",
    v_flex().gap(6)
      .child(div().text_size(12).font_semibold().text_color(t.muted).child(key === "owner" ? "You chose" : "Chose"))
      .children(lines.map((line) => cardFrame(t).id(`decided-${key}-${line.key}`).gap(4).p(10).min_w_0()
        .child(div().text_size(12).font_semibold().child(line.what))
        .child(decisionProse(`decided-text-${key}-${line.key}`, line.words, links))
        .children("basis" in line && line.basis !== null ? [section(t, "Basis", decisionProse(`decided-basis-${key}-${line.key}`, line.basis, links).whitespace_normal())] : [])))))

export const threadDecided = (t: Palette, told: Thread, links?: LinkPalette): ReadonlyArray<Element> => {
  const { owner, agent } = threadDecisions(told)
  return [
    ...(owner.length === 0 ? [] : [decidedGroup(t, "owner", owner, links)]),
    ...(agent.length === 0 ? [] : [decidedGroup(t, "agent", agent, links)])
  ]
}
