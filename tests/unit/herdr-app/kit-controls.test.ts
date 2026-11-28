import { expect, test } from "bun:test"
import { resolvePalette } from "../../../packages/herdr-app/src/palette-values"
import { type Node, appSettings, click, emitInput, find, node, nodes } from "./gpui-fakes"

const nodeOf = (element: object): Node => {
  const drawn = nodes.get(element)
  if (drawn === undefined) throw new Error("Missing GPUI element")
  return drawn
}

const childAt = (element: Node, index: number): Node => {
  const child = element.kids[index]
  if (typeof child !== "object") throw new Error(`Missing child ${index}`)
  return nodeOf(child)
}

const setting = (element: Node, name: string): unknown =>
  element.calls.findLast((call) => call.name === name)?.args[0]

const stateStyle = (element: Node, state: "hover" | "active" | "focus"): Node => {
  const apply = setting(element, state)
  if (typeof apply !== "function") throw new Error(`No ${state} style`)
  const style = node()
  apply(style)
  return nodeOf(style)
}

const presets = [
  ["Graphite", {
    background: "#17191d", raised: "#2c2e31", chrome: "#101114", foreground: "#eeeeef",
    accent: "#96b2d7", muted: "#98999b", solid: "#eeeeef", solid_foreground: "#111215",
    hover: "#ffffff0e", selected: "#ffffff17"
  }],
  ["Paper", {
    background: "#ffffff", raised: "#f6f6f6", chrome: "#f1f1ee", foreground: "#1b1b1e",
    accent: "#1f62d0", muted: "#69696b", solid: "#1b1b1e", solid_foreground: "#ffffff",
    hover: "#0000000c", selected: "#00000012"
  }]
] as const

const luminance = (color: unknown): number => {
  if (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color)) throw new Error(`Not an opaque RGB colour: ${String(color)}`)
  const linear = (start: number): number => {
    const channel = Number.parseInt(color.slice(start, start + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5)
}

const contrast = (first: unknown, second: unknown): number => {
  const light = luminance(first)
  const dark = luminance(second)
  return (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05)
}

for (const [name, colors] of presets) {
  const t = resolvePalette(colors)

  test(`${name} input hover does not impersonate focus or erase the focus ring`, async () => {
    const { InputState } = await import("gpui-base")
    const { field, watchFieldFocus } = await import("../../../packages/herdr-app/src/kit")
    const input = watchFieldFocus(InputState.new())
    try {
      const draw = () => nodeOf(field(t, input, 32))
      const idle = draw()
      const hover = stateStyle(idle, "hover")
      expect(setting(hover, "border_color")).not.toEqual(setting(idle, "border_color"))
      expect(contrast(setting(idle, "border_color"), colors.background)).toBeGreaterThanOrEqual(3)
      emitInput(input, "focus")
      const focused = draw()
      const ring = setting(focused, "border_color")
      expect(setting(focused, "border")).toBe(2)
      expect(ring).not.toEqual(setting(hover, "border_color"))
      expect(setting(focused, "hover")).toBeUndefined()
      expect(contrast(ring, colors.background)).toBeGreaterThanOrEqual(3)
      expect(contrast(ring, colors.raised)).toBeGreaterThanOrEqual(3)
      emitInput(input, "blur")
      expect(setting(draw(), "border_color")).toEqual(setting(idle, "border_color"))
    } finally {
      input.release()
    }
  })

  test(`${name} selection does not add a dash, disappear on hover, or replace keyboard focus`, async () => {
    const { tab } = await import("../../../packages/herdr-app/src/kit")
    const selected = nodeOf(tab(t, "thread-tab", "Thread", true, () => undefined))
    const unselected = nodeOf(tab(t, "checks-tab", "Checks", false, () => undefined))
    const fill = setting(selected, "bg")
    expect(selected.kids).toEqual(["Thread"])
    expect(setting(selected, "hover")).toBeUndefined()
    expect(setting(selected, "border_color")).not.toEqual(setting(stateStyle(selected, "focus"), "border_color"))
    expect(setting(stateStyle(unselected, "hover"), "bg")).not.toEqual(fill)
    expect(contrast(fill, colors.raised)).toBeGreaterThanOrEqual(3)
    expect(contrast(fill, colors.chrome)).toBeGreaterThanOrEqual(3)
    expect(contrast(fill, setting(selected, "text_color"))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(fill, setting(stateStyle(selected, "focus"), "border_color"))).toBeGreaterThanOrEqual(3)
    expect(contrast(colors.chrome, setting(stateStyle(unselected, "focus"), "border_color"))).toBeGreaterThanOrEqual(3)
  })

  test(`${name} project selector and menu do not paint theme text onto a fixed dark fill`, async () => {
    const { menuPanel, selectTrigger } = await import("../../../packages/herdr-app/src/kit")
    const trigger = nodeOf(selectTrigger(t, "project", "Orchard", 24, 176, () => undefined))
    const hover = stateStyle(trigger, "hover")
    const fill = setting(trigger, "bg")
    expect(setting(hover, "border_color")).not.toEqual(setting(trigger, "border_color"))
    for (const background of [fill, setting(hover, "bg")]) {
      expect(contrast(setting(trigger, "text_color"), background)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(setting(childAt(trigger, 1), "text_color"), background)).toBeGreaterThanOrEqual(3)
    }

    const menu = menuPanel(t, "project", [{ name: "All", count: 8 }, { name: "Orchard", count: 3 }],
      (choice) => choice.name === "Orchard", () => undefined, () => undefined)
    const idle = find(menu, "project-All")
    const selected = find(menu, "project-Orchard")
    if (idle === null || selected === null) throw new Error("Missing project choice")
    const background = setting(nodeOf(menu), "bg")
    if (typeof background !== "string") throw new Error("Missing menu fill")
    const hoverFill = setting(stateStyle(idle, "hover"), "bg")
    const selectedFill = setting(selected, "bg")
    expect(contrast(selectedFill, hoverFill)).toBeGreaterThanOrEqual(3)
    for (const [row, surface] of [[idle, background], [idle, hoverFill], [selected, selectedFill]] as const) {
      expect(contrast(setting(row, "text_color"), surface)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(setting(childAt(row, 1), "text_color"), surface)).toBeGreaterThanOrEqual(4.5)
    }
  })

  test(`${name} cards and key labels stay legible and the radio does not lose its checked dot`, async () => {
    const { card, kbd, radio } = await import("../../../packages/herdr-app/src/kit")
    const { linkPalette } = await import("../../../packages/herdr-app/src/palette")
    const drawnCard = nodeOf(card(t))
    const cardFill = setting(drawnCard, "bg")
    expect(contrast(setting(drawnCard, "text_color"), cardFill)).toBeGreaterThanOrEqual(4.5)
    const previousTheme = appSettings["theme"]
    try {
      appSettings["theme"] = name
      const links = linkPalette("card")
      expect(contrast(links.link, cardFill)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(links.linkHover, cardFill)).toBeGreaterThanOrEqual(4.5)
    } finally {
      appSettings["theme"] = previousTheme
    }

    const key = nodeOf(kbd(t, "1"))
    expect(contrast(setting(key, "text_color"), setting(key, "bg"))).toBeGreaterThanOrEqual(4.5)
    const unchecked = nodeOf(radio(t, false))
    const checked = nodeOf(radio(t, true))
    expect(unchecked.kids).toEqual([])
    for (const surrounding of [colors.background, colors.raised]) {
      expect(contrast(setting(unchecked, "border_color"), surrounding)).toBeGreaterThanOrEqual(3)
      expect(contrast(setting(checked, "bg"), surrounding)).toBeGreaterThanOrEqual(3)
    }
    expect(contrast(setting(childAt(checked, 0), "bg"), setting(checked, "bg"))).toBeGreaterThanOrEqual(3)
  })

  test(`${name} buttons do not reuse hover for press or bind activation when disabled`, async () => {
    const { button } = await import("../../../packages/herdr-app/src/kit")
    let calls = 0
    for (const look of ["primary", "secondary", "ghost"] as const) {
      const enabled = nodeOf(button(t, `enabled-${look}`, "Send", look, 32, () => { calls += 1 }))
      const disabled = nodeOf(button(t, `disabled-${look}`, "Sending", look, 32, null))
      const style = look === "primary" ? "opacity" : "bg"
      expect(setting(stateStyle(enabled, "active"), style)).not.toEqual(setting(stateStyle(enabled, "hover"), style))
      const ring = setting(stateStyle(enabled, "focus"), "border_color")
      expect(contrast(ring, look === "primary" ? colors.solid : colors.raised)).toBeGreaterThanOrEqual(3)
      expect(setting(disabled, "disabled")).toBe(true)
      expect(setting(disabled, "on_click")).toBeUndefined()
      click(disabled)
      click(enabled)
    }
    expect(calls).toBe(3)
  })
}
