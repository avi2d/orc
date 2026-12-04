import { type Context, type Element, div } from "gpui-kit"
import { Button, TextView, h_flex, v_flex } from "gpui-base"
import { codeFence } from "./message-markdown"
import { novaButton, novaControl } from "./nova-button"
import { novaDisclosureGuide, novaDisclosureTrigger, novaRadioMark } from "./nova-controls"
import { novaIcon } from "./nova-icon"
import { novaCardFrame, novaHighlight, novaSpeakerAvatar } from "./nova-surfaces"
import { nova } from "./nova-tokens"
import { monospace } from "./fonts"
import type { Palette } from "./nova-theme-values"

type Press = (cx: Context) => void

export const primaryButton = (t: Palette, id: string, label: string, press: Press | null): Element =>
  novaButton(t.mode, id, label, press)

export const message = (t: Palette, speaker: string, body: Element, align: "start" | "end" = "start"): Element => {
  const content = v_flex().min_w_0().flex_1().gap(10)
  const avatar = novaSpeakerAvatar(t.mode, speaker, align === "end" ? "user-round" : "bot").self_end()
  const words = (align === "end" ? content.items_end() : content.items_start()).child(body)
  return h_flex().w_full().min_w_0().gap(8).text_size(14).children(align === "end" ? [words, avatar] : [avatar, words])
}

export const collapsible = (trigger: Element, open: boolean, details: () => Element): Element =>
  v_flex().gap(8).min_w_0().items_start().child(trigger).children(open ? [details()] : [])

export const trace = (t: Palette, id: string, title: string, open: boolean, toggle: Press, details: () => Element,
  ink: Palette["foreground"] | Palette["muted"] = t.muted): Element =>
  collapsible(novaDisclosureTrigger(t.mode, id, title, div().whitespace_normal().child(title), open, toggle).text_size(nova.size.body).text_color(ink),
    open, () => novaDisclosureGuide(t.mode, details()))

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
      const frame = controls.mode === "review" ? h_flex() : Button.new(`${id}-${index}`).pressed(checked)
        .on_click((_event, cx) => controls.select(index, cx))
      return novaHighlight(t.mode, frame.bg(t.raised), checked, controls.mode !== "review").w_full().min_h(44).px(12).py(10)
        .rounded(nova.radius.md).border(nova.border).border_color(checked ? t.solid : t.border).justify_start().child(h_flex().w_full().gap(10).items_center()
          .child(novaRadioMark(t.mode, checked))
          .child(div().min_w_0().flex_1().text_size(nova.size.body).whitespace_normal().child(label)))
    })))
    .children(controls.mode === "review" ? [] : [h_flex().justify_end().child(primaryButton(t, `${id}-submit`, "Submit",
      controls.selected === null ? null : controls.submit))])

export const codeBlock = (t: Palette, id: string, title: string, code: string, copied: boolean, onCopy: Press): Element =>
  novaCardFrame(t.mode).w_full().min_w_0().rounded(nova.radius.md)
    .child(h_flex().px(12).pt(12).gap(8).items_center()
      .child(div().flex_1().text_size(12).text_color(t.muted).child(title))
      .child(novaControl(t.mode, `${id}-copy`, novaIcon(copied ? "check" : "copy", 12, t.foreground), "ghost", cx => {
        cx.write_to_clipboard(code)
        onCopy(cx)
      }).size(24).accessibility_label(copied ? "Copied" : "Copy").tooltip(copied ? "Copied" : "Copy")))
    .child(div().px(12).py(12).w_full().min_w_0().overflow_x_scrollbar()
      .child(TextView.markdown(`${id}-source`, codeFence(code)).selectable(true).scrollable(false)
        .font_family(monospace()).text_size(nova.size.body).line_height(`${nova.lineHeight.body}px`).whitespace_nowrap()))
