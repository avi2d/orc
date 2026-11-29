import { type Context, type Element, div } from "gpui-kit"
import { ScrollHandle, h_flex, v_flex } from "gpui-base"
import { type ActivityMeta, type OpenActivityLink, activityRow, activityWidth, richBody } from "./activity-kit"
import { optionView, section } from "./ask-view"
import { waitsOnLabel } from "./inbox"
import { button } from "./kit"
import { linkedText } from "./links-view"
import { type LinkPalette, linksOn, type palette } from "./palette"
import { shortTime } from "./task"
import { type AgentDecidedLine, type AskOption, type DecidedLine, type Thread, type ThreadCard, threadDecisions, whoLabel } from "./thread"

type Palette = ReturnType<typeof palette>
export type JumpTo = (key: string, cx: Context) => void

export interface ThreadControls {
  readonly option: (card: ThreadCard, option: AskOption, shown: Element) => Element
  readonly reply: (card: ThreadCard) => ReadonlyArray<Element>
  readonly failure: (card: ThreadCard) => ReadonlyArray<Element>
}

export const readOnlyThread: ThreadControls = { option: (_card, _option, shown) => shown, reply: () => [], failure: () => [] }

export interface ThreadLook {
  readonly links?: LinkPalette
  readonly openLink?: OpenActivityLink
  readonly jump?: JumpTo
}

const localDay = (at: string | null): string | null => {
  const formatted = at === null ? "" : shortTime(at)
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(formatted) ? formatted.slice(0, 10) : null
}

const activityTime = (at: string | null): ActivityMeta["time"] =>
  at === null ? null : { label: localDay(at) === null ? at : shortTime(at).slice(11), full: at }

export const threadMeta = (card: ThreadCard, jump: JumpTo | undefined): ActivityMeta => {
  const { line, what, questionKey, holdKey } = card
  const related = questionKey ?? holdKey
  return {
    who: whoLabel(line), what, time: activityTime(line.at),
    ...(related === undefined || jump === undefined ? {} : {
      related: { label: questionKey === null ? "View hold" : "View question", open: (cx: Context) => jump(related, cx) }
    })
  }
}

const askBody = (t: Palette, card: ThreadCard, controls: ThreadControls, look: ThreadLook, links: LinkPalette): ReadonlyArray<Element> => {
  const ask = card.ask
  const body = (id: string, words: string) => richBody(t, `${id}-${card.key}`, words, look.openLink, links)
  if (ask === null) return [body("text", card.line.text)]
  const evidence = ask.options.filter((option) => option.picture !== null)
  return [
    body("question-text", ask.question),
    ...(ask.context === null ? [] : [section(t, "Context", body("context", ask.context))]),
    ...(ask.options.length === 0 ? [] : [section(t, "Options", h_flex().flex_wrap().gap(8).children(ask.options.map((option) =>
      optionView(t, `option-${card.key}-${option.letter}`, option, (shown) => controls.option(card, option, shown), look.links ?? linksOn(t.background), look.openLink))))]),
    ...(evidence.length === 0 ? [] : [section(t, "Evidence", v_flex().gap(4).text_color(t.muted).children(evidence.map((option) =>
      linkedText(`picture-${card.key}-${option.letter}`, `${option.letter}) ${option.picture}`, look.openLink, links).whitespace_normal())))])
  ]
}

export const threadEntry = (t: Palette, card: ThreadCard, controls: ThreadControls, look: ThreadLook = {}): Element => {
  const reply = controls.reply(card)
  const links = look.links ?? linksOn(reply.length > 0 ? t.raised : t.background)
  return activityRow(t, `entry-${card.key}`, threadMeta(card, look.jump), [
    ...askBody(t, card, controls, look, links),
    ...reply,
    ...(card.waitsOn.length === 0 ? [] : [div().text_color(t.muted).child(waitsOnLabel(card.waitsOn))]),
    ...controls.failure(card)
  ], reply.length > 0)
}

const decidedGroup = (t: Palette, id: string, heading: string, lines: ReadonlyArray<DecidedLine | AgentDecidedLine>, jump: JumpTo): ReadonlyArray<Element> =>
  lines.length === 0 ? [] : [v_flex().id(`decided-by-${id}`).gap(4)
    .child(div().text_size(12).font_semibold().text_color(t.muted).child(heading))
    .children(lines.map((line) => v_flex().gap(2).items_start().min_w_0()
      .child(button(t, `decided-${id}-${line.key}`, line.what, "ghost", 24, (cx) => jump(line.key, cx)))
      .children("basis" in line ? [div().px(10).text_size(12).text_color(t.muted).whitespace_normal().child(`Basis: ${line.basis ?? line.words}`)] : [])))]

export class ThreadNavigation {
  readonly scroll = ScrollHandle.new()
  private openFor: string | null = null

  reset(): void {
    this.openFor = null
    this.scroll.scroll_to_item(0)
  }

  index(t: Palette, id: string, thread: Thread, jump: JumpTo): ReadonlyArray<Element> {
    const { owner, agent } = threadDecisions(thread)
    const count = owner.length + agent.length
    if (count === 0) return []
    const open = this.openFor === id
    return [v_flex().id("thread-decisions").max_w(activityWidth).w_full().px(12).gap(4).items_start()
      .child(button(t, "thread-decisions-toggle", `Decisions (${count}) ${open ? "▾" : "▸"}`, "ghost", 24, (cx) => {
        this.openFor = open ? null : id
        cx.notify()
      }).pressed(open))
      .children(open ? [
        ...decidedGroup(t, "owner", "Decided by the owner", owner, jump),
        ...decidedGroup(t, "agent", "Decided by the agent", agent, jump)
      ] : [])]
  }
}

export const threadTimeline = (
  t: Palette, id: string, thread: Thread, cards: ReadonlyArray<ThreadCard>, navigation: ThreadNavigation,
  draw: (card: ThreadCard, jump: JumpTo) => Element
): ReadonlyArray<Element> => {
  const offsets = new Map<string, number>()
  const jump: JumpTo = (key, cx) => {
    const index = offsets.get(key)
    if (index === undefined) return
    navigation.scroll.scroll_to_item(index)
    cx.notify()
  }
  const rows = [...navigation.index(t, id, thread, jump)]
  let day: string | null = null
  for (const card of cards) {
    const at = localDay(card.line.at)
    if (at !== null && at !== day) {
      day = at
      rows.push(div().max_w(activityWidth).w_full().px(12).py(4).border_b(1).border_color(t.border)
        .text_size(12).font_semibold().text_color(t.muted).child(at))
    }
    offsets.set(card.key, rows.length)
    rows.push(draw(card, jump))
  }
  return rows
}
