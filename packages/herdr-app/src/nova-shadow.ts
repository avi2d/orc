import { div, type Element } from "gpui-kit"
import { nova, space, type NovaMode } from "./nova-tokens"

export const mediumShadow = (mode: NovaMode, surface: Element): Element => {
  if (mode === "dark") return surface.shadow_md()
  const offset = space(0.5)
  return div().relative()
    .child(div().absolute().left(0).right(0).top(offset).bottom(-offset).rounded(nova.radius.lg).shadow_xs())
    .child(surface.shadow_sm())
}
