import { div, type Element } from "gpui-kit"
import { nova, novaColors, space, type NovaMode } from "./nova-tokens"

export const novaKbd = (mode: NovaMode, key: string): Element => {
  const colors = novaColors[mode]
  return div().flex().h(space(5)).min_w(space(5)).px(space(1)).items_center().justify_center()
    .rounded(nova.radius.sm).bg(colors.muted).text_color(colors["muted-foreground"])
    .font_family(nova.font.sans).text_size(nova.size.xs).font_weight(nova.weight.medium)
    .line_height(`${nova.lineHeight.xs}px`).child(div().relative().top(-0.5).child(key))
}
