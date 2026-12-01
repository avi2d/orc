import { expect, test } from "bun:test"
import type { BoardTask } from "../../../packages/herdr-app/src/board"
import type { TaskDetail } from "../../../packages/herdr-app/src/task"
import { click, cx, find, nodes, sharedValues } from "./gpui-fakes"

const kinds = ["ship", "scout", "task", "decision", "parent"] as const

const boardTask = (kind: BoardTask["kind"]): BoardTask => ({
  id: "garden-1", title: "A task", project: "garden", kind, created: "2026-01-01", status: "new", prState: null
})

const detail = (kind: BoardTask["kind"], body: string): TaskDetail => ({
  id: "garden-1", title: "A task", kind, body, created: "2026-01-01", priority: null, parent: null,
  dependsOn: [], prState: null, hold: null, parked: null, state: { status: "new" }
})

test("opening each Board task kind shows Description instead of Thread", async () => {
  const { default: OrcBoard } = await import("../../../packages/herdr-app/mods/orc-board/main")
  const { default: OrcTask } = await import("../../../packages/herdr-app/mods/orc-task/main")
  const { palette } = await import("../../../packages/herdr-app/src/nova-theme")
  for (const kind of kinds) {
    sharedValues.clear()
    const board = new OrcBoard()
    const panel = new OrcTask()
    panel.busy = true
    panel.reading = { kind: "ok", value: { tasks: [detail(kind, "A task\n\nNotes")], runs: [], queued: [], local: [], thread: null } }
    click(find(board.card(palette(), boardTask(kind), null), "card-garden-1"))
    panel.syncBoxes(cx)
    expect(find(panel.render(), "body-Description")).not.toBeNull()
  }
})

test("the Board task tab row does not put Thread before Description", async () => {
  const { default: OrcTask } = await import("../../../packages/herdr-app/mods/orc-task/main")
  const { palette } = await import("../../../packages/herdr-app/src/nova-theme")
  const strip = new OrcTask().tabStrip(palette())
  const tabIds = nodes.get(strip)?.kids.map((child) =>
    typeof child === "string" ? undefined : nodes.get(child)?.calls.find((call) => call.name === "id")?.args[0]
  )
  expect(tabIds).toEqual(["tab-Description", "tab-Thread", "tab-Info"])
})

test("the task keeps a chosen tab while open but resets even after a rapid close and reopen", async () => {
  const { default: OrcBoard } = await import("../../../packages/herdr-app/mods/orc-board/main")
  const { default: OrcTask } = await import("../../../packages/herdr-app/mods/orc-task/main")
  const { palette } = await import("../../../packages/herdr-app/src/nova-theme")
  sharedValues.clear()
  const board = new OrcBoard()
  const panel = new OrcTask()
  panel.busy = true
  panel.reading = { kind: "ok", value: { tasks: [detail("ship", "A task\n\nNotes")], runs: [], queued: [], local: [], thread: null } }
  const card = () => find(board.card(palette(), boardTask("ship"), null), "card-garden-1")
  click(card())
  panel.syncBoxes(cx)
  click(find(panel.render(), "tab-Info"))
  panel.syncBoxes(cx)
  expect(find(panel.render(), "body-Info")).not.toBeNull()
  click(card())
  click(card())
  panel.syncBoxes(cx)
  expect(find(panel.render(), "body-Description")).not.toBeNull()
})

test("a task without a description shows the empty line instead of an empty panel", async () => {
  const { default: OrcTask } = await import("../../../packages/herdr-app/mods/orc-task/main")
  const { palette } = await import("../../../packages/herdr-app/src/nova-theme")
  const panel = new OrcTask()
  const body = panel.tabBody(palette(), detail("task", ""), [])
  const words = (element: object | string): ReadonlyArray<string> =>
    typeof element === "string" ? [element] : (nodes.get(element)?.kids ?? []).flatMap(words)
  expect(words(body)).toEqual(["No description"])
})
