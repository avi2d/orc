import type { Context, Element } from "gpui-kit"
import { div } from "gpui-kit"
import { Button } from "gpui-base"
import { nova, novaColors, space, type NovaMode } from "./nova-tokens"

export const novaButton = (mode: NovaMode, id: string, label: string, press: ((cx: Context) => void) | null): Element => {
  const colors = novaColors[mode]
  const fill = div().flex().flex_1().h_full().items_center().justify_center()
    .rounded(nova.radius.lg - nova.border).px(space(2.5)).bg(colors.primary)
    .text_color(colors["primary-foreground"]).text_size(nova.size.sm).font_family(nova.font.sans)
    .font_weight(nova.weight.medium).line_height(`${nova.lineHeight.sm}px`).child(label)
  const control = Button.new(id).h(space(8)).p(nova.border).rounded(nova.radius.lg)
  if (press === null) return control.disabled(true).opacity(0.5).child(fill)
  return control.cursor_pointer().child(fill.hover(style => style.bg(`${colors.primary}cc`)))
    .on_click((_event, cx) => press(cx))
}
