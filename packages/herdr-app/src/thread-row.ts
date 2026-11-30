import type { Element } from "gpui-kit"
import { h_flex, v_flex } from "gpui-base"
import { novaSpeakerAvatar } from "./nova-surfaces"
import type { Palette } from "./nova-theme-values"
import { nova, space } from "./nova-tokens"

export const speakerAvatar = (t: Palette, author: string, icon: "user-round" | "bot", size = space(8)): Element =>
  novaSpeakerAvatar(t.mode, author, icon, size)

export const threadRow = (t: Palette, author: string, icon: "user-round" | "bot", body: Element): Element =>
  h_flex().w_full().items_start().gap(8).text_size(nova.size.body)
    .child(speakerAvatar(t, `Author: ${author}`, icon))
    .child(v_flex().min_w_0().flex_1().min_h(32).justify_center().items_start().child(body))
