import { expect, spyOn, test } from "bun:test"
import { parseSettings } from "../../../packages/herdr-app/src/settings-data"
import { click, clipboardWrites, cx, documents, execReplies, find, nodes, press, ran, sharedValues, spawned } from "./gpui-fakes"

const command = "orc app settings --json"
const home = "/scratch/orc"
const waitPath = home + "/backlog/waits.json"
const sensitive = "fixture-do-not-show"
const priorityExplanation = {
  summary: "Priority P1 is below this project’s minimum, P0.",
  next: "Raise the task’s priority to P0 or lower the project’s minimum."
}
const document = {
  schema: "orc.app.settings.v1",
  home,
  config: { path: home + "/config.json", status: "read", value: { credential: sensitive } },
  dispatch: { path: home + "/backlog/dispatch.json", status: "missing" },
  projects: { path: home + "/backlog/projects.json", status: "blocked", dependency: "backlog/dispatch.json" },
  waits: {
    path: waitPath, status: "read",
    value: {
      at: "2026-01-01T00:00:00Z",
      waits: [
        { task: "garden-1", category: "other", title: "Plant the spring garden", explanation: priorityExplanation },
        { task: "garden-2", category: "other", title: "Prepare the seed beds", explanation: { ...priorityExplanation, private: sensitive } },
        { task: "garden-3", category: "other", reason: sensitive }
      ]
    }
  },
  relatedFiles: { ownerRules: home + "/orchestrator.md", personalAgentOverrides: home + "/agents", checkoutAgentOverrides: ".orc/agents" }
}

const shown = (element: object | string): string =>
  typeof element === "string" ? element : (nodes.get(element)?.kids ?? []).map(shown).join(" ")

const refresh = async (view: { render(): object }): Promise<void> => {
  const before = spawned.length
  click(find(view.render(), "settings-refresh"))
  expect(spawned.length).toBe(before + 1)
  await spawned[before]
}

test("Settings decodes task titles and explanations without retaining unknown fields or legacy raw reasons", () => {
  const read = parseSettings(JSON.stringify(document))
  expect(read?.config).toEqual({ status: "read", path: home + "/config.json" })
  expect(read?.waits).toEqual({
    path: waitPath,
    status: "read",
    value: {
      at: "2026-01-01T00:00:00Z",
      waits: [
        { task: "garden-1", title: "Plant the spring garden", explanation: priorityExplanation },
        { task: "garden-2", title: "Prepare the seed beds", explanation: priorityExplanation },
        { task: "garden-3", title: null, explanation: null }
      ]
    }
  })
  expect(JSON.stringify(read)).not.toContain(sensitive)
})

test("Settings refuses a new wire version and refuses raw text as a wait category", () => {
  expect(parseSettings(JSON.stringify({ ...document, schema: "orc.app.settings.v2" }))).toBeNull()
  const waits = { ...document.waits, value: { ...document.waits.value, waits: [{ task: "garden-1", category: sensitive }] } }
  expect(parseSettings(JSON.stringify({ ...document, waits }))).toBeNull()
})

test("Files describes every path and each icon copies its own unshortened path without visible button text", async () => {
  const { default: OrcSettings } = await import("../../../packages/herdr-app/mods/orc-settings/main")
  const view = new OrcSettings()
  documents.set(command, document)
  try {
    await refresh(view)
    const page = view.render()
    expect(shown(page)).not.toContain("Copy path")
    const rows = [
      ["config", "Orc settings", "default models", document.config.path],
      ["dispatch", "Task dispatch rules", "can take tasks", document.dispatch.path],
      ["projects", "Project settings", "minimum priorities", document.projects.path],
      ["waits", "Scheduler wait report", "left tasks waiting", document.waits.path],
      ["rules", "Owner rules", "Orc chat and the decider", document.relatedFiles.ownerRules],
      ["personal", "Personal agent instructions", "unless the checkout has its own", document.relatedFiles.personalAgentOverrides],
      ["checkout", "Project agent instructions", "for this checkout", document.relatedFiles.checkoutAgentOverrides]
    ] as const
    for (const [id, title, description, path] of rows) {
      const icon = find(page, `copy-${id}`)
      expect(shown(page)).toContain(title)
      expect(shown(page)).toContain(description)
      expect(shown(page)).toContain(path)
      expect(icon?.calls).toContainEqual({ name: "accessibility_label", args: ["Copy path"] })
      expect(icon?.calls).toContainEqual({ name: "tooltip", args: ["Copy path"] })
      const before = clipboardWrites.length
      click(icon)
      expect(clipboardWrites.slice(before)).toEqual([path])
    }
  } finally {
    documents.delete(command)
  }
})

test("a narrow Settings window replaces the sidebar and opens the selected wait's task on the Board", async () => {
  const { default: OrcSettings } = await import("../../../packages/herdr-app/mods/orc-settings/main")
  const view = new OrcSettings()
  documents.set(command, document)
  const selected = sharedValues.get("orc.board.selected")
  try {
    await refresh(view)
    expect(find(view.render(), "settings-sidebar")).not.toBeNull()
    expect(shown(view.render())).toContain("Needs dispatch")
    const resize = find(view.render(), "orc-settings")?.calls.find((call) => call.name === "on_size_change")?.args[0]
    if (typeof resize !== "function") throw new Error("Settings pane does not observe its size")
    resize({ width: 390, height: 840 }, cx)
    expect(find(view.render(), "settings-sidebar")).toBeNull()
    press(view, "section-select")
    expect(find(view.render(), "section-select-menu")).not.toBeNull()
    press(view, "section-select")
    expect(find(view.render(), "section-select-menu")).toBeNull()
    press(view, "section-select")
    press(view, "section-select-Beat status")
    expect(find(view.render(), "section-select-menu")).toBeNull()
    expect(shown(view.render())).toContain("Tasks left waiting")
    expect(shown(view.render())).toContain("Plant the spring garden")
    expect(shown(view.render())).not.toContain(sensitive)
    const actions = ran.length
    press(view, "settings-open-garden-1")
    expect(sharedValues.get("orc.board.selected")).toBe("garden-1")
    expect(ran.slice(actions)).toEqual([{ name: "layout.select", args: { stack: "orc-views", child: "orc-board" } }])
  } finally {
    documents.delete(command)
    if (selected === undefined) sharedValues.delete("orc.board.selected")
    else sharedValues.set("orc.board.selected", selected)
  }
})

test("Beat status does not repeat a shared reason or imply that an old report proves the scheduler stopped", async () => {
  const { default: OrcSettings } = await import("../../../packages/herdr-app/mods/orc-settings/main")
  const view = new OrcSettings()
  documents.set(command, document)
  const clock = spyOn(Date, "now").mockReturnValue(Date.parse("2026-01-03T00:00:00Z"))
  try {
    await refresh(view)
    press(view, "nav-Beat status")
    const screenshotText = shown(view.render())
    expect(screenshotText).toContain("Last report 2 days ago")
    expect(screenshotText).toContain("No recent report")
    expect(screenshotText).not.toContain("stopped")
    expect(screenshotText.split(priorityExplanation.summary)).toHaveLength(2)
    expect(screenshotText).toContain(priorityExplanation.next)
    expect(screenshotText).toContain("Plant the spring garden garden-1")
    expect(screenshotText).toContain("Prepare the seed beds garden-2")
    expect(screenshotText).toContain("Reason unavailable")
    expect(screenshotText).not.toContain("Other")
    expect(screenshotText).not.toContain(sensitive)
    clock.mockReturnValue(Date.parse("2026-01-01T00:02:00Z"))
    expect(shown(view.render())).toContain("Last report 2 minutes ago Recent report")
    expect(shown(view.render())).not.toContain("No recent report")
  } finally {
    clock.mockRestore()
    documents.delete(command)
  }
})

test("Beat group dividers do not give the first task button a visible resting border", async () => {
  const { default: OrcSettings } = await import("../../../packages/herdr-app/mods/orc-settings/main")
  const view = new OrcSettings()
  documents.set(command, document)
  try {
    await refresh(view)
    press(view, "nav-Beat status")
    const page = view.render()
    for (const task of ["garden-1", "garden-2", "garden-3"]) {
      const button = find(page, `settings-open-${task}`)
      expect(button?.calls.filter(({ name }) => name.startsWith("border_")))
        .toEqual([{ name: "border_color", args: ["#00000000"] }])
    }
  } finally {
    documents.delete(command)
  }
})

test("a failed Settings read does not echo stderr or present missing data as an empty snapshot", async () => {
  const { default: OrcSettings } = await import("../../../packages/herdr-app/mods/orc-settings/main")
  const view = new OrcSettings()
  execReplies.set(command, Promise.resolve({ code: 1, stdout: "", stderr: sensitive }))
  try {
    await refresh(view)
    click(find(view.render(), "nav-Beat status"))
    const text = shown(view.render())
    expect(text).toContain("Could not read local Orc settings")
    expect(text).not.toContain("No wait report recorded")
    expect(text).not.toContain(sensitive)
  } finally {
    execReplies.delete(command)
  }
})
