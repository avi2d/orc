import { expect, test } from "bun:test"
import { cx, executed, find, nodes, press, pressKey, ran, verticalWheelTargets } from "./gpui-fakes"

const shows = (element: object | string, text: string): boolean =>
  typeof element === "string" ? element === text : nodes.get(element)?.kids.some((kid) => shows(kid, text)) === true

const toOrc = { name: "layout.switch", args: { name: "orc" } }

test("switching gallery pages does not show the other page's receipt or clear its own receipt", async () => {
  const { default: DesignSystem } = await import("../../../packages/herdr-app/mods/orc-design-system/main")
  const gallery = new DesignSystem()
  gallery.init({}, cx)
  try {
    press(gallery, "choose-button")
    press(gallery, "button.32.primary.enabled")
    expect(shows(gallery.render(), "Example button pressed.")).toBe(true)
    press(gallery, "gallery-page-2")
    expect(shows(gallery.render(), "Example button pressed.")).toBe(false)
    press(gallery, "control-height-32")
    expect(shows(gallery.render(), "32 px example button pressed.")).toBe(true)
    press(gallery, "gallery-page-0")
    expect(shows(gallery.render(), "32 px example button pressed.")).toBe(false)
    expect(shows(gallery.render(), "Example button pressed.")).toBe(true)
    press(gallery, "gallery-page-2")
    expect(shows(gallery.render(), "32 px example button pressed.")).toBe(true)
  } finally {
    gallery.close(cx)
  }
})

test("Escape returns to the Orc layout after a control click instead of being lost on an unfocused root", async () => {
  const { default: DesignSystem } = await import("../../../packages/herdr-app/mods/orc-design-system/main")
  const gallery = new DesignSystem()
  const before = ran.length
  try {
    gallery.init({}, cx)
    press(gallery, "gallery-page-2")
    press(gallery, "control-height-24")
    pressKey(gallery, "escape")
    expect(ran.slice(before)).toEqual([toOrc])
  } finally {
    gallery.close(cx)
  }
})

test("Escape closes an open sample project menu first instead of leaving the gallery with it open", async () => {
  const { default: DesignSystem } = await import("../../../packages/herdr-app/mods/orc-design-system/main")
  const gallery = new DesignSystem()
  const before = ran.length
  try {
    gallery.init({}, cx)
    press(gallery, "choose-selectTrigger")
    press(gallery, "select-trigger.24")
    expect(find(gallery.render(), "select-trigger.24-project-menu")).not.toBeNull()
    pressKey(gallery, "escape")
    expect(find(gallery.render(), "select-trigger.24-project-menu")).toBeNull()
    expect(ran.slice(before)).toEqual([])
    pressKey(gallery, "escape")
    expect(ran.slice(before)).toEqual([toOrc])
  } finally {
    gallery.close(cx)
  }
})

for (const [specimen, content] of [
  ["select", "All"],
  ["popover", "No runs in this project."],
  ["dropdown-menu", "Archive"],
  ["tooltip", "Project details"],
  ["alert-dialog", "Close"],
  ["sheet", "Close"],
  ["drawer", "Close"]
] as const) {
  test(`Escape dismisses the visible Nova ${specimen} instead of leaving it open or dismissing hidden specimens`, async () => {
    const { default: DesignSystem } = await import("../../../packages/herdr-app/mods/orc-design-system/main")
    const gallery = new DesignSystem()
    const before = ran.length
    try {
      gallery.init({}, cx)
      press(gallery, "choose-conversation")
      press(gallery, `gallery-case-nova.${specimen}`)
      press(gallery, `reset-nova.${specimen}`)
      const contentVisible = () => specimen === "select"
        ? find(gallery.render(), "projects-menu") !== null : shows(gallery.render(), content)
      expect(contentVisible()).toBe(true)
      pressKey(gallery, "escape")
      expect(contentVisible()).toBe(false)
      expect(ran.slice(before)).toEqual([])
      press(gallery, `reset-nova.${specimen}`)
      expect(contentVisible()).toBe(true)
      pressKey(gallery, "escape")
      expect(contentVisible()).toBe(false)
      expect(ran.slice(before)).toEqual([])
      pressKey(gallery, "escape")
      expect(ran.slice(before)).toEqual([toOrc])
    } finally {
      gallery.close(cx)
    }
  })
}

test("Escape leaves a static Nova specimen instead of consuming hidden open popups", async () => {
  const { default: DesignSystem } = await import("../../../packages/herdr-app/mods/orc-design-system/main")
  const gallery = new DesignSystem()
  const before = ran.length
  try {
    gallery.init({}, cx)
    press(gallery, "choose-conversation")
    press(gallery, "gallery-case-nova.badge")
    expect(shows(gallery.render(), "Running")).toBe(true)
    pressKey(gallery, "escape")
    expect(ran.slice(before)).toEqual([toOrc])
  } finally {
    gallery.close(cx)
  }
})

test("the Gallery Project selector uses the occluding popup instead of putting the options in the specimen flow", async () => {
  const { default: DesignSystem } = await import("../../../packages/herdr-app/mods/orc-design-system/main")
  const gallery = new DesignSystem()
  gallery.init({}, cx)
  try {
    press(gallery, "choose-selectTrigger")
    press(gallery, "select-trigger.24")
    const popup = find(gallery.render(), "select-trigger.24-popup")
    const trigger = popup?.kids[0]
    const content = popup?.kids[1]
    expect(trigger === undefined ? null : find(trigger, "select-trigger.24")).not.toBeNull()
    expect(content === undefined ? null : find(content, "select-trigger.24-project-menu")).not.toBeNull()
    expect(popup?.calls).toContainEqual({ name: "anchor", args: ["top_left"] })
    expect(popup?.calls).toContainEqual({ name: "content", args: [content] })
  } finally {
    gallery.close(cx)
  }
})

test("picking a sample project stays in the gallery instead of filtering runs or running an Orc command", async () => {
  const { default: DesignSystem } = await import("../../../packages/herdr-app/mods/orc-design-system/main")
  const gallery = new DesignSystem()
  const commands = { ran: ran.length, executed: executed.length }
  try {
    gallery.init({}, cx)
    press(gallery, "choose-selectTrigger")
    press(gallery, "select-trigger.24")
    press(gallery, "select-trigger.24-project-garden")
    const shown = gallery.render()
    expect(shows(shown, "Sample project: garden")).toBe(true)
    expect(find(shown, "select-trigger.24-project-menu")).toBeNull()
    expect({ ran: ran.length, executed: executed.length }).toEqual(commands)
  } finally {
    gallery.close(cx)
  }
})

test("pressing the open sample project trigger closes its menu instead of reopening it", async () => {
  const { default: DesignSystem } = await import("../../../packages/herdr-app/mods/orc-design-system/main")
  const gallery = new DesignSystem()
  try {
    gallery.init({}, cx)
    press(gallery, "choose-selectTrigger")
    press(gallery, "select-trigger.24")
    press(gallery, "select-trigger.24")
    expect(find(gallery.render(), "select-trigger.24-project-menu")).toBeNull()
  } finally {
    gallery.close(cx)
  }
})

test("scrolling a grouped run does not also scroll the examples page or disable scrolling beside the list", async () => {
  const { default: DesignSystem } = await import("../../../packages/herdr-app/mods/orc-design-system/main")
  const gallery = new DesignSystem()
  try {
    gallery.init({}, cx)
    press(gallery, "choose-uniformRows")
    const shown = gallery.render()
    const bounds = { x: 0, y: 0, width: 320, height: 198 }
    const wheel = { bounds, delta: { x: 0, y: -26 }, delta_lines: { x: 0, y: -1 } }
    expect(verticalWheelTargets(shown, "run-1", wheel)).toEqual(["rows.grouped"])
    expect(verticalWheelTargets(shown, "run-1", { bounds, delta: { x: 0, y: 7.5 } })).toEqual(["rows.grouped"])
    expect(verticalWheelTargets(shown, "reset-rows.grouped", wheel)).toEqual(["gallery-example"])
  } finally {
    gallery.close(cx)
  }
})

test("the Buttons page shows enabled and disabled variants together instead of a separate page per variant", async () => {
  const { default: DesignSystem } = await import("../../../packages/herdr-app/mods/orc-design-system/main")
  const gallery = new DesignSystem()
  try {
    gallery.init({}, cx)
    press(gallery, "choose-button")
    const shown = gallery.render()
    expect(find(shown, "choose-button.32.primary.enabled")).toBeNull()
    expect(find(shown, "button.32.primary.enabled")).not.toBeNull()
    expect(find(shown, "button.32.primary.disabled")).not.toBeNull()
    expect(find(shown, "button.24.secondary.enabled")).not.toBeNull()
  } finally {
    gallery.close(cx)
  }
})

test("resetting one input variant does not clear a receipt from another variant on the same page", async () => {
  const { default: DesignSystem } = await import("../../../packages/herdr-app/mods/orc-design-system/main")
  const gallery = new DesignSystem()
  try {
    gallery.init({}, cx)
    press(gallery, "choose-fieldWithButton")
    press(gallery, "field-with-button.empty")
    press(gallery, "field-with-button.ready")
    const empty = "No sample answer to send."
    const ready = "Sample answer: Use the native gallery."
    expect(shows(gallery.render(), empty)).toBe(true)
    expect(shows(gallery.render(), ready)).toBe(true)
    press(gallery, "reset-field-with-button.empty")
    expect(shows(gallery.render(), empty)).toBe(false)
    expect(shows(gallery.render(), ready)).toBe(true)
  } finally {
    gallery.close(cx)
  }
})

test("Back to Orc and the top bar entry switch layouts instead of opening a window over the board", async () => {
  const { default: DesignSystem } = await import("../../../packages/herdr-app/mods/orc-design-system/main")
  const { default: OrcTabs } = await import("../../../packages/herdr-app/mods/orc-tabs/main")
  const gallery = new DesignSystem()
  const before = ran.length
  try {
    gallery.init({}, cx)
    press(new OrcTabs(), "open-orc-design-system")
    press(gallery, "gallery-back")
    expect(ran.slice(before)).toEqual([{ name: "layout.switch", args: { name: "orc-design-system" } }, toOrc])
  } finally {
    gallery.close(cx)
  }
})
