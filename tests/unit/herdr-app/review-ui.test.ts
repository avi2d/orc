import { expect, test } from "bun:test"
import { resolvePalette } from "../../../packages/herdr-app/src/palette-values"
import { type Node, appSettings, click, cx, find, nodes, press } from "./gpui-fakes"

const descendants = (element: object | string): Node[] => {
  if (typeof element === "string") return []
  const made = nodes.get(element)
  return made === undefined ? [] : [made, ...made.kids.flatMap(descendants)]
}

const words = (element: object | string): string[] =>
  typeof element === "string" ? [element] : nodes.get(element)?.kids.flatMap(words) ?? []

for (const background of ["#17191d", "#ffffff"]) {
  const t = resolvePalette({ background, foreground: "#123456", muted: "#654321" })

  test(`${background} project counts stay separate and do not change choice IDs`, async () => {
    const { menuPanel } = await import("../../../packages/herdr-app/src/kit")
    const name = "orchard-runner-with-a-long-project-name"
    for (const count of [7, 12]) {
      const drawn = menuPanel(t, "project", [{ name, count }], () => false, () => undefined, () => undefined)
      expect(find(drawn, "project-menu")).not.toBeNull()
      const row = find(drawn, `project-${name}`)
      expect(row).not.toBeNull()
      const cells = row?.kids.flatMap(descendants) ?? []
      expect(cells.some(cell => cell.kids.includes(name))).toBe(true)
      expect(cells.some(cell => cell.kids.includes(String(count)) && cell.calls.some(call => call.name === "flex_none"))).toBe(true)
    }
  })

  test(`${background} conversation icons use theme ink instead of an implicit SVG colour`, async () => {
    const { div } = await import("gpui-kit")
    const { codeBlock, trace } = await import("../../../packages/herdr-app/src/conversation-kit")
    for (const open of [false, true]) {
      const disclosure = trace(t, "trace", "Details", open, () => undefined, () => div().child("Context"))
      const chevron = descendants(disclosure).filter(node => node.calls.some(call => call.name === "size" && call.args[0] === 16))
      expect(chevron).toHaveLength(1)
      expect(chevron[0]?.calls).toContainEqual({ name: "text_color", args: [t.muted] })
      const block = codeBlock(t, "code", "Shell", "orc status", open, () => undefined)
      const glyphs = descendants(block).filter(node => node.calls.some(call => call.name === "size" && call.args[0] === 12))
      expect(glyphs).toHaveLength(1)
      expect(glyphs[0]?.calls).toContainEqual({ name: "text_color", args: [t.foreground] })
    }
  })

  test(`${background} expanded Thread decisions keep authorship and context without visible role labels`, async () => {
    const { ThreadTimeline } = await import("../../../packages/herdr-app/src/thread-timeline")
    const { threadCards } = await import("../../../packages/herdr-app/src/thread")
    const { div } = await import("gpui-kit")
    const task = { id: "garden-42", title: "Export", kind: "ship", body: "", created: "2026-11-13T11:00:00Z",
      priority: null, parent: null, dependsOn: [], prState: null, hold: null, parked: null, state: { status: "new" } } as const
    const id = "garden-42.ask-1.2026-11-13T11_00_00_000Z"
    const entries = [
      { who: "worker", kind: "question", text: "Which export?\nContext: A timeout blocks the full export.\nA) Sample\nB) Full", id, at: null },
      { who: "decider", kind: "decision", text: "answered: Avoid the timeout.", id, at: null },
      { who: "decider", kind: "answer", text: "Sample", id, at: null },
      { who: "user", kind: "answer", text: "Full", id, at: null }
    ] as const
    const timeline = new ThreadTimeline()
    const cards = threadCards({ task: task.id, entries }, task)
    const render = () => div().children(timeline.rows(t, task.id, cards))
    const titles = words(render())
    expect(titles).toContain("Chose: Sample")
    expect(titles).toContain("You chose: Full")
    expect(titles.some(text => /Owner|Agent|owner|agent/.test(text))).toBe(false)
    click(find(render(), "garden-42-event-2"))
    expect(words(render())).toContain("A timeout blocks the full export.")
    expect(words(render())).toContain("Sample")
    expect(words(render())).toContain("Full")
    click(find(render(), "garden-42-decided"))
    const expanded = render()
    expect(words(expanded).some(text => /Decided by the owner|Decided by the agent/.test(text))).toBe(false)
    expect(words(expanded)).toContain("answered: Avoid the timeout.")
    const authors = descendants(expanded).flatMap(node => node.calls.filter(call => call.name === "accessibility_label").map(call => call.args[0]))
    expect(authors).toContain("Author: Owner")
    expect(authors).toContain("Author: Agent")
    expect(find(expanded, "decided-by-owner")).not.toBeNull()
    expect(find(expanded, "decided-by-agent")).not.toBeNull()
  })

  test(`${background} Design System keeps every shadcn example instead of dropping the removed catalog's specimens`, async () => {
    const { default: DesignSystem } = await import("../../../packages/herdr-app/mods/orc-design-system/main")
    const gallery = new DesignSystem()
    const previous = appSettings["theme"]
    appSettings["theme"] = background === "#ffffff" ? "Paper" : "Graphite"
    try {
      gallery.init({}, cx)
      press(gallery, "choose-conversation")
      for (const specimen of ["select", "button-group", "kbd", "separator", "badge", "avatar", "progress", "label", "input",
        "textarea", "input-group", "field", "radio-group", "tabs", "card", "alert", "empty", "item", "table", "attachment",
        "typography", "spinner", "scroll-area", "resizable", "sidebar", "popover", "tooltip", "dropdown-menu", "alert-dialog", "sheet", "drawer"]) {
        press(gallery, `gallery-case-nova.${specimen}`)
        expect(find(gallery.render(), `specimen-nova.${specimen}`)).not.toBeNull()
        expect(find(gallery.render(), `nova.${specimen}-original`)).not.toBeNull()
      }
      for (const specimen of ["button", "collapsible", "trace", "pick", "message", "code"]) {
        press(gallery, `gallery-case-conversation.${specimen}`)
        expect(find(gallery.render(), `specimen-conversation.${specimen}`)).not.toBeNull()
      }
      press(gallery, "gallery-case-nova.select")
      press(gallery, "reset-nova.select")
      expect(find(gallery.render(), "projects-menu")).not.toBeNull()
      press(gallery, "project")
      expect(find(gallery.render(), "projects-menu")).toBeNull()
      press(gallery, "project")
      expect(find(gallery.render(), "projects-menu")).not.toBeNull()
      press(gallery, "projects-Orc")
      expect(find(gallery.render(), "projects-menu")).toBeNull()
      expect(words(gallery.render())).toContain("Orc")
    } finally {
      gallery.close(cx)
      appSettings["theme"] = previous
    }
  })
}
