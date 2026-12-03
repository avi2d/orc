import { type Element, View, div } from "gpui-kit"
import { h_flex, v_flex } from "gpui-base"
import { closeOverlay, props, window } from "herdr"
import { fields } from "../../src/guard"
import { iconButton, kbd } from "../../src/nova-orc"
import { novaText } from "../../src/nova-surfaces"
import { palette } from "../../src/nova-theme"
import { novaColors } from "../../src/nova-tokens"
import { keybindingsControl, shortcutGroups, shortcutLabel } from "../../src/workspace-shortcuts"

export default class OrcKeybindings extends View {
  render(): Element {
    const t = palette()
    const c = novaColors[t.mode]
    const platform = window()?.platform ?? "linux"
    const config = fields(props(), "")
    const id = config.kind === "ok" ? config.value["overlay"] : undefined
    const close = typeof id === "string" ? () => { closeOverlay(id) } : null
    return v_flex().size_full().bg(c.popover).text_color(c["popover-foreground"])
      .child(h_flex().flex_none().px(16).py(10).items_center().justify_between()
        .child(novaText(keybindingsControl.label, "base", "medium"))
        .child(iconButton(t, "close-keybindings", "x", "Close", close)))
      .child(v_flex().id("keybindings-list").flex_1().min_h_0().overflow_y_scrollbar().px(16).pb(12).gap(10)
        .children(shortcutGroups.map(({ label, entries }) => v_flex().gap(4)
          .child(novaText(label, "xs", "medium").text_color(c["muted-foreground"]))
          .children(entries.map(({ key, label: action }) => h_flex().min_h(28).gap(12).items_center().justify_between()
            .child(div().text_size(13).child(action))
            .child(kbd(t, shortcutLabel(key, platform))))))))
  }
}
