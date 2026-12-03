import { div, type Context, type Element } from "gpui-kit"
import { Button, h_flex, h_resizable, resizable_panel, v_flex } from "gpui-base"
import { novaButton } from "./nova-button"
import { mediumShadow } from "./nova-shadow"
import { novaText } from "./nova-surfaces"
import { nova, novaColors, space, type NovaMode } from "./nova-tokens"

type Action = (cx: Context) => void

export const novaScrollArea = (id: string, height: number, rows: readonly Element[]): Element =>
  v_flex().id(id).w_full().h(height).overflow_y_scrollbar().children(rows)

export const novaSplit = (id: string, left: Element, right: Element): Element =>
  h_resizable(id).w_full().h(space(24)).child(resizable_panel().child(left)).child(resizable_panel().child(right))

export const novaSidebar = <A extends string>(mode: NovaMode, heading: string | null, labels: readonly A[], current: A, select: (value: A, cx: Context) => void): Element => {
  const c = novaColors[mode]
  return v_flex().w(space(64)).h_full().p(space(2)).bg(c.sidebar).text_color(c["sidebar-foreground"])
    .when(heading !== null, sidebar => sidebar.child(h_flex().h(space(8)).items_center().px(space(2)).child(novaText(heading ?? "", "xs", "medium").text_color(c["muted-foreground"]))))
    .children(labels.map(label => {
      const selected = current === label
      const row = Button.new(`nav-${label}`).pressed(selected).h(space(8)).w_full().justify_start().px(space(2)).rounded(nova.radius.md)
        .border(nova.border).border_color("#00000000").focus(style => style.border_color(c["sidebar-ring"]))
        .hover(style => style.bg(c["sidebar-accent"]).text_color(c["sidebar-accent-foreground"]))
        .child(novaText(label)).on_click((_event, cx) => select(label, cx))
      return selected ? row.bg(c["sidebar-accent"]).text_color(c["sidebar-accent-foreground"]) : row
    }))
}

export const novaPopover = (mode: NovaMode, body: Element): Element => {
  const c = novaColors[mode]
  return mediumShadow(mode,v_flex().w(space(72)).p(space(2.5)).rounded(nova.radius.lg).bg(c.popover)
    .text_color(c["popover-foreground"]).child(body))
}

export const novaTooltip = (mode: NovaMode, value: string): Element => {
  const c = novaColors[mode]
  return h_flex().px(space(3)).py(space(1.5)).rounded(nova.radius.md).bg(c.foreground).text_color(c.background).child(novaText(value,"xs"))
}

export const novaDropdown = (mode: NovaMode, labels: readonly string[], select: (label: string,cx: Context) => void): Element => {
  const c = novaColors[mode]
  return mediumShadow(mode,v_flex().min_w(space(32)).p(space(1)).rounded(nova.radius.lg).bg(c.popover)
    .children(labels.map(label => Button.new(`action-${label}`).justify_start().px(space(1.5)).h(space(7)).rounded(nova.radius.md)
      .text_color(c["popover-foreground"]).hover(s => s.bg(c.accent)).child(novaText(label)).on_click((_e,cx) => select(label,cx)))))
}

export const novaOverlay = (mode: NovaMode, kind: "sheet" | "drawer" | "alert-dialog", title: string, detail: string, dismiss: Action): Element => {
  const c = novaColors[mode]
  const heading = v_flex().gap(kind === "drawer" ? 2 : 6).p(space(4))
    .child(novaText(title,"base","medium")).child(novaText(detail).text_color(c["muted-foreground"]))
  const footer = v_flex().p(space(4)).child(novaButton(mode,"close","Close",dismiss))
  const panel = v_flex().bg(c.popover).text_color(c["popover-foreground"])
  const frame = div().absolute().inset_0().flex().child(div().absolute().inset_0().bg("#0000001a").on_click((_e,cx) => dismiss(cx)))
  if (kind === "sheet") return frame.justify_end().child(panel.w("75%").h_full().justify_between().shadow_lg().child(heading).child(footer))
  if (kind === "drawer") return frame.items_end().child(panel.w_full().rounded_t(nova.radius.xl).child(heading.items_center()).child(footer.pt(0)))
  return frame.items_center().justify_center().child(panel.w_full().max_w(320).rounded(nova.radius.xl).overflow_hidden()
    .child(heading.items_center()).child(footer.bg(c.muted).border_t(nova.border).border_color(c.border)))
}
