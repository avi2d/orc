import { expect, test } from "bun:test"
import { find, press } from "./gpui-fakes"

test("pressing the open Project trigger closes its list instead of reopening it after repaint", async () => {
  const { default: OrcAgents } = await import("../../../packages/herdr-app/mods/orc-agents/main")
  const agents = new OrcAgents()
  agents.menuOpen = true
  press(agents, "filter-project")
  expect(agents.menuOpen).toBe(false)
})

test("pressing the closed Project trigger opens its list instead of leaving it shut", async () => {
  const { default: OrcAgents } = await import("../../../packages/herdr-app/mods/orc-agents/main")
  const agents = new OrcAgents()
  press(agents, "filter-project")
  expect(agents.menuOpen).toBe(true)
})

test("the open Project list uses the selector's bottom-right corner instead of a non-occluding absolute sibling", async () => {
  const { default: OrcAgents } = await import("../../../packages/herdr-app/mods/orc-agents/main")
  const agents = new OrcAgents()
  const closed = find(agents.render(), "filter-project-popup")
  expect(closed?.calls.some((call) => call.name === "content")).toBe(false)

  press(agents, "filter-project")
  const popup = find(agents.render(), "filter-project-popup")
  const trigger = popup?.kids[0]
  const content = popup?.kids[1]
  expect(trigger === undefined ? null : find(trigger, "filter-project")).not.toBeNull()
  expect(content === undefined ? null : find(content, "filter-project-menu")).not.toBeNull()
  expect(popup?.calls).toContainEqual({ name: "anchor", args: ["top_right"] })
  expect(popup?.calls).toContainEqual({ name: "content", args: [content] })

  press(agents, "no-run-selected")
  expect(agents.menuOpen).toBe(false)
  expect(agents.folded).toBe(false)
})
