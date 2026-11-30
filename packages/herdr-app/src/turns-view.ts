import { type Color, type Context, type Element, div } from "gpui-kit"
import { type ScrollHandle, h_flex, v_flex } from "gpui-base"
import { MeasuredRows } from "./measured-rows"
import { linkedText } from "./links-view"
import { messageMarkdown } from "./message-view"
import { novaDisclosureInset, novaDisclosureStill, novaDisclosureTrigger } from "./nova-controls"
import { novaIcon } from "./nova-icon"
import { card, checkIcon } from "./nova-orc"
import { novaCodeWell, novaSpeakerAvatar } from "./nova-surfaces"
import type { Reading } from "./orc-read"
import type { palette } from "./nova-theme"
import { type Turn, type TurnCall, outputSize, outputStart, turnHeader } from "./turns"

type Palette = ReturnType<typeof palette>

export interface TurnsOpen {
  readonly thinking: ReadonlySet<string>
  readonly calls: ReadonlySet<string>
}

export interface TurnsActions {
  readonly toggleThinking: (turn: string, cx: Context) => void
  readonly toggleCall: (call: string, cx: Context) => void
}

export interface TurnsWords {
  readonly reading: string
  readonly empty: string
}

const turnsPadding = 12
const turnsGap = 10
export class TurnRows extends MeasuredRows<Turn> {
  constructor() {
    super(turnsPadding, turnsGap, (turn) => turn.id)
  }
}

const outputLines = 20

const clock = (at: number): string => {
  const time = new Date(at)
  return `${time.getHours().toString().padStart(2, "0")}:${time.getMinutes().toString().padStart(2, "0")}`
}

const turnLines = (id: string, text: string): ReadonlyArray<Element> =>
  text.split("\n").map((line, index) => linkedText(`${id}-${index}`, line === "" ? " " : line))

const callView = (t: Palette, call: TurnCall, open: boolean, act: TurnsActions): Element => {
  const running = call.result.kind === "running"
  const status = running ? "running" : call.result.kind === "ok" ? "passed" : "failed"
  const contents = h_flex().flex_1().min_w_0().gap(8).items_center()
    .child(div().flex_none().text_color(t.dim).child(call.number))
    .child(running ? novaIcon("clock", 14, t.working) : checkIcon(t, status))
    .child(div().flex_shrink_0().font_semibold().child(call.name))
    .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(call.arguments))
    .child(div().flex_shrink_0().text_color(t.dim).child(outputSize(call.result)))
  if (call.result.kind === "running") return novaDisclosureStill(contents)
  const trigger = novaDisclosureTrigger(t.mode, `call-${call.id}`, `${call.name}, ${status}`, contents, open, cx => act.toggleCall(call.id, cx))
    .w_full()
  if (!open) return trigger
  const output = call.result.output === "" ? "No output" : outputStart(call.result.output, outputLines)
  return v_flex().child(trigger)
    .child(novaCodeWell(t.mode).ml(novaDisclosureInset).my(4)
      .text_color(call.result.kind === "failed" ? t.ansi1 : t.foreground)
      .children(turnLines(`call-output-${call.id}`, output)))
}

const turnView = (t: Palette, turn: Turn, open: TurnsOpen, act: TurnsActions): Element => {
  const header = h_flex().justify_between().items_center().gap(8).text_size(12).text_color(t.dim)
    .child(novaSpeakerAvatar(t.mode, "Agent reply", "bot", 24))
    .child(div().flex_none().font_semibold().text_color(t.foreground).child(turn.number.toString()))
    .child(div().flex_1().min_w(0).child(turnHeader(turn)))
    .child(div().flex_shrink_0().child(clock(turn.at)))
  const thinkingOpen = open.thinking.has(turn.id)
  return card(t).id(`turn-${turn.id}`).gap(8).p(12)
    .child(header)
    .when(turn.thinking !== "", (block) => block.child(v_flex().gap(4)
      .child(novaDisclosureTrigger(t.mode, `thinking-${turn.id}`, "Thinking", div().child("Thinking"), thinkingOpen,
        cx => act.toggleThinking(turn.id, cx)).text_color(t.muted))
      .when(thinkingOpen, (column) => column.child(v_flex().pl(novaDisclosureInset).text_color(t.muted)
        .child(messageMarkdown(t, `thinking-text-${turn.id}`, turn.thinking))))))
    .when(turn.text !== "", (block) => block.child(messageMarkdown(t, `turn-text-${turn.id}`, turn.text)))
    .when(turn.calls.length > 0, (block) => block.child(v_flex().gap(2).children(turn.calls.map((call) => callView(t, call, open.calls.has(call.id), act)))))
}

export const turnsView = (t: Palette, reading: Reading<ReadonlyArray<Turn>>, open: TurnsOpen, act: TurnsActions, scroll: ScrollHandle, words: TurnsWords, window?: TurnRows): Element => {
  const note = (text: string, color: Color): Element => div().p(16).text_color(color).child(text)
  if (reading.kind === "reading") return note(words.reading, t.muted)
  if (reading.kind === "failed") return note(reading.reason, t.blocked)
  if (reading.value.length === 0) return note(words.empty, t.muted)
  const row = window?.rows(scroll, reading.value)
  return v_flex().id("turns").size_full().overflow_y_scrollbar().track_scroll(scroll).p(turnsPadding).gap(turnsGap).text_size(13).text_color(t.foreground)
    .children(reading.value.map((turn) => {
      const draw = () => turnView(t, turn, open, act)
      return row === undefined ? draw() : row(turn.id, draw)
    }))
}
