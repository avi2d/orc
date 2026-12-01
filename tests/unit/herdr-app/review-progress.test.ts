import { expect, test } from "bun:test"
import type { Card, Standing } from "../../../packages/herdr-app/src/agents"
import { type Node, click, dialog, documents, executed, find, nodes, sessionFiles } from "./gpui-fakes"

const descendants = (parts: ReadonlyArray<object | string>): ReadonlyArray<Node> =>
  parts.flatMap((part) => {
    const node = typeof part === "string" ? undefined : nodes.get(part)
    return node === undefined ? [] : [node, ...descendants(node.kids)]
  })

const words = (parts: ReadonlyArray<object | string> = []): ReadonlyArray<string> =>
  parts.flatMap((part) => typeof part === "string" ? [part] : words(nodes.get(part)?.kids))

const pr = "https://github.com/example/garden/pull/8"
const runDir = "/work/garden/runs/20261130-review"
const command = "orc show review-demo --json"
const settings = "orc app settings --json"
const start = "2026-11-30T10:"
const decision = {
  file: "src/archive.ts", line: 17, topic: "old-rows", severity: "warning", action: "ask-user",
  title: "Purge archived rows?", description: "The archive includes rows written before the retention rule."
}
const duplicate = {
  file: "src/reminder.ts", line: 42, topic: "duplicate", severity: "error", action: "Guard the retry",
  description: "A retry can send twice."
}
const remaining = {
  file: "src/mail.ts", line: 27, topic: "expired", severity: "warning", action: "Check the expiry before sending",
  description: "Expired messages reach the sender. The queue keeps them after expiry. Later retries can still reach the gateway."
}
const reviewFile = `${runDir}/review.json`
const fixFile = `${runDir}/review-fix-1.json`
const finalFile = `${runDir}/review-2.json`
const reviewEvidence = (path: string) => [{ direction: "out", kind: "review", path }]
const step = (id: number, name: string, attempt: number, times: readonly [string, string | null], extra: object = {}) => ({
  id, name, attempt, status: times[1] === null ? "running" : "passed",
  started: start + times[0] + "Z", ended: times[1] === null ? null : start + times[1] + "Z",
  model: null, thinking: null, piSessionFile: null, from: null, evidence: [], ...extra
})
const reviewer = { model: "claude-bridge/claude-opus-5-5", thinking: "high" }
const earlier = [
  step(11, "checks", 1, ["00:00", "00:49"]),
  step(12, "review", 1, ["00:49", "03:00"], { ...reviewer, evidence: reviewEvidence(reviewFile) }),
  step(13, "fix", 1, ["03:00", "05:40"], { model: "openai-codex/gpt-5.4", thinking: "medium", evidence: [{ direction: "in", kind: "checks", path: fixFile }] }),
  step(14, "checks", 2, ["05:40", "06:40"])
]

const withReview = async (live: boolean, check: (agents: Awaited<ReturnType<typeof loadReview>>) => void) => {
  try {
    check(await loadReview(live))
  } finally {
    documents.delete(command)
    documents.delete(settings)
    for (const file of [reviewFile, fixFile, finalFile]) sessionFiles.delete(file)
  }
}

const loadReview = async (live: boolean) => {
  const { default: Agents } = await import("../../../packages/herdr-app/mods/orc-agents/main")
  const agents = new Agents()
  agents.refresh = () => undefined
  const standing: Standing = live ? { status: "Running" } : { status: "Awaiting you", waiting: { on: "approval", item: {
    key: "garden-1/approval", kind: "pr", task: "garden-1", title: "Protect reminders", who: "worker",
    asked: start + "12:00Z", link: pr, recommendation: null,
    ask: { question: "Merge?", context: null, options: [] }, action: { kind: "merge", argv: ["merge", "garden-1"] }
  } } }
  const card: Card = {
    key: "review-demo", id: "garden-1", title: "Protect reminders", project: "garden", kind: "ship", delivery: "orc",
    known: true, standing, where: live ? "review" : "Approve PR #8", runId: "review-demo", checkout: null,
    sendBack: live ? null : "garden-1", openPr: live ? null : pr
  }
  agents.list = { kind: "ok", cards: [card], reread: null }
  sessionFiles.set(reviewFile, JSON.stringify([decision, duplicate]))
  sessionFiles.set(fixFile, JSON.stringify([duplicate]))
  sessionFiles.set(finalFile, JSON.stringify([remaining]))
  documents.set(settings, { schema: "orc.app.settings.v1", config: { status: "read", value: { review: { maxFixRounds: { value: 2, source: "file" } } } } })
  documents.set(command, {
    schema: "orc.show.v1",
    run: { taskFile: `${runDir}/task.md`, ended: live ? null : start + "12:00Z", prLink: card.openPr,
      endReason: live ? null : `The review recorded one finding in ${finalFile}. The pull request opened at ${pr}.` },
    steps: [...earlier, step(15, "review", 2, ["06:40", live ? null : "10:00"], {
      ...reviewer, evidence: live ? [] : reviewEvidence(finalFile)
    }), ...(live ? [] : [step(16, "pr", 1, ["10:00", "12:00"])])]
  })
  await agents.readSelectedRun()
  return agents
}

test("live Review does not group steps by kind or lose each step's recorded status and duration", async () => {
  await withReview(true, (agents) => {
    const rendered = agents.render()
    const rows = find(rendered, "review-steps")?.kids.slice(1) ?? []
    expect(rows.map((row) => words([row]).slice(0, 3))).toEqual([
      ["Local checks", "Passed", "49s"],
      ["Review 1", "Passed", "2m 11s"],
      ["Fix 1", "Passed", "2m 40s"],
      ["Local checks again", "Passed", "1m 0s"],
      ["⠋", "Review 2", "Running"],
      ["Open the pull request", "Waiting", "—"]
    ])
    expect(words(find(rendered, "review-step-12")?.kids)).toContain("2 findings · 1 sent to fixer · 1 owner decision")
    expect(words(find(rendered, "review-step-13")?.kids)).toContain("Fix requested: Guard the retry")
    expect(words(find(rendered, "review-decisions")?.kids)).toContain("Owner decision so far")
  })
})

test("live Review uses the configured review limit and model icons, without a provider name or extra step spinners", async () => {
  await withReview(true, (agents) => {
    const rendered = agents.render()
    const review = find(rendered, "review")?.kids ?? []
    const header = find(rendered, "review-progress-header")?.kids ?? []
    expect(words(header)).toContain("Reviewing: round 2 of up to 3")
    expect(words(header)).toContain("1 fix round done")
    expect(words(header)).toContain("Claude Opus 5.5 · high thinking")
    expect(words(find(rendered, "review-step-13")?.kids)).toContain("GPT 5.4 · medium thinking")
    expect(find(rendered, "review-progress")).not.toBeNull()
    expect(words(review).join(" ")).not.toMatch(/claude-bridge|openai-codex/)
    const icons = (parts: ReadonlyArray<object | string>) =>
      descendants(parts).flatMap(({ calls }) => calls.flatMap((call) => call.name === "image" ? call.args : []))
    expect(icons(header)).toContain("icons/claude.svg")
    expect(icons(find(rendered, "review-step-13")?.kids ?? [])).toContain("icons/codex.svg")
    expect(descendants(review).filter(({ calls }) => calls.some(({ name }) => name === "frames"))).toHaveLength(1)
    expect(descendants(find(rendered, "review-step-15")?.kids ?? []).some(({ calls }) => calls.some(({ name }) => name === "frames"))).toBe(true)
    expect(find(rendered, "review-turn-12")).toBeNull()
  })
})

test("finished Review puts decisions before open and unreported findings instead of showing run artifact paths", async () => {
  await withReview(false, (agents) => {
    const rendered = agents.render()
    const review = words(find(rendered, "review")?.kids)
    expect(review.slice(0, 3)).toEqual(["Review complete with open findings", "2 review turns", "1 fix round done"])
    const ordered = ["Owner decision", "Purge archived rows?", "src/archive.ts:17", "The archive includes rows written before the retention rule.",
      "Orc noted this question but did not pause delivery.", "Still open", "Expired messages reach the sender.", "src/mail.ts:27",
      "Not reported after a fix", "A retry can send twice.", "Open review turns", "Open PR #8", "Approve and merge", "Send back"]
    expect(review.filter((part) => ordered.includes(part))).toEqual(ordered)
    expect(review.join(" ")).not.toMatch(/\/runs\/|\.json|https:\/\//)
    expect(find(rendered, "review-steps")).toBeNull()
    expect(find(rendered, "review-turn-15")).toBeNull()
  })
})

test("finished Review renders the derived finding title instead of throwing when the App has no Intl", async () => {
  await withReview(false, (agents) => {
    const intl = Object.getOwnPropertyDescriptor(globalThis, "Intl")
    expect(Reflect.deleteProperty(globalThis, "Intl")).toBe(true)
    try {
      expect(words(find(agents.render(), "review-open-0")?.kids)).toContain("Expired messages reach the sender.")
    } finally {
      if (intl !== undefined) Object.defineProperty(globalThis, "Intl", intl)
    }
  })
})

test("a derived title does not repeat its sentence or make the rest of the finding more than one click away", async () => {
  await withReview(false, (agents) => {
    const read = () => words(find(agents.render(), "review-open-0")?.kids)
    expect(read()).toContain("Expired messages reach the sender.")
    expect(read()).toContain("The queue keeps them after expiry.")
    expect(read().join(" ")).not.toContain("Later retries can still reach the gateway.")
    click(find(agents.render(), "review-open-0-details"))
    const opened = read()
    expect(opened.filter((part) => part === "Expired messages reach the sender.")).toHaveLength(1)
    expect(opened.join(" ")).toContain("Later retries can still reach the gateway.")
    expect(opened.join(" ")).toContain("Check the expiry before sending")
  })
})

test("Open Approve navigates to the existing controls without answering, sending back or starting a merge", async () => {
  await withReview(false, (agents) => {
    const rendered = agents.render()
    const review = find(rendered, "review")
    const requested: number[] = []
    agents.reviewControls.reviewScroll.scroll_to_item = (index) => { requested.push(index) }
    const before = executed.length
    dialog.overlay = null
    click(find(rendered, "review-open-approve"))
    expect(requested).toEqual([(review?.kids.length ?? 0) - 1])
    expect(executed).toHaveLength(before)
    expect(dialog.overlay).toBeNull()
    expect(find(rendered, "approve-merge")).not.toBeNull()
    expect(find(rendered, "send-back")).not.toBeNull()
  })
})
