import { expect, test } from "bun:test"
import { Effect } from "effect"
import { ChatToolError } from "../../packages/run/src/features/chat/chat-error"
import { postUnposted, type PostState } from "../../packages/run/src/features/chat/chat-posts"

const closedTask = (closedAt: string, reason: string) => ({
  id: "orc-1",
  title: "Fix the typo",
  kind: "ship",
  status: "closed",
  hold: null,
  parked: null,
  outcome: "failed",
  reason,
  pr: null,
  report: null,
  answer: null,
  closedAt,
  postedAt: null
})

test("a close whose mark is refused does not hide the next close of the same task from the chat", async () => {
  const closes = [closedTask("2026-11-03T10:00:00.000Z", "CI is red"), closedTask("2026-11-03T11:00:00.000Z", "CI is red again")]
  let poll = 0
  const runOrc = (args: ReadonlyArray<string>) => {
    if (args[1] === "--json") {
      return Effect.succeed(JSON.stringify({ tasks: [closes[poll]], events: [] }))
    }
    poll += 1
    return poll === 1
      ? Effect.fail(new ChatToolError({ message: "orc-1 was closed again while orc waited for it, so orc left the new close unchanged" }))
      : Effect.succeed("")
  }
  const posted: Array<string> = []
  const deliverAs = () => (text: string) => {
    posted.push(text)
    return true
  }
  const state: PostState = { unreadBecause: null, unreadHeldBecause: null, delivered: new Set<string>() }
  await Effect.runPromise(postUnposted(runOrc, () => true, deliverAs, state))
  await Effect.runPromise(postUnposted(runOrc, () => true, deliverAs, state))
  expect(posted.filter((text) => text.startsWith("orc-1 "))).toEqual([
    "orc-1 Fix the typo closed failed: CI is red, with no PR",
    "orc-1 Fix the typo closed failed: CI is red again, with no PR"
  ])
})
