import { div, type Context, type Element } from "gpui-kit"
import { Button, h_flex, v_flex } from "gpui-base"
import { novaIcon } from "./nova-icon"
import { mediumShadow } from "./nova-shadow"
import { nova, novaColors, space, type NovaMode } from "./nova-tokens"

type Press = (cx: Context) => void

const text = (control: Element): Element => control.font_family(nova.font.sans)
  .font_weight(nova.weight.normal).text_size(nova.size.sm).line_height(`${nova.lineHeight.sm}px`)

export const novaSelectTrigger = (mode: NovaMode, id: string, label: string, height: number, width: number, press: Press, dismiss?: Press): Element => {
  const colors = novaColors[mode]
  const trigger = Button.new(id).h(height).w(width).flex_none().rounded(height >= space(8) ? nova.radius.lg : nova.radius.md)
    .border(nova.border).border_color(colors.input).focus(style => style.border_color(colors.ring)).text_color(colors.foreground)
    .bg(mode === "light" ? "#00000000" : "#ffffff0b").pl(space(2.5)).pr(space(2)).cursor_pointer()
    .tab_stop(true).on_mouse_down("left", (_event, cx) => press(cx))
    .on_key_down((event, cx) => {
      if (event.key === "enter" || event.key === "space") {
        press(cx)
        cx.stop_propagation()
      } else if (event.key === "escape" && dismiss !== undefined) {
        dismiss(cx)
        cx.stop_propagation()
      }
    })
  return text(mode === "light" ? trigger : trigger.hover(style => style.bg("#ffffff13"))).child(h_flex().w_full().gap(space(1.5)).items_center()
      .child(div().flex_1().min_w_0().truncate().child(label))
      .child(novaIcon("down", space(4), colors["muted-foreground"])))
}

export const novaSelectMenu = <A>(mode: NovaMode, id: string, width: number, choices: readonly A[], name: (choice: A) => string,
  chosen: (choice: A) => boolean, pick: (choice: A, cx: Context) => void, dismiss: Press, count: ((choice: A) => number) | null): Element => {
  const colors = novaColors[mode]
  return mediumShadow(mode, text(v_flex().role("list_box").id(`${id}-menu`).w(width).max_h(320).overflow_y_scrollbar()
    .on_mouse_down_out((_event, cx) => dismiss(cx)).rounded(nova.radius.lg).p(space(1)).bg(colors.popover)
    .text_color(colors["popover-foreground"])).children(choices.map((choice) => {
      const label = name(choice)
      const row = Button.new(`${id}-${label}`).pressed(chosen(choice)).w_full().h(space(7)).rounded(nova.radius.md)
        .pl(space(1.5)).pr(space(2)).cursor_pointer().hover(style => style.bg(colors.accent))
        .border(nova.border).border_color("#00000000").focus(style => style.bg(colors.accent).border_color(colors.ring))
        .on_click((_event, cx) => pick(choice, cx))
      return (chosen(choice) ? row.bg(colors.accent) : row).child(h_flex().items_center().w_full()
        .child(div().flex_1().min_w_0().truncate().child(label))
        .children(count === null ? [] : [div().flex_none().ml(space(2)).text_color(colors["muted-foreground"]).child(String(count(choice)))])
        .children(chosen(choice)
          ? [novaIcon("check", space(4), colors.foreground)] : []))
    })))
}
