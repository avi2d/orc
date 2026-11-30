import type { Element } from "gpui-kit"
import { h_flex, v_flex } from "gpui-base"
import { novaSpeakerAvatar } from "./nova-surfaces"
import type { Palette } from "./nova-theme-values"

export const threadRow = (t: Palette, author: string, icon: "user-round" | "bot", body: Element): Element =>
  h_flex().w_full().items_start().gap(8).text_size(14)
    .child(novaSpeakerAvatar(t.mode, `Author: ${author}`, icon))
    .child(v_flex().min_w_0().flex_1().min_h(32).justify_center().items_start().child(body))
