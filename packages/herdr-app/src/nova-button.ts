import type { Context, Element } from "gpui-kit"
import { div } from "gpui-kit"
import { Button } from "gpui-base"
import { nova, novaColors, space, type NovaMode } from "./nova-tokens"

export type NovaPress = (cx: Context) => void
export type NovaButtonLook = "primary" | "secondary" | "ghost"

export const novaControl = (mode: NovaMode, id: string, body: Element | string, look: NovaButtonLook, press: NovaPress | null): Element => {
  const c = novaColors[mode]
  const ghost = look === "ghost"
  const primary = look === "primary"
  const frame = Button.new(id).rounded(nova.radius.md).border(nova.border)
    .border_color(look === "secondary" ? c.input : "#00000000")
    .bg(primary ? c.primary : ghost ? "#00000000" : mode === "dark" ? "#ffffff0b" : c.background)
    .text_color(primary ? c["primary-foreground"] : c.foreground)
    .font_family(nova.font.sans).text_size(nova.size.sm).font_weight(nova.weight.medium).child(body)
  if (press === null) return frame.disabled(true).opacity(0.5)
  return frame.cursor_pointer().on_click((_event, cx) => press(cx))
    .hover(style => primary ? style.bg(`${c.primary}cc`) : style.bg(c.accent))
    .active(style => primary ? style.bg(`${c.primary}bf`) : style.bg(c.border))
    .focus(style => style.border_color(c["muted-foreground"]))
}

export const novaButton = (mode: NovaMode, id: string, label: string, press: NovaPress | null): Element => {
  const colors = novaColors[mode]
  const fill = div().flex().flex_1().h_full().items_center().justify_center()
    .rounded(nova.radius.lg - nova.border).px(space(2.5)).bg(colors.primary)
    .text_color(colors["primary-foreground"]).text_size(nova.size.sm).font_family(nova.font.sans)
    .font_weight(nova.weight.medium).line_height(`${nova.lineHeight.sm}px`).child(label)
  const control = Button.new(id).h(space(8)).p(nova.border).rounded(nova.radius.lg)
  if (press === null) return control.disabled(true).opacity(0.5).child(fill)
  return control.cursor_pointer().border(nova.border).border_color("#00000000").p(0)
    .focus(style => style.border_color(colors["muted-foreground"]))
    .child(fill.hover(style => style.bg(`${colors.primary}cc`)).active(style => style.bg(`${colors.primary}bf`)))
    .on_click((_event, cx) => press(cx))
}
