import { expect, test } from "bun:test"
import type { BoardTask } from "../../../packages/herdr-app/src/board"
import type { TaskDetail } from "../../../packages/herdr-app/src/task"
import { type ExecReply, click, cx, documents, execReplies, find, nodes, openTask, ran, sharedValues, spawned } from "./gpui-fakes"

const kinds = ["ship", "scout", "task", "decision", "parent"] as const

const boardTask = (kind: BoardTask["kind"]): BoardTask => ({
  id: "garden-1", title: "A task", project: "garden", kind, created: "2026-01-01", status: "new", prState: null
})

const detail = (kind: BoardTask["kind"], body: string): TaskDetail => ({
  id: "garden-1", title: "A task", kind, body, created: "2026-01-01", priority: null, parent: null,
  dependsOn: [], prState: null, hold: null, parked: null, state: { status: "new" }
})

const visibleText = (element: object | string): ReadonlyArray<string> =>
  typeof element === "string" ? [element] : (nodes.get(element)?.kids ?? []).flatMap(visibleText)

const backlogCommand = "orc backlog --json"
const savedSelection = "orc.board.selected"
const backlogDocument = (description: string) => ({
  schema: "orc.backlog.v1", tasks: [{ ...openTask("garden-1"), body: `A task\n\n${description}` }]
})

const taskDocuments = (description: string): (() => void) => {
  const runs = { schema: "orc.runs.v1", runs: [] }
  const fixtures = [
    [backlogCommand, backlogDocument(description)],
    ["orc runs --json", runs],
    ["orc runs --json --local", runs],
    ["orc backlog thread garden-1 --json", { schema: "orc.thread.v1", task: "garden-1", entries: [] }]
  ] as const
  const previous = fixtures.map(([command]) => [command, documents.get(command)] as const)
  for (const [command, document] of fixtures) documents.set(command, document)
  return () => {
    for (const [command, document] of previous) {
      if (document === undefined) documents.delete(command)
      else documents.set(command, document)
    }
  }
}

test("opening each Board task kind shows Description instead of Thread", async () => {
  const { default: OrcBoard } = await import("../../../packages/herdr-app/mods/orc-board/main")
  const { default: OrcTask } = await import("../../../packages/herdr-app/mods/orc-task/main")
  const { palette } = await import("../../../packages/herdr-app/src/nova-theme")
  for (const kind of kinds) {
    sharedValues.clear()
    const board = new OrcBoard()
    const panel = new OrcTask()
    panel.busy = true
    click(find(board.card(palette(), boardTask(kind), null), "card-garden-1"))
    panel.syncBoxes(cx)
    panel.reading = {
      selection: { id: "garden-1", revision: panel.shownRevision },
      result: { kind: "ok", value: { tasks: [detail(kind, "A task\n\nNotes")], runs: [], queued: [], local: [], thread: null } }
    }
    expect(find(panel.render(), "body-Description")).not.toBeNull()
  }
})

test("an App upgrade cannot dismiss a task saved by the old Board", async () => {
  const { default: OrcBoard } = await import("../../../packages/herdr-app/mods/orc-board/main")
  const { default: OrcTask } = await import("../../../packages/herdr-app/mods/orc-task/main")
  sharedValues.clear()
  sharedValues.set(savedSelection, { id: "garden-1", revision: 1 })
  const restore = taskDocuments("Notes saved before the upgrade")
  try {
    const board = new OrcBoard()
    const panel = new OrcTask()
    board.render()
    expect(ran.at(-1)).toEqual({ name: "layout.show", args: { id: "orc-task" } })
    const read = spawned.length
    panel.syncBoxes(cx)
    await spawned[read]
    expect(visibleText(panel.render()).join(" ")).toContain("Notes saved before the upgrade")

    click(find(panel.render(), "close"))
    board.render()
    expect(ran.at(-1)).toEqual({ name: "layout.hide", args: { id: "orc-task" } })
    expect(sharedValues.get(savedSelection)).toBeNull()
    expect(sharedValues.get("orc.board.selectionRevision")).toBe(2)
  } finally {
    restore()
    sharedValues.clear()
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

test("the task keeps its chosen tab until reopen, then rejects the old tab and stale read", async () => {
  const { default: OrcBoard } = await import("../../../packages/herdr-app/mods/orc-board/main")
  const { default: OrcTask } = await import("../../../packages/herdr-app/mods/orc-task/main")
  const { palette } = await import("../../../packages/herdr-app/src/nova-theme")
  sharedValues.clear()
  const restore = taskDocuments("Old notes")
  const board = new OrcBoard()
  const panel = new OrcTask()
  const card = () => find(board.card(palette(), boardTask("ship"), null), "card-garden-1")
  const freshRead = Promise.withResolvers<ExecReply>()
  const freshReply = { code: 0, stdout: JSON.stringify(backlogDocument("Fresh notes")), stderr: "" }
  try {
    click(card())
    const first = spawned.length
    panel.syncBoxes(cx)
    await spawned[first]
    expect(visibleText(panel.render()).join(" ")).toContain("Old notes")
    click(find(panel.render(), "tab-Info"))
    panel.syncBoxes(cx)
    expect(find(panel.render(), "body-Info")).not.toBeNull()

    execReplies.set(backlogCommand, freshRead.promise)
    click(card())
    click(card())
    const reopened = spawned.length
    panel.syncBoxes(cx)
    const pending = panel.render()
    expect(visibleText(pending)).toContain("Reading the task")
    expect(find(pending, "close")).not.toBeNull()
    expect(find(pending, "body-Info")).toBeNull()

    freshRead.resolve(freshReply)
    await spawned[reopened]
    const loaded = panel.render()
    expect(find(loaded, "body-Description")).not.toBeNull()
    expect(visibleText(loaded).join(" ")).toContain("Fresh notes")
  } finally {
    freshRead.resolve(freshReply)
    execReplies.delete(backlogCommand)
    restore()
    sharedValues.clear()
  }
})

test("a task without a description shows the empty line instead of an empty panel", async () => {
  const { default: OrcTask } = await import("../../../packages/herdr-app/mods/orc-task/main")
  const { palette } = await import("../../../packages/herdr-app/src/nova-theme")
  const panel = new OrcTask()
  const body = panel.tabBody(palette(), detail("task", ""), [])
  expect(visibleText(body)).toEqual(["No description"])
})
