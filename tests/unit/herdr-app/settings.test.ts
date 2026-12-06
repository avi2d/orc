import { expect, spyOn, test } from "bun:test"
import { parseSettings } from "../../../packages/herdr-app/src/settings-data"
import { appSettings, click, clipboardWrites, cx, documents, executed, execReplies, find, openTask, parentOf, press, ran, sharedValues, shown, spawned, visibleBorderEdges, type ExecReply } from "./gpui-fakes"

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
        { task: "garden-2", category: sensitive, title: "Prepare the seed beds", explanation: { ...priorityExplanation, private: sensitive } },
        { task: "garden-3", reason: sensitive }
      ]
    }
  },
  relatedFiles: { ownerRules: home + "/orchestrator.md", personalAgentOverrides: home + "/agents", checkoutAgentOverrides: ".workspace/agent-overrides" }
}

const refresh = async (view: { render(): object }): Promise<void> => {
  const before = spawned.length
  click(find(view.render(), "settings-refresh"))
  expect(spawned.length).toBe(before + 1)
  await spawned[before]
}

test("Settings does not reject valid Files or waits when the unused category is absent or unfamiliar", () => {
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

test("Settings does not repeat the selected section or show a Settings header", async () => {
  const { default: OrcSettings } = await import("../../../packages/herdr-app/mods/orc-settings/main")
  const view = new OrcSettings()
  const page = shown(view.render())
  expect(page).not.toContain("Settings sections")
  expect(page.split(" ").filter((word) => word === "Settings")).toHaveLength(0)
  expect(page.split(" ").filter((word) => word === "Files")).toHaveLength(1)
})

test("Design system uses the same button treatment as Refresh instead of a ghost button", async () => {
  const { default: OrcSettings } = await import("../../../packages/herdr-app/mods/orc-settings/main")
  const page = new OrcSettings().render()
  const design = find(page, "open-orc-design-system")
  const refreshAction = find(page, "settings-refresh")
  if (design === null || refreshAction === null) throw new Error("Missing Settings action")
  for (const name of ["h", "bg", "border_color"]) {
    expect(design.calls.findLast((call) => call.name === name)?.args).toEqual(refreshAction.calls.findLast((call) => call.name === name)?.args)
  }
})

test("Settings keeps both actions at the bottom of the sidebar instead of above the page", async () => {
  const { default: OrcSettings } = await import("../../../packages/herdr-app/mods/orc-settings/main")
  const page = new OrcSettings().render()
  const sidebar = find(page, "settings-sidebar")
  const actions = find(page, "settings-actions")
  if (sidebar === null || actions === null) throw new Error("Missing Settings sidebar actions")
  expect(parentOf(page, actions)).toBe(sidebar)
  expect(find(page, "settings-actions")?.calls).toContainEqual({ name: "mt_auto", args: [] })
  expect(find(page, "nav-Files")?.calls).toContainEqual({ name: "h", args: [26] })
  expect(sidebar.calls.findLast((call) => call.name === "bg")?.args).toEqual(find(page, "orc-settings")?.calls.findLast((call) => call.name === "bg")?.args)
  const before = ran.length
  click(find(page, "open-orc-design-system"))
  expect(ran.slice(before)).toEqual([{ name: "layout.switch", args: { name: "orc-design-system" } }])
  const view = new OrcSettings()
  await refresh(view)
  press(view, "nav-Dispatch")
  expect(find(view.render(), "settings-Dispatch")).not.toBeNull()
})

test("Settings refuses a new wire version", () => {
  expect(parseSettings(JSON.stringify({ ...document, schema: "orc.app.settings.v2" }))).toBeNull()
})

test("Files shows and copies every supplied path without forcing the checkout path or showing copy button text", async () => {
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

test("Files opens the local settings file instead of sending its path to the web URL handler", async () => {
  const { default: OrcSettings } = await import("../../../packages/herdr-app/mods/orc-settings/main")
  const view = new OrcSettings()
  const before = executed.length
  documents.set(command, document)
  try {
    await refresh(view)
    const page = view.render()
    expect(find(page, "open-checkout")).toBeNull()
    expect(find(page, "open-dispatch")?.calls).not.toContainEqual({ name: "on_click", args: [expect.any(Function)] })
    click(find(page, "open-config"))
    expect(executed.slice(before)).toContain("open /scratch/orc/config.json")
    expect(find(page, "open-rules")).not.toBeNull()
    expect(find(page, "open-personal")).not.toBeNull()
  } finally {
    documents.delete(command)
  }
})

test("Files does not hide a blocked Project settings row when its unused dependency is absent or unfamiliar", async () => {
  const { default: OrcSettings } = await import("../../../packages/herdr-app/mods/orc-settings/main")
  const view = new OrcSettings()
  const { status, path } = document.projects
  try {
    for (const projects of [{ status, path }, { status, path, dependency: "another-file.json" }]) {
      documents.set(command, { ...document, projects })
      await refresh(view)
      const page = shown(view.render())
      expect(page).toContain("Project settings Needs dispatch")
      expect(page).toContain(path)
    }
  } finally {
    documents.delete(command)
  }
})

test("a narrow Settings window replaces the sidebar with a section menu that closes on selection", async () => {
  const { default: OrcSettings } = await import("../../../packages/herdr-app/mods/orc-settings/main")
  const view = new OrcSettings()
  documents.set(command, document)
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
  } finally {
    documents.delete(command)
  }
})

const backlogCommand = "orc backlog --json"
const attentionCommand = "orc attention --json"
const selection = "orc.board.selected"
const backlog = { schema: "orc.backlog.v1", projects: [{ name: "garden" }], tasks: [openTask("garden-9")] }
const withWaitTask = { ...backlog, tasks: [...backlog.tasks, openTask("garden-1")] }

const beatBoardFixture = async () => {
  const { default: OrcSettings } = await import("../../../packages/herdr-app/mods/orc-settings/main")
  const { default: OrcBoard } = await import("../../../packages/herdr-app/mods/orc-board/main")
  const view = new OrcSettings()
  const board = new OrcBoard()
  const priorSelection = sharedValues.get(selection)
  sharedValues.set(selection, "garden-9")
  documents.set(command, document)
  documents.set(backlogCommand, backlog)
  documents.set(attentionCommand, { schema: "orc.attention.v1", items: [] })
  const restore = () => {
    documents.delete(command)
    documents.delete(backlogCommand)
    documents.delete(attentionCommand)
    if (priorSelection === undefined) sharedValues.delete(selection)
    else sharedValues.set(selection, priorSelection)
  }
  return { view, board, restore }
}

test("two incomplete backlog reads cannot close a Beat task link", async () => {
  const { view, board, restore } = await beatBoardFixture()
  try {
    board.reading = await board.load()
    expect(find(board.render(), "card-garden-9")).not.toBeNull()
    expect(board.selected()).toBe("garden-9")
    click(find(board.render(), "card-garden-9"))
    board.render()
    await refresh(view)
    press(view, "nav-Beat status")

    const olderRead = board.load()
    documents.set(backlogCommand, withWaitTask)
    const actions = ran.length
    press(view, "settings-open-garden-1")
    expect(find(board.render(), "card-garden-1")).toBeNull()
    board.reading = await olderRead
    board.render()
    expect(board.selected()).toBe("garden-1")

    board.reading = await board.load()
    const refreshed = board.render()
    expect(find(refreshed, "card-garden-1")).not.toBeNull()
    expect(board.selected()).toBe("garden-1")
    expect(ran.slice(actions)).toEqual([
      { name: "layout.select", args: { stack: "orc-views", child: "orc-board" } },
      { name: "layout.show", args: { id: "orc-task" } }
    ])

    documents.set(backlogCommand, backlog)
    for (let read = 0; read < 2; read += 1) {
      board.reading = await board.load()
      expect(find(board.render(), "card-garden-1")).toBeNull()
      expect(board.selected()).toBe("garden-1")
    }
    expect(ran.slice(actions).map(({ name }) => name)).not.toContain("layout.hide")
    documents.set(backlogCommand, withWaitTask)
    board.reading = await board.load()
    expect(find(board.render(), "card-garden-1")).not.toBeNull()
    expect(board.selected()).toBe("garden-1")

    click(find(board.render(), "card-garden-1"))
    board.render()
    expect(ran.at(-1)).toEqual({ name: "layout.hide", args: { id: "orc-task" } })
  } finally {
    restore()
  }
})

test("a failed Board read cannot clear a Beat task link or prevent explicit Close", async () => {
  const { default: OrcTask } = await import("../../../packages/herdr-app/mods/orc-task/main")
  const { view, board, restore } = await beatBoardFixture()
  try {
    await refresh(view)
    press(view, "nav-Beat status")
    press(view, "settings-open-garden-2")
    board.render()
    documents.delete(backlogCommand)
    board.reading = await board.load()
    expect(board.reading.kind).toBe("failed")
    expect(board.selected()).toBe("garden-2")

    const panel = new OrcTask()
    panel.busy = true
    panel.syncBoxes(cx)
    panel.reading = {
      selection: { id: "garden-2", revision: panel.shownRevision },
      result: { kind: "ok", value: { tasks: [], runs: [], queued: [], local: [], thread: null } }
    }
    expect(shown(panel.render())).toContain("garden-2 was not in the latest backlog read")
    press(panel, "close")
    board.render()
    expect(board.selected()).toBeNull()
    expect(ran.at(-1)).toEqual({ name: "layout.hide", args: { id: "orc-task" } })
  } finally {
    restore()
  }
})

test("a Beat task link cannot omit Close or show the old task before the pane syncs", async () => {
  const { default: OrcSettings } = await import("../../../packages/herdr-app/mods/orc-settings/main")
  const { default: OrcTask } = await import("../../../packages/herdr-app/mods/orc-task/main")
  const view = new OrcSettings()
  const panel = new OrcTask()
  const priorSelection = sharedValues.get(selection)
  const emptyRuns = { schema: "orc.runs.v1", runs: [] }
  const fixtures = [
    [command, document],
    ["orc backlog --json", { schema: "orc.backlog.v1", tasks: [openTask("garden-1")] }],
    ["orc backlog thread garden-1 --json", { schema: "orc.thread.v1", task: "garden-1", entries: [] }],
    ["orc runs --json", emptyRuns],
    ["orc runs --json --local", emptyRuns]
  ] as const
  const priorDocuments = fixtures.map(([key]) => [key, documents.get(key)] as const)
  sharedValues.set(selection, null)
  for (const [key, value] of fixtures) documents.set(key, value)
  try {
    await refresh(view)
    press(view, "nav-Beat status")
    press(view, "settings-open-garden-1")
    expect(shown(panel.render())).toContain("Reading the task")
    press(panel, "close")
    expect(sharedValues.get(selection)).toBeNull()

    press(view, "settings-open-garden-1")
    const nextRead = spawned.length
    panel.syncBoxes(cx)
    await spawned[nextRead]
    expect(find(panel.render(), "body-Description")).not.toBeNull()
    expect(find(panel.render(), "tab-Info")).not.toBeNull()
    press(panel, "tab-Thread")
    expect(shown(panel.render())).toContain("Nothing is said on garden-1 yet")

    press(view, "settings-open-garden-2")
    const switching = shown(panel.render())
    expect(switching).toContain("Reading the task")
    expect(switching).not.toContain("garden-1")
    press(panel, "close")
    expect(sharedValues.get(selection)).toBeNull()
    expect(shown(panel.render())).toContain("Select a card to see its task")
  } finally {
    for (const [key, value] of priorDocuments) {
      if (value === undefined) documents.delete(key)
      else documents.set(key, value)
    }
    if (priorSelection === undefined) sharedValues.delete(selection)
    else sharedValues.set(selection, priorSelection)
  }
})

test("a delayed Thread failure for the previous Beat task never appears while the next task loads", async () => {
  const { default: OrcTask } = await import("../../../packages/herdr-app/mods/orc-task/main")
  const { view, restore } = await beatBoardFixture()
  const panel = new OrcTask()
  const readA = Promise.withResolvers<ExecReply>()
  const readB = Promise.withResolvers<ExecReply>()
  const threadA = "orc backlog thread garden-1 --json"
  const threadB = "orc backlog thread garden-2 --json"
  const resultB = { code: 0, stdout: JSON.stringify({ schema: "orc.thread.v1", task: "garden-2", entries: [] }), stderr: "" }
  const failedA = { code: 1, stdout: "", stderr: "Read for garden-1 failed" }
  const emptyRuns = { schema: "orc.runs.v1", runs: [] }
  const runCommands = ["orc runs --json", "orc runs --json --local"]
  for (const line of runCommands) documents.set(line, emptyRuns)
  documents.set(backlogCommand, { ...withWaitTask, tasks: [...withWaitTask.tasks, openTask("garden-2")] })
  execReplies.set(threadA, readA.promise)
  execReplies.set(threadB, readB.promise)
  try {
    await refresh(view)
    press(view, "nav-Beat status")
    press(view, "settings-open-garden-1")
    const startA = spawned.length
    panel.syncBoxes(cx)
    expect(spawned.length).toBe(startA + 1)

    press(view, "settings-open-garden-2")
    panel.syncBoxes(cx)
    panel.tab = "Thread"
    readA.resolve(failedA)
    await spawned[startA]
    expect(spawned.length).toBe(startA + 2)
    const pending = panel.render()
    expect(shown(pending)).toContain("Reading the task")
    expect(shown(pending)).not.toContain(failedA.stderr)
    expect(find(pending, "close")).not.toBeNull()

    readB.resolve(resultB)
    await spawned[startA + 1]
    expect(shown(panel.render())).toContain("Nothing is said on garden-2 yet")
  } finally {
    readA.resolve(failedA)
    readB.resolve(resultB)
    for (const line of runCommands) documents.delete(line)
    execReplies.delete(threadA)
    execReplies.delete(threadB)
    restore()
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

test("Beat rows keep every top rule without a resting button outline in Graphite and Paper", async () => {
  const { default: OrcSettings } = await import("../../../packages/herdr-app/mods/orc-settings/main")
  const view = new OrcSettings()
  const theme = appSettings["theme"]
  documents.set(command, document)
  try {
    await refresh(view)
    press(view, "nav-Beat status")
    for (const preset of ["Graphite", "Paper"]) {
      appSettings["theme"] = preset
      const page = view.render()
      for (const { task } of document.waits.value.waits) {
        const button = find(page, `settings-open-${task}`)
        if (button === null) throw new Error(`Missing task button for ${task} in ${preset}`)
        const row = parentOf(page, button)
        if (row === undefined) throw new Error(`Missing row for ${task} in ${preset}`)
        expect(visibleBorderEdges(row)).toEqual(["top"])
        expect(visibleBorderEdges(button)).toEqual([])
      }
    }
  } finally {
    documents.delete(command)
    appSettings["theme"] = theme
  }
})

test("a failed Settings read shows the first diagnostic instead of PATH advice or an empty snapshot", async () => {
  const { default: OrcSettings } = await import("../../../packages/herdr-app/mods/orc-settings/main")
  const view = new OrcSettings()
  const reason = "The Orc home folder is locked by another process."
  execReplies.set(command, Promise.resolve({ code: 1, stdout: "", stderr: reason + "\n" + sensitive }))
  try {
    await refresh(view)
    click(find(view.render(), "nav-Beat status"))
    const text = shown(view.render())
    expect(text).toContain("Could not read local Orc settings")
    expect(text).toContain(reason)
    expect(text).not.toContain("PATH")
    expect(text).not.toContain("No wait report recorded")
    expect(text).not.toContain(sensitive)
  } finally {
    execReplies.delete(command)
  }
})
