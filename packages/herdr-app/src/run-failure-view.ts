import { div, type Context, type Element } from "gpui-kit"
import { Button, h_flex } from "gpui-base"
import { codeBlock } from "./conversation-kit"
import { messageProse } from "./message-view"
import { novaDisclosureTrigger } from "./nova-controls"
import { radio } from "./nova-orc"
import { novaIcon } from "./nova-icon"
import { novaBadge, novaHighlight } from "./nova-surfaces"
import { nova, space } from "./nova-tokens"
import type { Palette } from "./nova-theme-values"
import type { RunFailure } from "./run-failure"
import type { AskOption } from "./thread"

type Press = (cx: Context) => void

export const eventText = (id: string, text: string, size: "xs" | "body" | "base" = "body"): Element =>
  messageProse(id, text).font_family(nova.font.sans).text_size(nova.size[size])
    .line_height(`${nova.lineHeight[size]}px`).whitespace_normal()

export const failureHeading = (t: Palette, id: string): Element =>
  h_flex().items_center().gap(space(2))
    .child(novaIcon("circle-alert", space(4), t.ansi1))
    .child(eventText(`${id}-heading`, "Run failed", "base").font_semibold())

export const failureCause = (t: Palette, id: string, failure: RunFailure): Element =>
  eventText(`${id}-cause`, failure.reason ?? "Cause unknown.").text_color(t.foreground).font_semibold()

export const failureDisclosure = (t: Palette, id: string, label: string, open: boolean, toggle: Press): Element =>
  novaDisclosureTrigger(t.mode, id, label, div().whitespace_normal().child(label), open, toggle)
    .text_color(t.foreground).text_size(nova.size.body).line_height(`${nova.lineHeight.body}px`)

export const failureEvidence = (t: Palette, id: string, failure: RunFailure, open: boolean, toggle: Press,
  outcomes: readonly Element[] = []): readonly Element[] => {
  if (failure.details === "" && outcomes.length === 0) return []
  return [
    failureDisclosure(t, `${id}-details`, "Technical details", open, toggle),
    ...(open ? [
      ...(failure.details === "" ? [] : [codeBlock(t, `${id}-evidence`, "Failure evidence", failure.details, false, cx => cx.stop_propagation())]),
      ...outcomes
    ] : [])
  ]
}

const answerLabel = (words: string): string => {
  if (words === "rerun") return "Rerun"
  if (words === "sign in again, then rerun") return "Rerun after signing in"
  if (words === "close") return "Leave task closed"
  return words
}

export const failureOption = (t: Palette, id: string, option: AskOption, checked: boolean, recommended: boolean, pick: Press | null): Element => {
  const label = answerLabel(option.text)
  const control = Button.new(id).pressed(checked).disabled(pick === null)
    .accessibility_label(recommended ? `${label}, recommended` : label).w_full().min_h(space(9))
    .px(space(2)).py(space(1)).rounded(nova.radius.md).border(nova.border)
    .border_color(checked ? t.solid : t.ring).focus(style => style.border_color(t.foreground)).justify_start()
    .child(h_flex().gap(space(2)).w_full().items_center().flex_wrap()
      .child(radio(t, checked))
      .child(div().min_w_0().flex_1().text_color(t.foreground).font_family(nova.font.sans).font_medium()
        .text_size(nova.size.body).line_height(`${nova.lineHeight.body}px`).whitespace_normal().child(label))
      .children(recommended ? [novaBadge(t.mode, "Recommended", "outline").text_color(t.working).border_color(t.working)] : []))
  return pick === null ? control.opacity(0.5) : novaHighlight(t.mode, control, checked).on_click((_event, cx) => pick(cx))
}
