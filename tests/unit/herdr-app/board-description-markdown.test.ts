import { expect, test } from "bun:test"
import { resolvePalette } from "../../../packages/herdr-app/src/nova-theme-values"
import type { TaskDetail } from "../../../packages/herdr-app/src/task"
import { find } from "./gpui-fakes"

test("Board Description uses the shared fenced code control and keeps unsupported tags visible instead of interpreting them", async () => {
  const { default: OrcTask } = await import("../../../packages/herdr-app/mods/orc-task/main")
  const task: TaskDetail = {
    id: "garden-1", title: "Read the notes", body: "Read the notes\n\n### foo ###\n\n```\n<\n >\n```\n\n<unknown-marker>",
    kind: "ship", created: "2026-01-01", priority: null, parent: null, dependsOn: [], prState: null,
    hold: null, parked: null, state: { status: "new" }
  }
  const panel = new OrcTask()
  panel.tab = "Description"
  const description = panel.tabBody(resolvePalette({}), task, [])
  expect(find(description, "description-garden-1-text-0")?.kids).toEqual(["<h3>foo</h3>\n"])
  expect(find(description, "description-garden-1-code-1-source")?.calls.find(call => call.name === "markdown")?.args)
    .toEqual(["```\n<\n >\n```"])
  expect(find(description, "description-garden-1-code-1-copy")).not.toBeNull()
  expect(find(description, "description-garden-1-text-2")?.kids).toEqual(["<p>&lt;unknown-marker&gt;</p>\n"])
})
