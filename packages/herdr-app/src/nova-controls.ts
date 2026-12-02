import { div, type Color, type Context, type Element } from "gpui-kit"
import { Button, h_flex, Input, type InputState, Textarea, type TextareaState, v_flex } from "gpui-base"
import { novaChevron } from "./nova-icon"
import { novaDivider, novaText } from "./nova-surfaces"
import { nova, novaColors, space, type NovaMode } from "./nova-tokens"

export type NovaEditor = { kind: "input"; state: InputState } | { kind: "textarea"; state: TextareaState }

export const novaEditorFrame = (mode: NovaMode, input: Element, focusBorder: Color = novaColors[mode].ring): Element => {
  const colors = novaColors[mode]
  return input.min_w_0().rounded(nova.radius.lg).px(space(2.5)).border(nova.border).border_color(colors.input)
    .bg(mode === "dark" ? "#ffffff0b" : "#00000000").text_color(colors.foreground).font_family(nova.font.sans)
    .text_size(nova.size.sm).font_weight(nova.weight.normal).focus(style => style.border_color(focusBorder))
}

export const novaEditor = (mode: NovaMode, editor: NovaEditor): Element =>
  novaEditorFrame(mode, editor.kind === "input" ? Input.new(editor.state).h(space(8)) : Textarea.new(editor.state).min_h(space(16))).w_full()

export const novaField = (label: Element, editor: Element): Element => v_flex().w_full().gap(space(2)).child(label).child(editor)

export const novaInputGroup = (mode: NovaMode, state: InputState, prefix: string): Element => {
  const c = novaColors[mode]
  return h_flex().w_full().h(space(8)).items_center().px(space(2.5)).gap(space(2)).rounded(nova.radius.lg)
    .border(nova.border).border_color(c.input).bg(mode === "dark" ? "#ffffff0b" : "#00000000")
    .child(novaText(prefix).text_color(c["muted-foreground"])).child(Input.new(state).min_w_0().flex_1().text_size(nova.size.sm).font_family(nova.font.sans))
}

type Action = (cx: Context) => void

const disclosurePadX = space(1.5)
const disclosurePadY = space(0.5)
const disclosureMark = space(4)
const disclosureGap = space(1.5)

export const novaDisclosureInset = disclosurePadX + disclosureMark + disclosureGap

export const novaDisclosureTrigger = (mode: NovaMode, id: string, label: string, body: Element, open: boolean, toggle: Action): Element => {
  const c = novaColors[mode]
  return Button.new(id).pressed(open).accessibility_label(label).justify_start().px(disclosurePadX).py(disclosurePadY)
    .rounded(nova.radius.sm).cursor_pointer().hover(style => style.bg(c.accent)).focus(style => style.bg(c.accent))
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .on_click((_event, cx) => toggle(cx))
    .child(h_flex().w_full().min_w_0().gap(disclosureGap).items_center()
      .child(novaChevron(open, disclosureMark, c["muted-foreground"])).child(body))
}

export const novaDisclosureStill = (body: Element): Element =>
  h_flex().w_full().min_w_0().pl(novaDisclosureInset).pr(disclosurePadX).py(disclosurePadY).child(body)

export const novaDisclosureGuide = (mode: NovaMode, body: Element): Element => {
  const chevronCenter = disclosurePadX + disclosureMark / 2
  return novaDivider(mode, v_flex().ml(chevronCenter).pl(novaDisclosureInset - chevronCenter - nova.border), "left").child(body)
}

export const novaRadioMark = (mode: NovaMode, selected: boolean, mark = div()): Element => {
  const c = novaColors[mode]
  return mark.size(space(4)).flex_none().rounded(space(2)).flex().items_center().justify_center()
    .border(nova.border).border_color(selected ? c.primary : c.input)
    .bg(selected ? c.primary : mode === "dark" ? "#ffffff0b" : "#00000000")
    .children(selected ? [div().size(space(2)).rounded(space(1)).bg(c["primary-foreground"])] : [])
}

export const novaRadio = (mode: NovaMode, id: string, label: string, selected: boolean, choose: Action): Element =>
  novaRadioMark(mode, selected, Button.new(id).accessibility_label(label).pressed(selected))
    .on_click((_event, cx) => choose(cx))

export const novaTabInk = (mode: NovaMode, lit: boolean): Color => {
  const c = novaColors[mode]
  if (lit) return c.foreground
  return mode === "light" ? `${c.foreground}99` : c["muted-foreground"]
}

export const novaTab = (mode: NovaMode, id: string, label: string, selected: boolean, choose: Action | null, content: string | Element = label): Element => {
  const c = novaColors[mode]
  const trigger = Button.new(id).role("tab").accessibility_label(selected ? `${label}, selected` : label)
    .pressed(selected).h(25).px(space(1.5)).rounded(nova.radius.md).border(nova.border)
    .border_color(selected && mode === "dark" ? c.input : "#00000000")
    .text_color(novaTabInk(mode, selected)).font_family(nova.font.sans).text_size(nova.size.sm)
    .font_weight(nova.weight.medium).child(content)
  const shown = selected ? trigger.bg(mode === "dark" ? "#ffffff0b" : c.background).shadow_sm() : trigger
  if (choose === null) return shown.disabled(true).opacity(0.5)
  return shown.cursor_pointer().hover(style => style.bg(c.accent).text_color(novaTabInk(mode, true)))
    .active(style => style.bg(c.border)).focus(style => style.border_color(c.foreground)).on_click((_event, cx) => choose(cx))
}

export const novaTabs = (mode: NovaMode, labels: readonly string[], current: string, choose: (label: string, cx: Context) => void): Element =>
  h_flex().h(space(8)).p(3).items_center().rounded(nova.radius.lg).bg(novaColors[mode].muted)
    .children(labels.map(label => novaTab(mode, `tab-${label}`, label, label === current, cx => choose(label, cx))))

export const novaButtonGroup = (mode: NovaMode, actions: readonly {label: string; press: Action}[]): Element => {
  const c = novaColors[mode]
  return h_flex().children(actions.map(({label,press},i) => Button.new(`group-${label}`).h(space(8)).px(space(2.5))
    .rounded_l(i === 0 ? nova.radius.lg : 0).rounded_r(i === actions.length-1 ? nova.radius.lg : 0)
    .border(nova.border).border_color(c.border).bg(c.background).text_color(c.foreground)
    .hover(style => style.bg(c.muted)).child(novaText(label,"sm","medium")).on_click((_e,cx) => press(cx))))
}
