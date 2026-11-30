import { svg, type Element } from "gpui-kit"
import { h_flex, v_flex } from "gpui-base"
import { novaAvatar } from "./nova-surfaces"
import { nova } from "./nova-tokens"
import type { Palette } from "./nova-theme-values"

export const speakerAvatar = (t: Palette, author: string, icon: "user-round" | "bot", size = 32): Element =>
  novaAvatar(t.mode, size).role("image").accessibility_label(author)
    .child(svg(`mods/orc-design-system/icons/${icon}.svg`).size(size === 32 ? 20 : 12).text_color(t.muted))

export const threadRow = (t: Palette, author: string, icon: "user-round" | "bot", body: Element): Element =>
  h_flex().w_full().items_start().gap(8).text_size(nova.size.body)
    .child(speakerAvatar(t, `Author: ${author}`, icon))
    .child(v_flex().min_w_0().flex_1().min_h(32).justify_center().items_start().child(body))
