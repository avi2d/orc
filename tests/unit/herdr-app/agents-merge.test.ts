import { afterEach, expect, test } from "bun:test"
import { type ExecReply, click, cx, dialog, documents, execReplies, executed, find, nodes, openTask, spawned } from "./gpui-fakes"

const task = "garden-8"
const link = "https://github.com/example/garden/pull/8"
const at = "2026-11-25T07:48:00Z"
const command = "orc merge garden-8 --basis captain-word"
const words = (el: object | string): ReadonlyArray<string> =>
  typeof el === "string" ? [el] : (nodes.get(el)?.kids ?? []).flatMap(words)

const openAgents = async (recorded?: { stage: "merged" }) => {
  documents.set("orc backlog --json", { schema: "orc.backlog.v1", tasks: [{
    ...openTask(task), merge: recorded, status: "closed", prState: "open", started: null, outcome: "done", pr: link, report: null, closedAt: at
  }] })
  documents.set("orc runs --json --local", { schema: "orc.runs.v1", runs: [{
    id: "run-1", project: "garden", branch: "orc/garden-8", status: "succeeded", prLink: link, title: "Herb bed",
    step: null, questions: 0, endReason: null, worktree: null
  }] })
  documents.set("orc attention --json", { schema: "orc.attention.v1", items: [{
    id: "ready", kind: "pr-ready", task, text: "Merge?", owner: "user", asked: at, ageSeconds: 0, overdue: false
  }] })
  documents.set("orc show run-1 --json", { schema: "orc.show.v1", run: { taskFile: "herb-bed.md" }, steps: [] })
  documents.set("orc backlog thread garden-8 --json", { schema: "orc.thread.v1", task, entries: [] })
  const { default: Agents } = await import("../../../packages/herdr-app/mods/orc-agents/main")
  const agents = new Agents()
  agents.init(null, Object.assign(class extends cx {}, { timer: {
    ...cx.timer, every: () => ({ cancel: () => undefined, is_done: () => false })
  } }))
  await Bun.sleep(0)
  return agents
}

const request = async (view: { render(): object }) => {
  const result = Promise.withResolvers<ExecReply>()
  execReplies.set(command, result.promise)
  dialog.overlay = null
  click(find(view.render(), "approve-merge"))
  dialog.confirm("orc-agents")
  await Bun.sleep(0)
  return result
}

afterEach(() => {
  documents.clear()
  execReplies.clear()
  executed.length = 0
  spawned.length = 0
  dialog.overlay = null
})

test("a confirmed merge does not leave the run awaiting approval during the request or after a stale reread", async () => {
  const agents = await openAgents()
  const result = await request(agents)
  const pending = agents.render()
  expect(words(pending)).toContain("Merging PR #8")
  expect(words(pending)).not.toContain("Awaiting you (1)")
  expect(find(pending, "approve-merge")?.calls.some((call) => call.name === "on_click")).toBe(false)
  dialog.confirm("orc-agents")
  await Bun.sleep(0)
  expect(executed.filter((line) => line === command)).toHaveLength(1)
  result.resolve({ code: 0, stdout: `merged ${task} ${link}`, stderr: "" })
  await Bun.sleep(0)
  const merged = agents.render()
  expect(words(merged)).toContain("Done (1)")
  expect(words(merged)).toContain("Merged PR #8")
  expect(find(merged, "approve-merge")).toBeNull()
  expect(find(merged, "send-back")).toBeNull()
})

test("reopening Agents does not offer approval over a recorded merge while the beat still reports open", async () => {
  const agents = await openAgents({ stage: "merged" })
  const view = agents.render()
  expect(words(view)).toContain("Done (1)")
  expect(words(view)).toContain("Merged PR #8")
  expect(find(view, "approve-merge")).toBeNull()
})

test("a rejected merge does not leave the run pending or prevent a second confirmation", async () => {
  const agents = await openAgents()
  const first = await request(agents)
  first.reject(new Error("fixture rejection"))
  await Bun.sleep(0)
  const failed = agents.render()
  expect(words(failed)).toContain("Awaiting you (1)")
  expect(words(failed).some((word) => word.includes("fixture rejection"))).toBe(true)
  const retry = await request(agents)
  expect(executed.filter((line) => line === command)).toHaveLength(2)
  retry.resolve({ code: 0, stdout: `merged ${task} ${link}`, stderr: "" })
  await Bun.sleep(0)
  expect(words(agents.render())).toContain("Merged PR #8")
})
