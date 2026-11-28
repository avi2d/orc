import { afterEach, expect, test } from "bun:test"
import { type ExecReply, click, cx, dialog, documents, execReplies, executed, find, nodes, notices, openTask, pressRow, spawned } from "./gpui-fakes"

const task = "garden-8"
const link = "https://github.com/example/garden/pull/8"
const at = "2026-11-25T07:48:00Z"
const command = "orc merge garden-8 --basis captain-word"
const secondCommand = "orc merge garden-9 --basis captain-word"
const pr = (number: number) => `https://github.com/example/garden/pull/${number}`
const words = (el: object | string): ReadonlyArray<string> =>
  typeof el === "string" ? [el] : (nodes.get(el)?.kids ?? []).flatMap(words)

const openAgents = async (recorded?: { stage: "merged" }, numbers: ReadonlyArray<number> = [8]) => {
  documents.set("orc backlog --json", { schema: "orc.backlog.v1", tasks: numbers.map((number) => ({
    ...openTask(`garden-${number}`), merge: recorded, status: "closed", prState: "open", started: null, outcome: "done", pr: pr(number), report: null, closedAt: at
  })) })
  documents.set("orc runs --json --local", { schema: "orc.runs.v1", runs: numbers.map((number) => ({
    id: `run-${number}`, project: "garden", branch: `orc/garden-${number}`, status: "succeeded", prLink: pr(number), title: "Herb bed",
    step: null, questions: 0, endReason: null, worktree: null
  })) })
  documents.set("orc attention --json", { schema: "orc.attention.v1", items: numbers.map((number) => ({
    id: `ready-${number}`, kind: "pr-ready", task: `garden-${number}`, text: "Merge?", owner: "user", asked: at, ageSeconds: 0, overdue: false
  })) })
  for (const number of numbers) {
    documents.set(`orc show run-${number} --json`, { schema: "orc.show.v1", run: { taskFile: "herb-bed.md" }, steps: [] })
    documents.set(`orc backlog thread garden-${number} --json`, { schema: "orc.thread.v1", task: `garden-${number}`, entries: [] })
  }
  const { default: Agents } = await import("../../../packages/herdr-app/mods/orc-agents/main")
  const agents = new Agents()
  agents.init(null, Object.assign(class extends cx {}, { timer: {
    ...cx.timer, every: () => ({ cancel: () => undefined, is_done: () => false })
  } }))
  await Bun.sleep(0)
  return agents
}

const request = async (view: { render(): object }, merge = command) => {
  const result = Promise.withResolvers<ExecReply>()
  execReplies.set(merge, result.promise)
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
  notices.length = 0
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

const actionable = (view: object): boolean => find(view, "approve-merge")?.calls.some((call) => call.name === "on_click") === true

test("a pending merge disables the other PR's approval with a reason, drops its stale confirmation visibly, and re-enables it on settlement", async () => {
  const agents = await openAgents(undefined, [8, 9])
  pressRow(agents.render(), "cards", "card-run-9")
  click(find(agents.render(), "approve-merge"))
  const stale = dialog.overlay
  pressRow(agents.render(), "cards", "card-run-8")
  const first = await request(agents)
  pressRow(agents.render(), "cards", "card-run-9")
  const pending = agents.render()
  expect(words(pending)).toContain("Waiting for the merge of PR #8 to end")
  expect(words(pending)).toContain("Merging")
  expect(words(pending)).not.toContain("Merging PR #9")
  expect(words(pending)).toContain("Awaiting you (1)")
  expect(actionable(pending)).toBe(false)
  pressRow(agents.render(), "cards", "card-run-8")
  expect(words(agents.render())).toContain("Merging PR #8")
  pressRow(agents.render(), "cards", "card-run-9")
  dialog.overlay = stale
  dialog.confirm("orc-agents")
  await Bun.sleep(0)
  expect(executed.filter((line) => line === secondCommand)).toHaveLength(0)
  expect(notices).toEqual([{ title: "Merge PR #9 not started", body: "Waiting for the merge of PR #8 to end", level: "warning" }])
  first.resolve({ code: 0, stdout: `merged ${task} ${link}`, stderr: "" })
  await Bun.sleep(0)
  pressRow(agents.render(), "cards", "card-run-9")
  const settled = agents.render()
  expect(words(settled)).not.toContain("Waiting for the merge of PR #8 to end")
  expect(actionable(settled)).toBe(true)
  const second = await request(agents, secondCommand)
  expect(executed.filter((line) => line === secondCommand)).toHaveLength(1)
  expect(words(agents.render())).toContain("Merging PR #9")
  second.resolve({ code: 0, stdout: `merged garden-9 ${pr(9)}`, stderr: "" })
  await Bun.sleep(0)
  expect(words(agents.render())).toContain("Merged PR #9")
})
