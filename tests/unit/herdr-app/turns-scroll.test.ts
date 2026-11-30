import { expect, test } from "bun:test"
import { cx, find, nodes } from "./gpui-fakes"

const scrolled = async (count: number) => {
  const { default: OrcAgents } = await import("../../../packages/herdr-app/mods/orc-agents/main")
  const agents = new OrcAgents()
  agents.list = { kind: "ok", reread: null, cards: [{
    key: "run", id: "garden-1", kind: "ship", delivery: null, title: "Plant herbs", project: "garden", known: true,
    standing: { status: "Running" }, where: "Agent", runId: "run", checkout: null, openPr: null, sendBack: null
  }] }
  agents.steps = { of: "run", reading: { kind: "ok", value: {
    schema: "orc.show.v1", taskFile: "task.md", started: null, ended: null, prLink: null,
    steps: [{ id: 1, name: "implement", attempt: 1, status: "running", model: null, thinking: null, piSessionFile: "session.jsonl", from: null }]
  } } }
  const turns = Array.from({ length: count }, (_, i) => ({
    id: String(i), number: i + 1, text: String(i), thinking: "", calls: [], at: 0,
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }
  }))
  agents.output.turns = { of: "run/1", reading: { kind: "ok", value: turns } }
  let offset = 0
  Object.assign(agents.output.turnsScroll, { offset: () => ({ y: offset }), viewport_size: () => ({ width: 720, height: 400 }) })
  const layout = find(agents.render(), "turns")
  for (const child of layout?.kids ?? []) {
    if (typeof child === "string") continue
    const measure = nodes.get(child)?.calls.find((call) => call.name === "on_size_change")?.args[0]
    if (typeof measure === "function") measure({ width: 720, height: 90 }, cx)
  }
  offset = 1012
  const view = agents.render()
  expect(find(view, "turn-10")).not.toBeNull()
  expect(find(view, "turn-0")).toBeNull()
  return turns.filter((turn) => find(view, `turn-${turn.id}`) !== null).length
}

test("scrolling to the same turns does not build more cards when the offscreen history grows", async () => {
  expect(await scrolled(240)).toBe(await scrolled(40))
})
