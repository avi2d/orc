import { expect, test } from "bun:test"
import layout from "../../../packages/herdr-app/layouts/orc.json"
import { resolvePalette } from "../../../packages/herdr-app/src/nova-theme-values"
import { type Node, appLayout, appPlatform, appSettings, click, cx, dialog, emitInput, find, node, nodes, parentOf, ran, shown } from "./gpui-fakes"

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

test("a focused select trigger opens on Enter and Space instead of ignoring them like other keys", async () => {
  const { selectTrigger } = await import("../../../packages/herdr-app/src/nova-orc")
  const opened: Array<string> = []
  const dismissed: Array<string> = []
  for (const key of ["enter", "space", "a", "escape"]) {
    const trigger = nodeOf(selectTrigger(resolvePalette({ background: "#ffffff" }), "project", "Orchard", 24, 176,
      () => opened.push(key), () => dismissed.push(key)))
    const keyDown = setting(trigger, "on_key_down")
    if (typeof keyDown !== "function") throw new Error("Select trigger has no key handler")
    keyDown({ key }, cx)
  }
  expect(opened).toEqual(["enter", "space"])
  expect(dismissed).toEqual(["escape"])
})

const tabOrder = [
  ["orc-chat", "Chat"],
  ["orc-board", "Backlog"],
  ["orc-agents", "Agents"]
] as const

const shortcuts = [
  ["orc-chat", "Chat", "⌘1", "Ctrl+1"],
  ["orc-board", "Backlog", "⌘2", "Ctrl+2"],
  ["orc-agents", "Agents", "⌘3", "Ctrl+3"],
  ["orc-resources", "Resources", "⇧⌘M", "Ctrl+Shift+M"],
  ["orc-inbox", "Inbox", "⇧⌘I", "Ctrl+Shift+I"],
  ["orc-keybindings", "Keyboard shortcuts", "⇧⌘H", "Ctrl+Shift+H"],
  ["orc-settings", "Settings", "⇧⌘,", "Ctrl+Shift+,"]
] as const

test("Chat takes the first tab's page and Backlog the second instead of keeping the chat icon and Board", async () => {
  const { default: OrcTabs } = await import("../../../packages/herdr-app/mods/orc-tabs/main")
  const view = new OrcTabs()
  const page = view.render(cx)
  const root = nodeOf(page)
  const tabs = childAt(root, 0)
  expect(find(page, "workspace-tabs")).toBe(tabs)
  expect(root.kids).toHaveLength(5)
  expect(tabs.kids).toHaveLength(tabOrder.length)
  expect(find(page, "open-orc-chat")).toBeNull()
  expect(layout.active).toBe("orc-chat")
  expect(layout.children.slice(0, 2)).toMatchObject([
    { id: "orc-chat", type: "stack", children: [{ id: "orc-chat-raw" }, { id: "orc-chat-turns" }] },
    { id: "orc-board", type: "row", children: [{ content: { mod: "orc-board" } }, { content: { mod: "orc-task" } }] }
  ])
  expect(layout).not.toHaveProperty("floating")
  for (const [index, [id, label]] of tabOrder.entries()) {
    const tab = childAt(tabs, index)
    expect(tab === find(page, "tab-" + id)).toBe(true)
    expect(tab.kids).toEqual([label])
    const before = ran.length
    click(tab)
    expect(ran.slice(before)).toEqual([{ name: "layout.select", args: { stack: "orc-views", child: id } }])
  }
  expect(setting(childAt(tabs, 0), "pressed")).toBe(true)
})

for (const [platform, expected, rejected] of [
  ["macos", "Mac symbols", "Ctrl"],
  ["linux", "Ctrl", "Mac symbols"],
  ["windows", "Ctrl", "Mac symbols"]
] as const) {
  test(`tooltips and the shortcuts dialog use ${expected} instead of ${rejected} on ${platform} without adding tab labels`, async () => {
    const { default: OrcTabs } = await import("../../../packages/herdr-app/mods/orc-tabs/main")
    const { default: OrcKeybindings } = await import("../../../packages/herdr-app/mods/orc-keybindings/main")
    const previous = appPlatform.current
    try {
      appPlatform.current = platform
      const page = new OrcTabs().render(cx)
      const words = shown(new OrcKeybindings().render())
      expect(words).toContain("Tabs Chat")
      expect(words).toContain("Toolbar Resources")
      for (const [id, label, mac, other] of shortcuts) {
        const key = platform === "macos" ? mac : other
        const tab = find(page, "tab-" + id)
        if (tab === null) throw new Error("Missing tab " + label)
        expect(tab.kids.every(kid => typeof kid === "object" || kid === label)).toBe(true)
        expect(setting(tab, "tooltip")).toBe(`${label} (${key})`)
        expect(words).toContain(`${label} ${key}`)
      }
    } finally {
      appPlatform.current = previous
    }
  })
}

test("the toolbar and shortcuts dialog put Settings last instead of Keyboard shortcuts", async () => {
  const { default: OrcTabs } = await import("../../../packages/herdr-app/mods/orc-tabs/main")
  const { default: OrcKeybindings } = await import("../../../packages/herdr-app/mods/orc-keybindings/main")
  const page = new OrcTabs().render(cx)
  const root = nodeOf(page)
  const toolbar = shortcuts.slice(3)
  expect(root.kids.slice(1).map((_, index) => setting(childAt(root, index + 1), "accessibility_label")))
    .toEqual(toolbar.map(([, label]) => label))
  const words = shown(new OrcKeybindings().render())
  const positions = toolbar.map(([, label]) => words.lastIndexOf(label))
  expect(positions.every((position, index) => position >= 0 && (index === 0 || position > positions[index - 1]))).toBe(true)
})

test("Settings stays last instead of joining the tab scroller", async () => {
  const { default: OrcTabs } = await import("../../../packages/herdr-app/mods/orc-tabs/main")
  const view = new OrcTabs()
  const page = view.render(cx)
  const root = nodeOf(page)
  const gear = childAt(root, root.kids.length - 1)
  expect(find(page, "tab-orc-settings") === gear).toBe(true)
  expect(gear.kids).toHaveLength(1)
  expect(setting(childAt(gear, 0), "svg")).toBe("mods/orc-design-system/icons/settings.svg")
  expect(setting(gear, "accessibility_label")).toBe("Settings")
  const shortcut = { command: "layout.select", args: { stack: "orc-views", child: "orc-settings" } }
  const before = ran.length
  click(gear)
  expect(ran.slice(before)).toEqual([{ name: shortcut.command, args: shortcut.args }])
  const previous = appLayout.current
  try {
    appLayout.current = { id: shortcut.args.stack, active: shortcut.args.child }
    const selected = find(view.render(cx), "tab-orc-settings")
    if (selected === null) throw new Error("Missing Settings tab")
    expect(setting(selected, "pressed")).toBe(true)
  } finally {
    appLayout.current = previous
  }
})

test("the right-side tools are gear-sized and the keyboard button opens a dialog instead of a tab", async () => {
  const { default: OrcTabs } = await import("../../../packages/herdr-app/mods/orc-tabs/main")
  const page = new OrcTabs().render(cx)
  const root = nodeOf(page)
  const gear = find(page, "tab-orc-settings")
  if (gear === null) throw new Error("Missing Settings gear")
  const expected = [
    ["Resources", "monitor", "orc-resources"],
    ["Inbox", "inbox", "orc-inbox"],
    ["Keyboard shortcuts", "keyboard", "orc-keybindings"]
  ] as const
  for (const [label, icon, target] of expected) {
    const control = find(page, `tab-${target}`)
    if (control === null) throw new Error(`Missing ${label} button`)
    expect(parentOf(page, control)).toBe(root)
    expect(setting(control, "role")).toBe("button")
    expect(setting(control, "h")).toBe(setting(gear, "h"))
    expect(setting(control, "w")).toBe(setting(gear, "w"))
    expect(setting(control, "accessibility_label")).toBe(label)
    expect(setting(childAt(control, 0), "svg")).toBe(`mods/orc-design-system/icons/${icon}.svg`)
    expect(setting(childAt(control, 0), "size")).toBe(setting(childAt(gear, 0), "size"))
    if (target === "orc-keybindings") {
      expect(childAt(root, root.kids.length - 2)).toBe(control)
      const previous = dialog.overlay
      try {
        click(control)
        expect(dialog.overlay).toMatchObject({ mod: target, kind: "dialog" })
      } finally {
        dialog.overlay = previous
      }
    } else {
      const before = ran.length
      click(control)
      expect(ran.slice(before)).toEqual([{ name: "layout.select", args: { stack: "orc-views", child: target } }])
    }
  }
})

for (const [name, colors] of presets) {
  const t = resolvePalette(colors)

  test(`${name} input hover keeps the idle border instead of fading below 3:1 or impersonating focus`, async () => {
    const { InputState } = await import("gpui-base")
    const { field, watchFieldFocus } = await import("../../../packages/herdr-app/src/nova-orc")
    const input = watchFieldFocus(InputState.new())
    try {
      const draw = () => nodeOf(field(t, input, 32))
      const idle = draw()
      const boundary = setting(idle, "border_color")
      expect(setting(idle, "hover")).toBeUndefined()
      expect(contrast(boundary, t.background)).toBeGreaterThanOrEqual(3)
      expect(contrast(boundary, t.raised)).toBeGreaterThanOrEqual(3)
      emitInput(input, "focus")
      const focused = draw()
      const ring = setting(focused, "border_color")
      expect(setting(focused, "border")).toBe(2)
      expect(ring).not.toEqual(boundary)
      expect(setting(focused, "hover")).toBeUndefined()
      expect(setting(stateStyle(focused, "focus"), "border_color")).toEqual(ring)
      expect(contrast(ring, t.background)).toBeGreaterThanOrEqual(3)
      expect(contrast(ring, t.raised)).toBeGreaterThanOrEqual(3)
      emitInput(input, "blur")
      expect(setting(draw(), "border_color")).toEqual(boundary)
    } finally {
      input.release()
    }
  })

  test(`${name} selected tabs do not blend into hover or lose normal text and keyboard focus`, async () => {
    const { tab } = await import("../../../packages/herdr-app/src/nova-orc")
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
    expect(setting(selected, "pressed")).toBe(true)
    expect(setting(unselected, "pressed")).toBe(false)
    expect(setting(selected, "border_color")).not.toEqual(setting(unselected, "border_color"))
    expect(setting(selected, "border_color")).not.toEqual(selectedRing)
    for (const surrounding of [t.background]) {
      const otherHover = composite(setting(hover, "bg"), surrounding)
      expect(contrast(composite(setting(unselected, "text_color"), surrounding), surrounding)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(setting(hover, "text_color"), otherHover)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(unselectedRing, surrounding)).toBeGreaterThanOrEqual(3)
      expect(contrast(unselectedRing, otherHover)).toBeGreaterThanOrEqual(3)
      expect(contrast(selectedRing, surrounding)).toBeGreaterThanOrEqual(3)
      expect(contrast(setting(selected, "border_color"), surrounding)).toBeGreaterThanOrEqual(3)
      for (const state of [selected, selectedHover, selectedPress]) {
        const fill = composite(setting(state, "bg"), surrounding)
        const ink = setting(state, "text_color") ?? setting(selected, "text_color")
        expect(ink).toBe(t.foreground)
        expect(contrast(fill, ink)).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  test(`${name} an icon tab draws its icon in the trigger's ink instead of a fixed full-strength colour`, async () => {
    const { tab } = await import("../../../packages/herdr-app/src/nova-orc")
    const gear = { label: "Settings", icon: "settings" } as const
    const draw = (on: boolean) => nodeOf(tab(t, `icon-tab-${name}`, gear, on, () => undefined))
    const iconInk = (trigger: Node) => setting(childAt(trigger, 0), "text_color")
    const idle = draw(false)
    const hoverInk = setting(stateStyle(idle, "hover"), "text_color")
    expect(iconInk(idle)).toBe(setting(idle, "text_color"))
    expect(iconInk(idle)).not.toBe(hoverInk)
    const hover = setting(idle, "on_hover")
    if (typeof hover !== "function") throw new Error("Icon tab does not follow hover")
    hover(true, cx)
    expect(iconInk(draw(false))).toBe(hoverInk)
    hover(false, cx)
    expect(iconInk(draw(false))).toBe(setting(idle, "text_color"))
    const selected = draw(true)
    expect(iconInk(selected)).toBe(setting(selected, "text_color"))
  })

  test(`${name} grouped tabs do not render low-contrast inactive labels on the track`, async () => {
    const { novaTabs } = await import("../../../packages/herdr-app/src/nova-controls")
    const track = nodeOf(novaTabs(t.mode, ["All", "Orc"], "All", () => undefined))
    const inactive = childAt(track, 1)
    const fill = composite(setting(track, "bg"), t.background)
    expect(contrast(composite(setting(inactive, "text_color"), fill), fill)).toBeGreaterThanOrEqual(4.5)
  })

  test(`${name} project selector and menu keep their ink legible on the shadcn fills`, async () => {
    const { menuPanel, selectTrigger } = await import("../../../packages/herdr-app/src/nova-orc")
    const trigger = nodeOf(selectTrigger(t, "project", "Orchard", 24, 176, () => undefined))
    const hovered = setting(trigger, "hover")
    expect(typeof hovered).toBe(name === "Graphite" ? "function" : "undefined")
    const fills = [composite(setting(trigger, "bg"), t.background)]
    if (name === "Graphite") fills.push(composite(setting(stateStyle(trigger, "hover"), "bg"), t.background))
    expect(new Set(fills).size).toBe(fills.length)
    const icon = childAt(childAt(trigger, 0), 1)
    for (const fill of fills) {
      expect(contrast(setting(trigger, "text_color"), fill)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(setting(icon, "text_color"), fill)).toBeGreaterThanOrEqual(3)
    }

    const menu = menuPanel(t, "project", [{ name: "All", count: 8 }, { name: "Orchard", count: 3 }],
      (choice) => choice.name === "Orchard", () => undefined, () => undefined)
    const panel = find(menu, "project-menu")
    const idle = find(menu, "project-All")
    const selected = find(menu, "project-Orchard")
    if (panel === null || idle === null || selected === null) throw new Error("Missing project menu")
    const surfaces = [setting(panel, "bg"), setting(stateStyle(idle, "hover"), "bg"), setting(selected, "bg")]
    for (const [row, surface] of [[idle, surfaces[0]], [idle, surfaces[1]], [selected, surfaces[2]]] as const) {
      expect(contrast(setting(panel, "text_color"), surface)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(setting(childAt(childAt(row, 0), 1), "text_color"), surface)).toBeGreaterThanOrEqual(3)
    }
  })

  test(`${name} cards and key labels stay legible and the radio does not lose its checked dot`, async () => {
    const { card, kbd, radio } = await import("../../../packages/herdr-app/src/nova-orc")
    const { linkPalette } = await import("../../../packages/herdr-app/src/nova-theme")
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
    for (const surrounding of [t.background, t.raised]) {
      expect(contrast(setting(unchecked, "border_color"), surrounding)).toBeGreaterThanOrEqual(3)
      expect(contrast(setting(checked, "bg"), surrounding)).toBeGreaterThanOrEqual(3)
    }
    expect(contrast(setting(childAt(checked, 0), "bg"), setting(checked, "bg"))).toBeGreaterThanOrEqual(3)
  })

  test(`${name} buttons do not reuse hover for press or bind activation when disabled`, async () => {
    const { button } = await import("../../../packages/herdr-app/src/nova-orc")
    let calls = 0
    for (const look of ["primary", "secondary", "ghost"] as const) {
      const enabled = nodeOf(button(t, `enabled-${look}`, "Send", look, 32, () => { calls += 1 }))
      const disabled = nodeOf(button(t, `disabled-${look}`, "Sending", look, 32, null))
      const face = look === "primary" ? childAt(enabled, 0) : enabled
      expect(setting(stateStyle(face, "active"), "bg")).not.toEqual(setting(stateStyle(face, "hover"), "bg"))
      const ring = setting(stateStyle(enabled, "focus"), "border_color")
      expect(contrast(ring, t.raised)).toBeGreaterThanOrEqual(3)
      expect(setting(disabled, "disabled")).toBe(true)
      expect(setting(disabled, "on_click")).toBeUndefined()
      click(disabled)
      click(enabled)
    }
    expect(calls).toBe(3)
  })
}
