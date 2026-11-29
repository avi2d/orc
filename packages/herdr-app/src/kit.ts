import { type Color, type Context, type Element, div, image, svg } from "gpui-kit"
import { Button, Input, type InputState, Popup, h_flex, v_flex } from "gpui-base"
import type { CardStatus } from "./agents"
import { alertColors, dotColour, tw, zinc } from "./kit-colors"
import type { Palette } from "./palette-values"

type Press = (cx: Context) => void

const markWidth = 14

export const statusDot = (status: CardStatus): Element =>
  div().w(markWidth).h(markWidth).flex_none().flex().items_center().justify_center()
    .child(div().size(6).rounded(3).bg(dotColour[status]))

type IconName = "circle-check" | "circle-x" | "circle-alert" | "circle-dashed" | "spinner"

const iconPaths: Readonly<Record<Exclude<IconName, "spinner">, string>> = {
  "circle-check": "mods/workspace-chrome/circle-check.svg",
  "circle-x": "mods/orc-agents/icons/circle-x.svg",
  "circle-alert": "mods/orc-agents/icons/circle-alert.svg",
  "circle-dashed": "mods/orc-agents/icons/circle-dashed.svg"
}

const spinnerFrames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]

const icon = (name: IconName, size: number, colour: Color): Element => {
  if (name === "spinner") {
    return div().size(size).flex_none().flex().items_center().justify_center()
      .child(div().text_size(12).text_color(colour).child("⠋").frames(spinnerFrames, 90))
  }
  return svg(iconPaths[name]).size(size).flex_none().text_color(colour)
}

export type Vendor = "claude" | "openai"

const logoSize = 14

export const vendorLogo = (vendor: Vendor | null): Element =>
  vendor === null ? div().size(logoSize).flex_none() : image(vendor === "claude" ? "icons/claude.svg" : "icons/codex.svg").w(logoSize).h(logoSize).flex_none()

export type CheckState = "running" | "passed" | "failed"

const checkLook: Readonly<Record<CheckState, { readonly name: IconName; readonly colour: Color }>> = {
  running: { name: "spinner", colour: tw.blue400 },
  passed: { name: "circle-check", colour: tw.emerald400 },
  failed: { name: "circle-x", colour: tw.red400 }
}

export const checkIcon = (state: CheckState): Element => icon(checkLook[state].name, 14, checkLook[state].colour)

export type ControlSize = 24 | 32
export type ButtonLook = "primary" | "secondary" | "ghost"

const activate = (made: Element, press: Press | null): Element =>
  press === null ? made.disabled(true).opacity(0.5) : made.cursor_pointer().on_click((_event, cx) => press(cx))

export const actionControl = (t: Palette, id: string, label: string, look: ButtonLook, press: Press | null): Element => {
  const control = Button.new(id).border(1).child(label)
  const made = look === "primary"
    ? control.bg(t.solid).border_color(t.solid).text_color(t.solid_foreground)
    : control.bg(look === "ghost" ? zinc.clear : t.raised).border_color(look === "ghost" ? zinc.clear : t.muted).text_color(t.foreground)
  if (press === null) return activate(made, null)
  return activate(made, press)
    .hover((style) => look === "primary" ? style.opacity(0.9) : style.bg(t.hover))
    .active((style) => look === "primary" ? style.opacity(0.75) : style.bg(look === "ghost" ? t.selected : t.background))
    .focus((style) => style.border_color(look === "primary" ? t.solid_foreground : t.accent))
}

export const button = (t: Palette, id: string, label: string, look: ButtonLook, size: ControlSize, press: Press | null): Element =>
  actionControl(t, id, label, look, press).h(size).px(size === 32 ? 16 : 10).flex_none().rounded(size / 2)
    .text_size(size === 32 ? 13 : 12).font_weight(500)

const focusedFields = new WeakSet<InputState>()

// The retained input owns focus, not the frame that draws its border.
export const watchFieldFocus = (state: InputState): InputState => {
  state.on("focus", (_event, cx) => { focusedFields.add(state); cx.notify() })
  state.on("blur", (_event, cx) => { focusedFields.delete(state); cx.notify() })
  return state
}

export const field = (t: Palette, state: InputState, size: ControlSize, shape: "standard" | "thread" = "standard"): Element => {
  const focused = focusedFields.has(state)
  const padding = size === 32 && shape === "standard" ? 12 : 8
  const made = Input.new(state).flex_1().min_w_0().h(size).rounded(shape === "standard" ? 8 : 6)
    .border(focused ? 2 : 1).border_color(focused ? t.accent : t.muted).bg(t.background).text_color(t.foreground)
    .px(focused ? padding - 1 : padding).text_size(size === 32 ? 13 : 12)
  return focused ? made : made.hover((style) => style.bg(t.raised).border_color(t.foreground))
}

export const fieldWithButton = (t: Palette, state: InputState, action: Element): Element =>
  h_flex().gap(8).items_center().min_w_0().child(field(t, state, 32)).child(action)

export const selectTrigger = (t: Palette, id: string, label: string, size: ControlSize, width: number, press: Press): Element =>
  h_flex().id(id).w(width).h(size).px(size === 32 ? 12 : 10).flex_none().items_center().gap(6).rounded(8).bg(t.raised)
    .border(1).border_color(t.muted).text_size(size === 32 ? 13 : 12).text_color(t.foreground)
    .cursor_pointer().hover((style) => style.bg(t.background).border_color(t.foreground))
    .on_mouse_down("left", (_event, cx) => press(cx))
    .child(div().flex_1().min_w_0().truncate().child(label)).child(div().text_color(t.muted).child("▾"))

export const selectPopup = (id: string, trigger: Element, menu: Element | null, anchor: "top_left" | "top_right"): Element => {
  const popup = Popup.new(id, trigger).flex_none().anchor(anchor)
  return menu === null ? popup : popup.content(menu)
}

export interface MenuChoice {
  readonly name: string
  readonly count: number
}

export const menuPanel = <A extends MenuChoice>(t: Palette, id: string, choices: ReadonlyArray<A>, chosen: (choice: A) => boolean, pick: (choice: A, cx: Context) => void, dismiss: Press): Element =>
  v_flex().id(`${id}-menu`).w(200).max_h(320).overflow_y_scrollbar()
    .on_mouse_down_out((_event, cx) => dismiss(cx))
    .p(4).gap(2).rounded(12).border(1).border_color(t.border).bg(t.raised).shadow_md()
    .children(choices.map((choice) => {
      const isChosen = chosen(choice)
      const row = h_flex().id(`${id}-${choice.name}`).h(28).px(8).gap(8).items_center().rounded(8).justify_between().cursor_pointer()
        .text_color(isChosen ? t.solid_foreground : t.foreground)
        .on_click((_event, cx) => pick(choice, cx))
        .child(div().min_w_0().truncate().child(choice.name))
        .child(div().flex_shrink_0().text_color(isChosen ? t.solid_foreground : t.muted).child(choice.count.toString()))
      return isChosen ? row.bg(t.solid) : row.hover((style) => style.bg(t.background))
    }))

export const listRowHeight = 26

export const groupRow = (t: Palette, id: string, label: string, count: number, folded: boolean): Element =>
  h_flex().id(id).h(listRowHeight).px(8).gap(6).items_center().rounded(6).text_size(12).text_color(t.muted).cursor_pointer()
    .hover((style) => style.text_color(t.foreground))
    .child(`${label} (${count.toString()})`)
    .children(folded ? [div().text_color(t.dim).child("▸")] : [])

export interface RunRowShown {
  readonly status: CardStatus
  readonly vendor: Vendor | null
  readonly title: string
  readonly detail: string | null
  readonly duration: string | null
}

export const runRow = (t: Palette, id: string, shown: RunRowShown, selected: boolean): Element =>
  h_flex().id(id).h(listRowHeight).px(8).gap(8).items_center().rounded(6).text_size(13).cursor_pointer()
    .when(selected, (row) => row.bg(t.selected))
    .hover((style) => style.bg(selected ? t.selected : t.hover))
    .child(statusDot(shown.status).tooltip(shown.status))
    .child(vendorLogo(shown.vendor))
    .child(div().flex_1().min_w_0().truncate().text_color(t.foreground).child(shown.title))
    .child(div().flex_none().text_size(12).text_color(t.muted).child(shown.detail ?? ""))
    .child(div().w(30).flex_none().flex().justify_end().text_size(12).text_color(t.muted).child(shown.duration ?? ""))

export const card = (t: Palette): Element => v_flex().rounded(12).border(1).border_color(t.border).bg(t.raised).text_color(t.foreground)

export const kbd = (t: Palette, key: string): Element =>
  div().h(20).min_w(20).px(4).flex_none().flex().items_center().justify_center().rounded(4)
    .border(1).border_color(t.border).bg(t.background).text_size(12).font_weight(500).text_color(t.foreground).child(key)

export const radio = (t: Palette, checked: boolean): Element =>
  checked
    ? div().id("radio-checked").size(16).flex_none().rounded(8).bg(t.solid).flex().items_center().justify_center().child(div().size(6).rounded(3).bg(t.solid_foreground))
    : div().id("radio").size(16).flex_none().rounded(8).border(1).border_color(t.muted).bg(t.background)

const selectedTabTints = (selected: Color): Readonly<Record<"rest" | "hover" | "press", Color>> => {
  if (/^#ffffff[0-9a-f]{2}$/i.test(selected)) return { rest: "#ffffff55", hover: "#ffffff59", press: "#ffffff5b" }
  if (/^#000000[0-9a-f]{2}$/i.test(selected)) return { rest: "#0000006c", hover: "#00000070", press: "#00000073" }
  return { rest: selected, hover: selected, press: selected }
}

export const tab = (t: Palette, id: string, label: string, on: boolean, press: Press | null): Element => {
  const selected = selectedTabTints(t.selected)
  const made = Button.new(id).role("tab").accessibility_label(on ? `${label}, selected` : label)
    .h(28).px(12).flex_none().justify_start().rounded(6).text_size(13).font_weight(500)
    .border(1).border_color(zinc.clear).text_color(on ? t.foreground : t.muted)
    .child(label)
  const shown = on ? made.bg(selected.rest) : made
  if (press === null) return activate(shown, null)
  return activate(shown, press)
    .hover((style) => style.bg(on ? selected.hover : t.hover).text_color(t.foreground))
    .active((style) => style.bg(on ? selected.press : t.selected))
    .focus((style) => style.border_color(on ? t.foreground : t.accent))
}

type AlertTone = keyof typeof alertColors

const alertIcons: Readonly<Record<AlertTone, IconName>> = {
  neutral: "circle-dashed",
  info: "spinner",
  warning: "circle-alert",
  error: "circle-x",
  success: "circle-check"
}

const alertIcon = 16
const alertGap = 10

export interface AlertAction {
  readonly id: string
  readonly label: string
  readonly press: Press
}

export interface AlertShown {
  readonly tone: AlertTone
  readonly title: string
  readonly body?: string
  readonly actions?: ReadonlyArray<AlertAction>
}

export const alert = (t: Palette, id: string, shown: AlertShown): Element => {
  const look = alertColors[shown.tone]
  const actions = shown.actions ?? []
  return v_flex().id(id).gap(4).px(14).py(12).rounded(12).bg(look.bg).text_size(13).min_w_0().flex_shrink_0()
    .child(h_flex().gap(alertGap).items_center()
      .child(icon(alertIcons[shown.tone], alertIcon, look.colour))
      .child(div().flex_1().min_w_0().font_weight(700).text_color(t.foreground).whitespace_normal().child(shown.title)))
    .children(shown.body === undefined ? [] : [div().pl(alertIcon + alertGap).text_color(t.foreground).whitespace_normal().child(shown.body)])
    .children(actions.length === 0 ? [] : [h_flex().pt(8).gap(8).justify_end()
      .children(actions.map((action, index) => button(t, action.id, action.label, index === actions.length - 1 ? "primary" : "secondary", 32, action.press)))])
}
