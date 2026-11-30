import { expect, test } from "bun:test"
import { resolvePalette } from "../../../packages/herdr-app/src/nova-theme-values"
import { cx, find, nodes, type Node } from "./gpui-fakes"

test("opens the full HTTP destination rather than the label or a non-web destination", async () => {
  const { messageMarkdown } = await import("../../../packages/herdr-app/src/message-view")
  const url = "https://example.com?foo=3#frag"
  const t = resolvePalette({})
  const rich = find(messageMarkdown(t, "message", `[link](${url})`), "message-text-0")
  const onLink = rich?.calls.find(call => call.name === "on_link_click")?.args[0]
  if (typeof onLink !== "function") throw new Error("Missing link handler")
  const opened: string[] = []
  const context = { ...cx, open_url: (destination: string) => { opened.push(destination) } }
  onLink(url, context)
  onLink("file:///tmp/example", context)
  expect(opened).toEqual([url])
})

const descendants = (element: object | string): Node[] => {
  const made = typeof element === "string" ? undefined : nodes.get(element)
  return made === undefined ? [] : [made, ...made.kids.flatMap(descendants)]
}

test("draws one task marker per item with or without a fenced block", async () => {
  const { messageMarkdown } = await import("../../../packages/herdr-app/src/message-view")
  const t = resolvePalette({})
  for (const source of ["- [x] done\n- [ ] todo", "- [x] done\n- [ ] todo\n\n  ```sh\n  echo next\n  ```"]) {
    const text = descendants(messageMarkdown(t, "tasks", source)).flatMap(node => node.kids.filter(kid => typeof kid === "string")).join(" ")
    expect(text.match(/[☑☐]/g)).toEqual(["☑", "☐"])
    expect(text).not.toContain("<input")
    expect(text).not.toContain("[x]")
  }
})

test("copies each nested fence independently without stale feedback clearing a later copy", async () => {
  const { messageMarkdown } = await import("../../../packages/herdr-app/src/message-view")
  const t = resolvePalette({})
  const source = "```sh\necho top\n```\n\n> ```ts\n> const n = 1\n> ```"
  const render = () => messageMarkdown(t, "copies", source)
  const buttons = () => descendants(render()).filter(node => node.calls.some(call => call.name === "accessibility_label" && ["Copy", "Copied"].includes(String(call.args[0]))))
  const labels = () => buttons().map(node => node.calls.find(call => call.name === "accessibility_label")?.args[0])
  const copied: string[] = []
  const timers: Array<() => void> = []
  const context = { ...cx, write_to_clipboard: (text: string) => { copied.push(text) }, timer: { ...cx.timer, after: (_ms: number, callback: () => void) => { timers.push(callback); return { cancel: () => undefined } } } }
  const copy = (index: number) => {
    const handler = buttons()[index]?.calls.find(call => call.name === "on_click")?.args[0]
    if (typeof handler !== "function") throw new Error("Missing copy button")
    handler({}, context)
  }
  expect(labels()).toEqual(["Copy", "Copy"])
  copy(0)
  expect(copied).toEqual(["echo top"])
  expect(labels()).toEqual(["Copied", "Copy"])
  const neighbor = descendants(messageMarkdown(t, "neighbor", source)).filter(node => node.calls.some(call => call.name === "accessibility_label"))
  expect(neighbor.map(node => node.calls.find(call => call.name === "accessibility_label")?.args[0])).toEqual(["Copy", "Copy"])
  copy(0)
  copy(1)
  expect(copied).toEqual(["echo top", "echo top", "const n = 1"])
  timers[0]?.()
  expect(labels()).toEqual(["Copied", "Copied"])
  timers[1]?.()
  expect(labels()).toEqual(["Copy", "Copied"])
  timers[2]?.()
  expect(labels()).toEqual(["Copy", "Copy"])
})

test("draws rich messages in the kit font rather than a system typeface", async () => {
  const { messageMarkdown } = await import("../../../packages/herdr-app/src/message-view")
  const rich = find(messageMarkdown(resolvePalette({}), "font", "**body**"), "font-text-0")
  expect(rich?.calls.find(call => call.name === "font_family")?.args[0]).toBe("OrcNovaMatched")
})

test("renders expanded Thinking as Markdown without changing tool output into Markdown", async () => {
  const { turnsView } = await import("../../../packages/herdr-app/src/turns-view")
  const { ScrollHandle } = await import("gpui-base")
  const turn = {
    id: "thought", number: 1, at: 0, usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    thinking: "**Checking**\nnext", text: "**Ready**",
    calls: [{ id: "call", number: "1.1", name: "read", arguments: "file", result: { kind: "ok", output: "**literal**" } }]
  } as const
  const render = (expanded: boolean) => turnsView(resolvePalette({}), { kind: "ok", value: [turn] },
    { thinking: new Set(expanded ? ["thought"] : []), calls: new Set(["call"]) },
    { toggleThinking: () => undefined, toggleCall: () => undefined }, ScrollHandle.new(), { reading: "Reading", empty: "Empty" })
  expect(find(render(false), "thinking-text-thought-text-0")).toBeNull()
  const open = render(true)
  expect(find(open, "thinking-text-thought-text-0")?.kids).toEqual(["<pre><strong>Checking</strong>\nnext</pre>\n"])
  expect(find(open, "turn-text-thought-text-0")?.kids).toEqual(["<p><strong>Ready</strong></p>\n"])
  expect(descendants(open).some(node => node.kids.includes("**literal**"))).toBe(true)
})

test("keeps Thread disclosure and question text at the requested sizes in both states", async () => {
  const { questionnaire, trace } = await import("../../../packages/herdr-app/src/conversation-kit")
  const t = resolvePalette({})
  for (const mode of ["answer", "review"] as const) {
    const question = questionnaire(t, mode, { title: "Question", description: "Context", choices: ["Choice"] },
      mode === "review" ? { mode, selected: 0 } : { mode, selected: 0, select: () => undefined, submit: null })
    const sizeOf = (text: string) => descendants(question).find(node => node.kids.includes(text))?.calls.find(call => call.name === "text_size")?.args[0]
    expect(sizeOf("Question")).toBe(14)
    expect(sizeOf("Context")).toBe(13)
    expect(sizeOf("Choice")).toBe(13)
  }
  const disclosure = trace(t, "disclosure", "Decision record", false, () => undefined, () => { throw new Error("Closed details rendered") })
  expect(find(disclosure, "disclosure")?.calls.find(call => call.name === "text_size")?.args[0]).toBe(13)
})
