import { div, type Color, type Element } from "gpui-kit"
import { h_flex, v_flex } from "gpui-base"
import { monospace } from "./fonts"
import { novaIcon } from "./nova-icon"
import { nova, novaColors, space, type NovaMode } from "./nova-tokens"

export const novaText = (value: string, size: "xs" | "sm" | "base" = "sm", weight: "normal" | "medium" | "semibold" = "normal"): Element =>
  div().font_family(nova.font.sans).font_weight(nova.weight[weight]).text_size(nova.size[size])
    .line_height(`${nova.lineHeight[size]}px`).whitespace_normal().child(value)

export const novaLabel = (name: string): Element => novaText(name, "sm", "medium").line_height("14px")

export const novaBadge = (mode: NovaMode, value: string, variant: "default" | "outline" = "default"): Element => {
  const colors = novaColors[mode]
  const badge = h_flex().items_center().justify_center().h(space(5)).rounded(space(2.5)).child(novaText(value, "xs", "medium"))
  return variant === "default" ? badge.px(space(2) + nova.border).bg(colors.primary).text_color(colors["primary-foreground"])
    : badge.px(space(2)).border(nova.border).border_color(colors.border).text_color(colors.foreground)
}

const novaAvatar = (mode: NovaMode, size = space(8)): Element => {
  const colors = novaColors[mode]
  return h_flex().size(size).flex_none().items_center().justify_center().rounded(size / 2)
    .bg(colors.muted).border(nova.border).border_color(colors.border).text_color(colors["muted-foreground"])
}

export const novaSpeakerAvatar = (mode: NovaMode, author: string, icon: "user-round" | "bot", size = space(8)): Element =>
  novaAvatar(mode, size).role("image").accessibility_label(author)
    .child(novaIcon(icon, size === space(8) ? space(5) : space(3), novaColors[mode]["muted-foreground"]))

export const novaInset = (mode: NovaMode): Element =>
  v_flex().min_w_0().rounded(nova.radius.md).bg(novaColors[mode].muted)

export const novaCodeWell = (mode: NovaMode): Element =>
  novaInset(mode).px(space(2.5)).py(space(1.5))
    .font_family(monospace()).text_size(nova.size.xs)

export const novaAvatarFallback = (mode: NovaMode, initials: string): Element =>
  novaAvatar(mode).child(novaText(initials))

interface ProgressStyle {
  readonly height?: number
  readonly fill?: Color
  readonly marker?: number
}

export const novaProgress = (mode: NovaMode, value: number, style: ProgressStyle = {}): Element => {
  const colors = novaColors[mode]
  const fraction = Math.max(0, Math.min(1, value))
  const height = style.height ?? space(1)
  const radius = height / 2
  const track = div().w_full().h(height).rounded(radius).bg(colors.muted)
    .child(div().h_full().w(`${fraction * 100}%`).rounded_l(radius).rounded_r(fraction === 1 ? radius : 0).bg(style.fill ?? colors.primary))
  if (style.marker === undefined) return track
  const marker = Math.max(0, Math.min(1, style.marker))
  return div().relative().w_full().h(height * 2).flex().items_center().child(track)
    .child(div().absolute().inset_0().pr(2)
      .child(div().w(`${marker * 100}%`).h_full().relative()
        .child(div().absolute().left_full().w(2).h_full().bg(colors.foreground))))
}

export const novaAlert = (mode: NovaMode, title: string, detail: string): Element => {
  const c = novaColors[mode]
  return v_flex().w_full().gap(space(0.5)).px(space(2.5)).py(space(2)).rounded(nova.radius.lg)
    .border(nova.border).border_color(c.border).bg(c.card).text_color(c["card-foreground"])
    .child(novaText(title, "sm", "medium")).child(novaText(detail).text_color(c["muted-foreground"]))
}

export const novaEmpty = (mode: NovaMode, title: string, detail: string): Element =>
  v_flex().w_full().items_center().justify_center().gap(space(2)).p(space(6)).text_center()
    .child(novaText(title, "sm", "medium")).child(novaText(detail).line_height("22.75px").text_color(novaColors[mode]["muted-foreground"]))

export const novaCardFrame = (mode: NovaMode): Element => {
  const c = novaColors[mode]
  return v_flex().rounded(nova.radius.xl).bg(c.card).border(nova.border).border_color(c.border).text_color(c["card-foreground"])
}

export const novaCard = (mode: NovaMode, title: string, detail: string): Element =>
  novaCardFrame(mode).w_full().p(space(4)).gap(space(1)).child(novaText(title, "base", "medium"))
    .child(novaText(detail).text_color(novaColors[mode]["muted-foreground"]))

export const novaDivider = (mode: NovaMode, frame: Element, edge: "left" | "right" | "bottom" | "top"): Element => {
  const ruled = frame.border_color(novaColors[mode].border)
  switch (edge) {
    case "left": return ruled.border_l(nova.border)
    case "right": return ruled.border_r(nova.border)
    case "bottom": return ruled.border_b(nova.border)
    case "top": return ruled.border_t(nova.border)
  }
}

export const novaHighlight = (mode: NovaMode, frame: Element, selected: boolean, enabled = true): Element => {
  const c = novaColors[mode]
  const resting = selected ? frame.bg(c.accent).text_color(c["accent-foreground"]) : frame
  return enabled ? resting.cursor_pointer().hover(style => style.bg(c.accent).text_color(c["accent-foreground"])) : resting
}

export const novaItemRow = (mode: NovaMode, selected = false, enabled = true): Element =>
  novaHighlight(mode, h_flex().w_full().items_center().rounded(nova.radius.md), selected, enabled)

export const novaItem = (mode: NovaMode, title: string, detail: string): Element =>
  v_flex().w_full().p(space(3)).gap(space(1)).border(nova.border).border_color("#00000000").rounded(nova.radius.lg)
    .child(novaText(title,"sm","medium").line_height("19.25px")).child(novaText(detail).line_height("21px").text_color(novaColors[mode]["muted-foreground"]))

export const novaAttachmentFrame = (mode: NovaMode): Element =>
  novaCardFrame(mode).rounded(nova.radius.md).min_w_0().max_w_full().overflow_hidden()

export const novaAttachment = (mode: NovaMode, title: string, detail: string): Element => {
  const c = novaColors[mode]
  return novaAttachmentFrame(mode).min_w(space(40)).px(space(2.5)).py(space(2))
    .child(novaText(title,"sm","medium").line_height("17.5px")).child(novaText(detail,"xs").mt(space(0.5)).text_color(c["muted-foreground"]))
}

export const novaSwatch = (mode: NovaMode, colour: Color): Element =>
  div().h(space(7)).rounded(nova.radius.sm).bg(colour).border(nova.border).border_color(novaColors[mode].border)

export const novaTable = (mode: NovaMode, columns: readonly string[], rows: readonly (readonly string[])[]): Element => {
  const c = novaColors[mode]
  const row = (cells: readonly string[], heading: boolean, last: boolean): Element => h_flex().w_full()
    .border_b(last ? 0 : nova.border).border_color(c.border)
    .children(cells.map(value => h_flex().flex_1().min_w_0().px(space(2)).h(heading ? space(10) : space(9)).items_center()
      .child(novaText(value,"sm",heading ? "medium" : "normal"))))
  return v_flex().w_full().child(row(columns,true,false)).children(rows.map((cells,i) => row(cells,false,i === rows.length-1)))
}
