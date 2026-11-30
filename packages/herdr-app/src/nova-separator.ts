import { div, type Element } from "gpui-kit"
import { nova, novaColors, type NovaMode } from "./nova-tokens"

export const novaSeparator = (mode: NovaMode, orientation: "horizontal" | "vertical" = "horizontal"): Element => {
  const line = div().flex_shrink_0().bg(novaColors[mode].border)
  return orientation === "horizontal" ? line.h(nova.border).w_full() : line.w(nova.border).self_stretch()
}
