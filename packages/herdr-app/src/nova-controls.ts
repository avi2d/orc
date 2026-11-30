import { div, type Context, type Element } from "gpui-kit"
import { Button, h_flex, Input, type InputState, Textarea, type TextareaState, v_flex } from "gpui-base"
import { novaText } from "./nova-surfaces"
import { nova, novaColors, space, type NovaMode } from "./nova-tokens"

export type NovaEditor = { kind: "input"; state: InputState } | { kind: "textarea"; state: TextareaState }

export const novaEditor = (mode: NovaMode, editor: NovaEditor): Element => {
  const colors = novaColors[mode]
  const input = editor.kind === "input" ? Input.new(editor.state).h(space(8)) : Textarea.new(editor.state).min_h(space(16))
  return input.w_full().min_w_0().rounded(nova.radius.lg).px(space(2.5)).border(nova.border).border_color(colors.input)
    .bg(mode === "dark" ? "#ffffff0b" : "#00000000").text_color(colors.foreground).font_family(nova.font.sans)
    .text_size(nova.size.sm).font_weight(nova.weight.normal).focus(style => style.border_color(colors.ring))
}

export const novaField = (label: Element, editor: Element): Element => v_flex().w_full().gap(space(2)).child(label).child(editor)

export const novaInputGroup = (mode: NovaMode, state: InputState, prefix: string): Element => {
  const c = novaColors[mode]
  return h_flex().w_full().h(space(8)).items_center().px(space(2.5)).gap(space(2)).rounded(nova.radius.lg)
    .border(nova.border).border_color(c.input).bg(mode === "dark" ? "#ffffff0b" : "#00000000")
    .child(novaText(prefix).text_color(c["muted-foreground"])).child(Input.new(state).min_w_0().flex_1().text_size(nova.size.sm).font_family(nova.font.sans))
}

type Action = (cx: Context) => void
export const novaRadio = (mode: NovaMode, id: string, label: string, selected: boolean, choose: Action): Element => {
  const c = novaColors[mode]
  return Button.new(id).accessibility_label(label).pressed(selected).size(space(4)).rounded(space(2))
    .items_center().justify_center().border(nova.border).border_color(selected ? c.primary : c.input)
    .bg(selected ? c.primary : mode === "dark" ? "#ffffff0b" : "#00000000")
    .children(selected ? [div().size(space(2)).rounded(space(1)).bg(c["primary-foreground"])] : [])
    .on_click((_event,cx) => choose(cx))
}

export const novaTabs = (mode: NovaMode, labels: readonly string[], current: string, choose: (label: string, cx: Context) => void): Element => {
  const c = novaColors[mode]
  return h_flex().h(space(8)).p(3).items_center().rounded(nova.radius.lg).bg(c.muted)
    .children(labels.map(label => {
      const selected = label === current
      const trigger = Button.new(`tab-${label}`).role("tab").pressed(selected).h(25).px(space(1.5)).rounded(nova.radius.md)
        .border(nova.border).border_color(selected && mode === "dark" ? c.input : "#00000000")
        .text_color(selected ? c.foreground : c["muted-foreground"]).child(novaText(label,"sm","medium"))
        .on_click((_e,cx) => choose(label,cx))
      return selected ? trigger.bg(mode === "dark" ? "#ffffff0b" : c.background).shadow_sm() : trigger
    }))
}

export const novaButtonGroup = (mode: NovaMode, actions: readonly {label: string; press: Action}[]): Element => {
  const c = novaColors[mode]
  return h_flex().children(actions.map(({label,press},i) => Button.new(`group-${label}`).h(space(8)).px(space(2.5))
    .rounded_l(i === 0 ? nova.radius.lg : 0).rounded_r(i === actions.length-1 ? nova.radius.lg : 0)
    .border(nova.border).border_color(c.border).bg(c.background).text_color(c.foreground)
    .hover(style => style.bg(c.muted)).child(novaText(label,"sm","medium")).on_click((_e,cx) => press(cx))))
}
