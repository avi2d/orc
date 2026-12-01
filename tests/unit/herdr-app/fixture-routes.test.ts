import { expect, test } from "bun:test"
import { orcReadRoutes, savedReply } from "../../fixtures/herdr-situations/routes"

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

test("matches exact argument boundaries instead of accepting extra flags or out-of-root paths", () => {
  expect(savedReply(replies, "orc", ["backlog", "thread", "garden-2", "--json"])).toEqual(reply)
  expect(savedReply(replies, "orc", ["backlog", "thread", "../../garden-2", "--json"]).code).toBe(126)
  expect(savedReply(replies, "orc", ["backlog", "thread", "garden-2 --json"]).code).toBe(126)
  expect(savedReply(replies, "orc", ["backlog", "thread", "garden-2", "--json", "--help"]).code).toBe(126)
})
