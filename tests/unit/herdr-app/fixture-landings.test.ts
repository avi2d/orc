import { expect, test } from "bun:test"
import { fixtureLayout } from "../../fixtures/situations/herdr/app-build"
import { captureLanding } from "../../fixtures/situations/herdr/captures"

const views = (option?: string) =>
  fixtureLayout("run-died", "after", "graphite", captureLanding("run-died", option)).children[1]

test("selects every requested top-level view instead of falling back to the fixture's Inbox", () => {
  const landings = [
    ["chat", "orc-chat"],
    ["backlog", "orc-board"],
    ["agents", "orc-agents"],
    ["inbox", "orc-inbox"],
    ["resources", "orc-resources"],
    ["settings", "orc-settings"]
  ] as const
  for (const [option, id] of landings) {
    expect(views(option).active).toBe(id)
    expect(views(option).children.some((view) => view.id === id)).toBe(true)
  }
  expect(views().active).toBe("orc-inbox")
})

const detail = (option: string, block: string) => {
  const stack = views(option)
  const view = stack.children.find((candidate) => candidate.id === stack.active)
  return view !== undefined && "children" in view
    ? view.children?.find((pane) => pane.id === block)?.content
    : undefined
}

test("opens task and run Threads with the saved IDs instead of treating the detail overrides as list views", () => {
  expect(detail("task", "orc-task")).toEqual({ mod: "orc-task", props: { initialThreadTask: "garden-1" } })
  expect(detail("run", "orc-agents-runs")).toMatchObject({ mod: "orc-agents", props: { initialThreadRun: "fixture-died" } })
  expect(detail("backlog", "orc-task")).toEqual({ mod: "orc-task" })
  expect(detail("agents", "orc-agents-runs")).not.toHaveProperty("props.initialThreadRun")
  expect(captureLanding("thread-late", undefined)).toEqual({ view: "orc-agents", run: "fixture-late", task: "garden-2", tab: "thread" })
  expect(captureLanding("task-held", undefined)).toEqual({ view: "orc-board", task: "garden-3", tab: "thread" })
})

test("passes the saved clock to Agents instead of aging the saved rows against today's date", () => {
  const snapshotTime = Date.parse("2026-01-15T12:00:00.000Z")
  expect(detail("agents", "orc-agents-runs")).toEqual({ mod: "orc-agents", props: { snapshotTime } })
  expect(detail("run", "orc-agents-runs")).toMatchObject({ mod: "orc-agents", props: { snapshotTime } })
})

test("rejects a missing detail or unknown landing instead of silently taking a different capture", () => {
  expect(() => captureLanding("task-held", "run")).toThrow("The task-held fixture has no run to open.")
  expect(() => captureLanding("update-failed", "task")).toThrow("The update-failed fixture has no task to open.")
  expect(() => captureLanding("run-died", "agent")).toThrow("got: agent")
})
