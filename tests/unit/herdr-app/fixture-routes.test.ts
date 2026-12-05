import { expect, test } from "bun:test"
import { orcReadRoutes, plannedAnswer, readFailure, type ReadPlan, savedReply, uninstalledPlans } from "../../fixtures/situations/routes"

const reply = { code: 0, stdout: "fixture output", stderr: "" }
const replies = orcReadRoutes(["garden-2"], [{ id: "fixture-late", steps: [1] }]).map((route) => ({ ...route, reply }))

test("refuses writes and misspellings instead of falling through to the live CLI", () => {
  for (const [command, ...args] of [
    ["orc", "backlog", "answer", "garden-2", "label"],
    ["orc", "backlog", "ansewr", "garden-2"],
    ["orc", "merge", "garden-2"],
    ["orc", "dispatch", "plan"],
    ["orc", "update"],
    ["orc", "chat"],
    ["ssh", "fixture-build"],
    ["gh", "pr", "list"],
    ["git", "worktree", "list"],
    ["pi", "--version"]
  ] as const) {
    expect(savedReply(replies, command, args)).toEqual({ code: 126, stdout: "", stderr: "Read-only fixture: command refused." })
  }
})

const runs = { command: "orc", args: ["runs", "--json", "--local"] } as const
const reread: ReadPlan = { route: runs, phases: ["saved", "failed", "saved"] }

test("answers each driver phase of a planned read instead of the saved reply, holding the last phase", () => {
  const saved = [{ ...runs, reply }]
  const at = (phase: number) => plannedAnswer(saved, [reread], phase, runs.command, runs.args)
  expect(at(0)).toEqual({ kind: "reply", reply })
  expect(at(1)).toEqual({ kind: "reply", reply: { code: 1, stdout: "", stderr: readFailure } })
  expect(at(2)).toEqual({ kind: "reply", reply })
  expect(at(7)).toEqual({ kind: "reply", reply })
  const held: ReadPlan = { route: runs, phases: ["pending", "unavailable"] }
  expect(plannedAnswer(saved, [held], 0, runs.command, runs.args)).toEqual({ kind: "pending" })
  expect(plannedAnswer(saved, [held], 3, runs.command, runs.args)).toEqual({ kind: "unavailable" })
})

test("marks a read the fixture never saved as unknown instead of passing it off as a refused reply", () => {
  expect(plannedAnswer(replies, [], 0, "git", ["worktree", "list"])).toEqual({ kind: "unknown" })
  expect(plannedAnswer(replies, [reread], 0, runs.command, runs.args)).toEqual({ kind: "reply", reply })
})

test("names a planned read with no installed reply instead of serving it a refusal", () => {
  const settings: ReadPlan = { route: { command: "orc", args: ["app", "settings", "--jsn"] }, phases: ["failed"] }
  expect(uninstalledPlans(replies, [reread, settings])).toEqual(["orc app settings --jsn"])
})

test("matches exact argument boundaries instead of accepting extra flags or out-of-root paths", () => {
  expect(savedReply(replies, "orc", ["backlog", "thread", "garden-2", "--json"])).toEqual(reply)
  expect(savedReply(replies, "orc", ["backlog", "thread", "../../garden-2", "--json"]).code).toBe(126)
  expect(savedReply(replies, "orc", ["backlog", "thread", "garden-2 --json"]).code).toBe(126)
  expect(savedReply(replies, "orc", ["backlog", "thread", "garden-2", "--json", "--help"]).code).toBe(126)
})
