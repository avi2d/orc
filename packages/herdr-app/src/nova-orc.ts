import { type Color, type Context, type Element, div, image } from "gpui-kit"
import { Input, type InputState, Popup, h_flex } from "gpui-base"
import type { CardStatus } from "./agents"
import { novaButton, novaControl, type NovaButtonLook } from "./nova-button"
import { novaEditorFrame, novaRadioMark, novaTab, novaTabInk } from "./nova-controls"
import { novaSelectMenu, novaSelectTrigger } from "./nova-select"
import { novaSpinner } from "./nova-spinner"
import { novaKbd } from "./nova-kbd"
import { novaIcon, type NovaIcon } from "./nova-icon"
import { novaCardFrame, novaItemRow } from "./nova-surfaces"
import { nova, novaColors, space } from "./nova-tokens"
import type { Palette } from "./nova-theme-values"

type Press = (cx: Context) => void

export const markWidth = 14

export const statusDot = (t: Palette, status: CardStatus): Element => {
  const colors = { "Awaiting you": t.blocked, Running: t.working, Queued: t.muted, Failed: t.ansi1, Done: t.done }
  const frame = div().size(markWidth).flex_none().flex().items_center().justify_center()
  return frame.child(status === "Running" ? novaSpinner(t.working, markWidth)
    : div().size(space(1.5)).rounded(space(0.75)).bg(colors[status]))
}

type IconName = "circle-check" | "circle-x" | "circle-alert" | "circle-dashed" | "spinner"

const statusIcon = (name: IconName, size: number, colour: Color): Element =>
  name === "spinner" ? novaSpinner(colour, size) : novaIcon(name, size, colour)

export type Vendor = "claude" | "openai" | "opencode"
export type VendorMark = Vendor | "unknown"

const logoSize = 14

const builtInLogos = {
  claude: "icons/claude.svg",
  openai: "icons/codex.svg"
} as const satisfies Record<Exclude<Vendor, "opencode">, string>

const opencodeLogos = {
  light: "mods/orc-design-system/icons/opencode-paper.svg",
  dark: "mods/orc-design-system/icons/opencode-graphite.svg"
} as const

export const vendorLogo = (t: Palette, vendor: VendorMark | null): Element => {
  if (vendor === null) return div().size(logoSize).flex_none()
  if (vendor === "unknown") return novaIcon("bot", logoSize, t.muted)
  const path = vendor === "opencode" ? opencodeLogos[t.mode] : builtInLogos[vendor]
  return image(path).w(logoSize).h(logoSize).flex_none()
}

export type CheckState = "running" | "passed" | "failed"

const checkIcons = { running: "spinner", passed: "circle-check", failed: "circle-x" } as const

export const checkIcon = (t: Palette, state: CheckState): Element =>
  statusIcon(checkIcons[state], markWidth, state === "running" ? t.working : state === "passed" ? t.done : t.ansi1)

export type ControlSize = 24 | 32
export type ButtonLook = NovaButtonLook

export const actionControl = (t: Palette, id: string, label: string, look: ButtonLook, press: Press | null): Element =>
  novaControl(t.mode, id, label, look, press)

export const button = (t: Palette, id: string, label: string, look: ButtonLook, size: ControlSize, press: Press | null): Element =>
  size === 32 && look === "primary" ? novaButton(t.mode, id, label, press).flex_none()
    : actionControl(t, id, label, look, press).h(size).px(space(2.5)).flex_none().text_size(size === 32 ? nova.size.sm : nova.size.xs)

const controlBoundary = (t: Palette): Color =>
  t.mode === "light" ? novaColors.light["muted-foreground"] : novaColors.dark.ring

const focusedFields = new WeakSet<InputState>()

// The retained input owns focus, not the frame that draws its border.
export const watchFieldFocus = (state: InputState): InputState => {
  state.on("focus", (_event, cx) => { focusedFields.add(state); cx.notify() })
  state.on("blur", (_event, cx) => { focusedFields.delete(state); cx.notify() })
  return state
}

export const field = (t: Palette, state: InputState, size: ControlSize, shape: "standard" | "thread" = "standard"): Element => {
  const focused = focusedFields.has(state)
  const input = novaEditorFrame(t.mode, Input.new(state).flex_1().h(size), t.foreground)
    .rounded(shape === "standard" ? nova.radius.lg : nova.radius.md)
    .text_size(size === 32 ? nova.size.sm : nova.size.xs).border_color(controlBoundary(t))
  return focused ? input.border(2).px(space(2.5) - 1).border_color(t.foreground) : input
}

export const iconButton = (t: Palette, id: string, icon: NovaIcon, label: string, press: Press | null): Element =>
  novaControl(t.mode, id, novaIcon(icon, space(4), t.foreground), "ghost", press)
    .size(24).px(0).flex_none().accessibility_label(label).tooltip(label)

export const fieldWithButton = (t: Palette, state: InputState, action: Element): Element =>
  h_flex().gap(8).items_center().min_w_0().child(field(t, state, 32)).child(action)

export const selectTrigger = (t: Palette, id: string, label: string, size: ControlSize, width: number, press: Press, dismiss?: Press): Element =>
  novaSelectTrigger(t.mode, id, label, size, width, press, dismiss)

export const selectPopup = (id: string, trigger: Element, menu: Element | null, anchor: "top_left" | "top_right"): Element => {
  const popup = Popup.new(id, trigger).flex_none().anchor(anchor)
  return menu === null ? popup : popup.content(menu)
}

export interface MenuChoice {
  readonly name: string
  readonly count: number
}

export const menuPanel = <A extends MenuChoice>(t: Palette, id: string, choices: ReadonlyArray<A>, chosen: (choice: A) => boolean, pick: (choice: A, cx: Context) => void, dismiss: Press): Element =>
  novaSelectMenu(t.mode, id, 200, choices, choice => choice.name, chosen, pick, dismiss, choice => choice.count)

export const listRowHeight = 26

export const groupRow = (t: Palette, id: string, label: string, count: number, folded: boolean): Element =>
  novaItemRow(t.mode).id(id).h(listRowHeight).px(8).gap(6).text_size(12).text_color(t.muted)
    .child(`${label} (${count.toString()})`)
    .children(folded ? [novaIcon("right", space(3), t.muted)] : [])

export interface RunRowShown {
  readonly status: CardStatus
  readonly vendor: VendorMark | null
  readonly title: string
  readonly detail: string | null
  readonly duration: string | null
}

export const runRow = (t: Palette, id: string, shown: RunRowShown, selected: boolean): Element =>
  novaItemRow(t.mode, selected).id(id).h(listRowHeight).px(8).gap(8).text_size(13)
    .child(statusDot(t, shown.status).tooltip(shown.status))
    .child(vendorLogo(t, shown.vendor))
    .child(div().flex_1().min_w_0().truncate().text_color(t.foreground).child(shown.title))
    .child(div().flex_none().text_size(12).text_color(t.muted).child(shown.detail ?? ""))
    .child(div().w(30).flex_none().flex().justify_end().text_size(12).text_color(t.muted).child(shown.duration ?? ""))

export const card = (t: Palette): Element => novaCardFrame(t.mode)

export const kbd = (t: Palette, key: string): Element => novaKbd(t.mode, key)

export const radio = (t: Palette, checked: boolean): Element => {
  const mark = novaRadioMark(t.mode, checked, div().id(checked ? "radio-checked" : "radio"))
  return checked ? mark : mark.border_color(controlBoundary(t))
}

type TabLabel = string | { readonly label: string; readonly icon: NovaIcon }

const hoveredIconTabs = new Set<string>()

export const tab = (t: Palette, id: string, label: TabLabel, on: boolean, press: Press | null): Element => {
  const name = typeof label === "string" ? label : label.label
  const lit = on || (press !== null && hoveredIconTabs.has(id))
  const content = typeof label === "string" ? label : novaIcon(label.icon, space(3.5), novaTabInk(t.mode, lit))
  const control = novaTab(t.mode, id, name, on, press, content).h(28).flex_none()
  const shown = on ? control.border_color(controlBoundary(t)) : control
  if (typeof label === "string") return shown.px(12).justify_start()
  // An SVG paints only its own text colour, so the trigger's hover ink never reaches it.
  return shown.w(28).px(0).justify_center().on_hover((hovered, cx) => {
    if (hovered) hoveredIconTabs.add(id)
    else hoveredIconTabs.delete(id)
    cx.notify()
  })
}

type AlertTone = "neutral" | "info" | "warning" | "error" | "success"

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
  const marks = { neutral: t.muted, info: t.working, warning: t.blocked, error: t.ansi1, success: t.done }
  const mark = marks[shown.tone]
  const actions = shown.actions ?? []
  return card(t).id(id).gap(4).px(14).py(12).text_size(13).min_w_0().flex_shrink_0()
    .child(h_flex().gap(alertGap).items_center()
      .child(statusIcon(alertIcons[shown.tone], alertIcon, mark))
      .child(div().flex_1().min_w_0().font_weight(700).text_color(t.foreground).whitespace_normal().child(shown.title)))
    .children(shown.body === undefined ? [] : [div().pl(alertIcon + alertGap).text_color(t.foreground).whitespace_normal().child(shown.body)])
    .children(actions.length === 0 ? [] : [h_flex().pt(8).gap(8).justify_end()
      .children(actions.map((action, index) => button(t, action.id, action.label, index === actions.length - 1 ? "primary" : "secondary", 32, action.press)))])
}
