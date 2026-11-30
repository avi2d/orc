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
    background: "#17191d", surface: "#17191d", raised: "#2c2e31", chrome: "#101114", foreground: "#eeeeef",
    accent: "#96b2d7", muted: "#98999b", solid: "#eeeeef", solid_foreground: "#111215",
    hover: "#ffffff0e", selected: "#ffffff17"
  }],
  ["Paper", {
    background: "#ffffff", surface: "#ffffff", raised: "#f6f6f6", chrome: "#f1f1ee", foreground: "#1b1b1e",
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

const composite = (color: unknown, background: string): string => {
  if (typeof color !== "string" || !/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(color)) throw new Error(`Not an RGB colour: ${String(color)}`)
  const alpha = color.length === 9 ? Number.parseInt(color.slice(7), 16) / 255 : 1
  const channels = [1, 3, 5].map((start) => Math.round(
    Number.parseInt(color.slice(start, start + 2), 16) * alpha
    + Number.parseInt(background.slice(start, start + 2), 16) * (1 - alpha)
  ).toString(16).padStart(2, "0"))
  return `#${channels.join("")}`
}

const contrast = (first: unknown, second: unknown): number => {
  const light = luminance(first)
  const dark = luminance(second)
  return (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05)
}

test("top-bar shortcuts do not override the selected label ink", async () => {
  const { default: OrcTabs } = await import("../../../packages/herdr-app/mods/orc-tabs/main")
  const root = nodeOf(new OrcTabs().render())
  const selected = childAt(root, 0)
  const shortcut = childAt(selected, 1)
  expect(shortcut.kids).toEqual(["⌘1"])
  expect(setting(shortcut, "text_color")).toBeUndefined()
})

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

  test(`${name} selected tabs do not blend into hover or lose normal text and keyboard focus`, async () => {
    const { tab } = await import("../../../packages/herdr-app/src/kit")
    const selected = nodeOf(tab(t, "thread-tab", "Thread", true, () => undefined))
    const unselected = nodeOf(tab(t, "checks-tab", "Checks", false, () => undefined))
    const hover = stateStyle(unselected, "hover")
    const selectedHover = stateStyle(selected, "hover")
    const selectedPress = stateStyle(selected, "active")
    const selectedRing = setting(stateStyle(selected, "focus"), "border_color")
    const unselectedRing = setting(stateStyle(unselected, "focus"), "border_color")
    expect(selected.kids).toEqual(["Thread"])
    expect(setting(selectedHover, "bg")).not.toEqual(setting(selected, "bg"))
    expect(setting(selectedPress, "bg")).not.toEqual(setting(selectedHover, "bg"))
    expect(setting(selected, "border_color")).not.toEqual(selectedRing)
    for (const surrounding of [colors.chrome, colors.background, colors.surface]) {
      const otherHover = composite(setting(hover, "bg"), surrounding)
      expect(contrast(setting(unselected, "text_color"), surrounding)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(setting(hover, "text_color"), otherHover)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(unselectedRing, surrounding)).toBeGreaterThanOrEqual(3)
      expect(contrast(unselectedRing, otherHover)).toBeGreaterThanOrEqual(3)
      expect(contrast(selectedRing, surrounding)).toBeGreaterThanOrEqual(3)
      for (const state of [selected, selectedHover, selectedPress]) {
        const fill = composite(setting(state, "bg"), surrounding)
        const ink = setting(state, "text_color") ?? setting(selected, "text_color")
        expect(ink).toBe(t.foreground)
        expect(contrast(fill, surrounding)).toBeGreaterThanOrEqual(3)
        expect(contrast(fill, ink)).toBeGreaterThanOrEqual(4.5)
        expect(contrast(fill, selectedRing)).toBeGreaterThanOrEqual(3)
        expect(contrast(fill, otherHover)).toBeGreaterThanOrEqual(2.5)
      }
    }
  })

  test(`${name} project selector and menu keep their ink legible on the shadcn fills`, async () => {
    const { menuPanel, selectTrigger } = await import("../../../packages/herdr-app/src/kit")
    const trigger = nodeOf(selectTrigger(t, "project", "Orchard", 24, 176, () => undefined))
    const hovered = setting(trigger, "hover")
    expect(typeof hovered).toBe(name === "Graphite" ? "function" : "undefined")
    const fills = [composite(setting(trigger, "bg"), colors.background)]
    if (name === "Graphite") fills.push(composite(setting(stateStyle(trigger, "hover"), "bg"), colors.background))
    expect(new Set(fills).size).toBe(fills.length)
    const icon = childAt(childAt(trigger, 0), 1)
    for (const fill of fills) {
      expect(contrast(setting(trigger, "text_color"), fill)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(setting(icon, "text_color"), fill)).toBeGreaterThanOrEqual(3)
    }

    const menu = menuPanel(t, "project", [{ name: "All", count: 8 }, { name: "Orchard", count: 3 }],
      (choice) => choice.name === "Orchard", () => undefined, () => undefined)
    const panel = find(menu, "project-menu")
    const idle = panel === null ? null : find(panel, "project-All")
    const selected = panel === null ? null : find(panel, "project-Orchard")
    if (panel === null || idle === null || selected === null) throw new Error("Missing project menu")
    const surfaces = [setting(panel, "bg"), setting(stateStyle(idle, "hover"), "bg"), setting(selected, "bg")]
    for (const [row, surface] of [[idle, surfaces[0]], [idle, surfaces[1]], [selected, surfaces[2]]] as const) {
      expect(contrast(setting(panel, "text_color"), surface)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(setting(childAt(childAt(row, 0), 1), "text_color"), surface)).toBeGreaterThanOrEqual(3)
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
    expect(contrast(setting(key, "text_color"), setting(key, "bg"))).toBeGreaterThanOrEqual(3)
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
