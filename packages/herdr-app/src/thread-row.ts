import { div, svg, type Element } from "gpui-kit"
import { h_flex, v_flex } from "gpui-base"
import type { Palette } from "./palette-values"

export const threadRow = (t: Palette, author: string, icon: "user-round" | "bot", body: Element): Element =>
  h_flex().w_full().items_start().gap(8).text_size(14)
    .child(div().size(32).flex_none().rounded(16).bg(t.raised).flex().items_center().justify_center()
      .role("image").accessibility_label(`Author: ${author}`)
      .child(svg(`mods/orc-design-system/icons/${icon}.svg`).size(20).text_color(t.foreground)))
    .child(v_flex().min_w_0().flex_1().min_h(32).justify_center().items_start().child(body))
