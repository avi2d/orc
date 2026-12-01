import { expect, test } from "bun:test"
import preview from "../../fixtures/herdr-app/thread-preview.json"
import { thread } from "../../../packages/herdr-app/src/task-guard"
import { resolvePalette } from "../../../packages/herdr-app/src/nova-theme-values"
import { type Node, appSettings, click, cx, find, nodes, press, renderFrame, showExample } from "./gpui-fakes"

const descendants = (element: object | string): Node[] => {
  if (typeof element === "string") return []
  const made = nodes.get(element)
  return made === undefined ? [] : [made, ...made.kids.flatMap(descendants)]
}

const words = (element: object | string): string[] =>
  typeof element === "string" ? [element] : nodes.get(element)?.kids.flatMap(words) ?? []

const exportTask = { id: "garden-42", title: "Export", kind: "ship", body: "", created: "2026-11-13T11:00:00Z",
  priority: null, parent: null, dependsOn: [], prState: null, hold: null, parked: null, state: { status: "new" } } as const
const id = "garden-42.ask-1.2026-11-13T11_00_00_000Z"

const threadKit = async () => ({
  ...await import("../../../packages/herdr-app/src/thread-timeline"),
  ...await import("../../../packages/herdr-app/src/thread"),
  ...await import("gpui-kit")
})

for (const background of ["#17191d", "#ffffff"]) {
  const t = resolvePalette({ background, foreground: "#123456", muted: "#654321", border: "#abcdef", solid: "#fedcba" })

  test(`${background} project counts stay separate and do not change choice IDs`, async () => {
    const { menuPanel } = await import("../../../packages/herdr-app/src/nova-orc")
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
    const { ThreadTimeline, threadCards, div } = await threadKit()
    const entries = [
      { who: "worker", kind: "question", text: "Which export?\nContext: A timeout blocks the full export.\nA) Sample\nB) Full", id, at: null },
      { who: "decider", kind: "decision", text: "answered: Avoid the timeout.", id, at: null },
      { who: "decider", kind: "answer", text: "Sample", id, at: null },
      { who: "user", kind: "answer", text: "Full (replaces the agent's answer \"Sample\")", id, at: null }
    ] as const
    const timeline = new ThreadTimeline()
    const cards = threadCards({ task: exportTask.id, entries }, exportTask)
    const render = () => div().children(timeline.rows(t, exportTask.id, cards))
    const titles = words(render())
    expect(titles).toContain("Chose: Sample")
    expect(titles).toContain("You chose: Full")
    expect(titles.some(text => /Owner|Agent|owner|agent/.test(text))).toBe(false)
    click(find(render(), "garden-42-event-2"))
    expect(words(render())).toContain("<p>A timeout blocks the full export.</p>\n")
    expect(words(render())).toContain("<p>Sample</p>\n")
    expect(words(render())).toContain("<p>Full</p>\n")
    click(find(render(), "garden-42-decided"))
    const expanded = render()
    expect(words(expanded).some(text => /\b(owner|agent)\b/i.test(text))).toBe(false)
    expect(words(expanded)).toContain("<p>answered: Avoid the timeout.</p>\n")
    const authors = descendants(expanded).flatMap(node => node.calls.filter(call => call.name === "accessibility_label").map(call => call.args[0]))
    expect(authors).toContain("Author: You")
    expect(authors).toContain("Author: Decider")
    expect(find(expanded, "decided-by-owner")).not.toBeNull()
    expect(find(expanded, "decided-by-agent")).not.toBeNull()
  })

  test(`${background} reopening annotated answers does not lose the chosen option`, async () => {
    const { ThreadTimeline, threadCards, div } = await threadKit()
    for (const [answer, expected, extraChoice] of [
      ['Full (replaces the agent\'s answer "Sample")', "Full", false],
      ["Full (attribution inferred)", "Full", false],
      ["Sample", "Sample", false],
      ["Neither", null, false],
      ["Full (attribution inferred)", "Full (attribution inferred)", true],
      ["Full (attribution inferred) (attribution inferred)", "Full (attribution inferred)", true]
    ] as const) {
      const timeline = new ThreadTimeline()
      const entries = [
        { who: "worker", kind: "question", text: "Which export?\nContext: A timeout blocks the full export.\nA) Sample\nB) Full" + (extraChoice ? "\nC) Full (attribution inferred)" : ""), id, at: null },
        { who: "decider", kind: "answer", text: "Sample", id, at: null },
        { who: "user", kind: "answer", text: answer, id, at: null }
      ] as const
      const cards = threadCards({ task: exportTask.id, entries }, exportTask)
      const render = () => div().children(timeline.rows(t, exportTask.id, cards))
      click(find(render(), "garden-42-event-2"))
      const expanded = render()
      const selected = descendants(expanded).filter(node =>
        node.calls.some(call => call.name === "min_h" && call.args[0] === 44)
        && node.calls.some(call => call.name === "border_color" && call.args[0] === t.solid))
      expect(selected.map(node => node.kids.flatMap(words).join(""))).toEqual(expected === null ? [] : [`<p>${expected}</p>\n`])
      expect(words(expanded)).toContain("<p>A timeout blocks the full export.</p>\n")
    }
  })

  test(`${background} retained Thread preview uses real choose, submit, and reopen paths instead of a second state machine`, async () => {
    const { ThreadTimeline, threadCards, div } = await threadKit()
    const told = thread(preview, "")
    if (told.kind !== "ok") throw new Error(told.reason)
    const task = { id: told.value.task, title: "Account export", kind: "ship", body: "", created: "2026-11-13T11:00:00Z",
      priority: null, parent: null, dependsOn: [], prState: null, hold: null, parked: null, state: { status: "new" } } as const
    const timeline = new ThreadTimeline()
    let cards = threadCards(told.value, task)
    let draft = ""
    const submitted: string[] = []
    const actions = {
      draft: () => draft,
      choose: (_card: unknown, choice: string) => { draft = choice },
      submit: () => { submitted.push(draft) },
      sent: () => undefined,
      reply: () => [],
      failure: () => []
    }
    const render = () => div().children(timeline.rows(t, task.id, cards, actions))
    expect(words(render())).toContain("You chose: CSV for spreadsheets")
    click(find(render(), "garden-42-event-2"))
    expect(words(render())).toContain("<p>Support opens the export in a spreadsheet. The importer also accepts JSON.</p>\n")
    const question = cards.find(card => card.reply !== null)
    if (question === undefined) throw new Error("Missing open question in review fixture")
    const row = `${task.id}-${question.key}`
    click(find(render(), `${row}-0`))
    expect(draft).toBe("Export a sample first")
    click(find(render(), `${row}-submit`))
    expect(submitted).toEqual(["Export a sample first"])
    cards = threadCards({ task: task.id, entries: [...told.value.entries,
      { who: "user", kind: "answer", id: question.line.id, at: null, text: submitted[0] }]
    }, task)
    expect(find(render(), `${row}-submit`)).toBeNull()
    expect(words(render())).toContain("You chose: Export a sample first")
    click(find(render(), "garden-42-event-4"))
    expect(words(render())).toContain("<p>The full export exceeds the request timeout. A sample lets us check the file before running the full job.</p>\n")
  })

  test(`${background} Design System keeps every shadcn example instead of dropping the removed catalog's specimens`, async () => {
    const { default: DesignSystem } = await import("../../../packages/herdr-app/mods/orc-design-system/main")
    const gallery = new DesignSystem()
    const view = { render: () => renderFrame(() => gallery.render()) }
    const previous = appSettings["theme"]
    appSettings["theme"] = background === "#ffffff" ? "Paper" : "Graphite"
    try {
      gallery.init({}, cx)
      for (const [specimen, page] of [["select", "selectTrigger"], ["button-group", "button-group"], ["kbd", "kbd"],
        ["separator", "separator"], ["badge", "badge"], ["avatar", "avatar"], ["progress", "progress"], ["label", "label"],
        ["input", "field"], ["textarea", "textarea"], ["input-group", "fieldWithButton"], ["field", "labeled-field"],
        ["radio-group", "radio"], ["tabs", "tab"], ["card", "card"], ["alert", "alert"], ["empty", "empty"], ["item", "item"],
        ["table", "table"], ["attachment", "attachment"], ["typography", "typography"], ["spinner", "spinner"],
        ["scroll-area", "scroll-area"], ["resizable", "resizable"], ["sidebar", "sidebar"], ["popover", "popover"],
        ["tooltip", "tooltip"], ["dropdown-menu", "dropdown-menu"], ["alert-dialog", "alert-dialog"], ["sheet", "sheet"],
        ["drawer", "drawer"]]) {
        showExample(view, page, `nova.${specimen}`)
        expect(find(view.render(), `specimen-nova.${specimen}`)).not.toBeNull()
        expect(find(view.render(), `nova.${specimen}-original`)).not.toBeNull()
        press(view, `reset-nova.${specimen}`)
        expect(find(view.render(), `specimen-nova.${specimen}`)).not.toBeNull()
      }
      for (const [specimen, page] of [["button", "button"], ["collapsible", "collapsible"], ["trace", "trace"],
        ["pick", "questionnaire"], ["message", "message"], ["code", "codeBlock"]]) {
        showExample(view, page, `conversation.${specimen}`)
        expect(find(view.render(), `specimen-conversation.${specimen}`)).not.toBeNull()
      }
      showExample(view, "selectTrigger", "nova.select")
      press(view, "reset-nova.select")
      expect(find(view.render(), "projects-menu")).not.toBeNull()
      press(view, "project")
      expect(find(view.render(), "projects-menu")).toBeNull()
      press(view, "project")
      expect(find(view.render(), "projects-menu")).not.toBeNull()
      press(view, "projects-Orc")
      expect(find(view.render(), "projects-menu")).toBeNull()
      expect(words(view.render())).toContain("Orc")
    } finally {
      gallery.close(cx)
      appSettings["theme"] = previous
    }
  })
}
