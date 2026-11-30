import { type Color, type Context, type Element, div, svg } from "gpui-kit"
import { Button, h_flex, v_flex } from "gpui-base"
import { novaButton, novaControl } from "./nova-button"
import { novaRadioMark } from "./nova-controls"
import { novaCardFrame } from "./nova-surfaces"
import { nova } from "./nova-tokens"
import { speakerAvatar } from "./thread-row"
import { monospace } from "./fonts"
import type { Palette } from "./nova-theme-values"

type Press = (cx: Context) => void

const glyph = (name: "copy" | "check" | "down" | "right", size: number, colour: Color): Element =>
  svg(`mods/orc-design-system/icons/${name}.svg`).size(size).text_color(colour)

export const primaryButton = (t: Palette, id: string, label: string, press: Press | null): Element =>
  novaButton(t.mode, id, label, press)

export const message = (t: Palette, speaker: string, body: Element, align: "start" | "end" = "start"): Element => {
  const content = v_flex().min_w_0().flex_1().gap(10)
  const avatar = speakerAvatar(t, speaker, align === "end" ? "user-round" : "bot").self_end()
  const words = (align === "end" ? content.items_end() : content.items_start()).child(body)
  return h_flex().w_full().min_w_0().gap(8).text_size(14).children(align === "end" ? [words, avatar] : [avatar, words])
}

export const collapsible = (trigger: Element, open: boolean, details: () => Element): Element =>
  v_flex().gap(8).min_w_0().items_start().child(trigger).children(open ? [details()] : [])

export const trace = (t: Palette, id: string, title: string, open: boolean, toggle: Press, details: () => Element): Element =>
  collapsible(Button.new(id).pressed(open).rounded(6).text_size(nova.size.body).text_color(t.muted).cursor_pointer()
      .hover((style) => style.text_color(t.foreground))
      .child(h_flex().gap(4).child(div().whitespace_normal().child(title)).child(glyph(open ? "down" : "right", 16, t.muted)))
      .on_click((_event, cx) => toggle(cx)), open, () => v_flex().ml(7).border_l(1).border_color(t.border).pl(16).child(details()))

export interface PickQuestion {
  readonly title: string | Element
  readonly description: string | Element | null
  readonly choices: readonly (string | Element)[]
}

export type PickControls = { readonly mode: "review"; readonly selected: number | null } | {
  readonly mode: "answer"
  readonly selected: number | null
  readonly select: (index: number, cx: Context) => void
  readonly submit: Press | null
}

export const questionnaire = (t: Palette, id: string, question: PickQuestion, controls: PickControls): Element =>
  v_flex().w_full().min_w_0().gap(16)
    .child(v_flex().gap(16).child(div().text_size(nova.size.sm).font_medium().whitespace_normal().child(question.title))
      .children(question.description === null ? [] : [div().text_size(nova.size.body).text_color(t.muted).whitespace_normal().child(question.description)]))
    .child(v_flex().gap(8).children(question.choices.map((label, index) => {
      const checked = controls.selected === index
      const frame = controls.mode === "review" ? h_flex() : Button.new(`${id}-${index}`).pressed(checked).cursor_pointer()
        .on_click((_event, cx) => controls.select(index, cx)).hover((style) => style.bg(t.hover))
      return frame.w_full().min_h(44).px(12).py(10).rounded(nova.radius.md).border(nova.border).border_color(checked ? t.solid : t.border)
        .justify_start().bg(checked ? t.fill : t.surface).child(h_flex().w_full().gap(10).items_center()
          .child(novaRadioMark(t.mode, checked))
          .child(div().min_w_0().flex_1().text_size(nova.size.body).whitespace_normal().child(label)))
    })))
    .children(controls.mode === "review" ? [] : [h_flex().justify_end().child(primaryButton(t, `${id}-submit`, "Submit",
      controls.selected === null ? null : controls.submit))])

export const codeBlock = (t: Palette, id: string, title: string, code: string, copied: boolean, onCopy: Press): Element =>
  novaCardFrame(t.mode).w_full().min_w_0().rounded(nova.radius.md)
    .child(h_flex().px(12).pt(12).gap(8).items_center()
      .child(div().flex_1().text_size(12).text_color(t.muted).child(title))
      .child(novaControl(t.mode, `${id}-copy`, glyph(copied ? "check" : "copy", 12, t.foreground), "ghost", cx => {
        cx.write_to_clipboard(code)
        onCopy(cx)
      }).size(24).accessibility_label(copied ? "Copied" : "Copy").tooltip(copied ? "Copied" : "Copy")))
    .child(div().id(`${id}-source`).px(12).py(12).min_w_0().overflow_x_scrollbar().font_family(monospace()).text_size(nova.size.sm).whitespace_nowrap().child(code))
