import { expect, test } from "bun:test"
import { Effect, Schema } from "effect"
import { reviewChange, type AgentRunner, type ReviewAgentRequest, type RoomReader } from "../../../packages/review/src/features/review-change/index"
import { ReviewResultV1, type ReviewFinding, type ReviewInputV1 } from "../../../packages/review/src/shared/review-contract/index"
import { orcReviewRules } from "../../../packages/review/src/shared/review-prompt/index"

const range = { base: "a".repeat(40), mergeBase: "b".repeat(40), head: "c".repeat(40) }
const writerModel = "writer/one"
const firstSlot = { slot: "first", models: ["reviewer/one"] }
const secondSlot = { slot: "second", models: ["author"] }
const input = {
  ...range,
  repo: "/repo",
  diff: "+enableCache()",
  intent: "Enable caching.",
  writerModel,
  reviewers: { default: [firstSlot, secondSlot] },
  rules: []
} satisfies ReviewInputV1

const finding = {
  file: "src/cache.ts",
  topic: "stale-result",
  id: "first",
  line: 4,
  severity: "major",
  description: "The cache returns stale data after a write.",
  action: "ask-user"
} satisfies ReviewFinding

type Reply = Effect.Success<ReturnType<AgentRunner>>

const reply = (findings: ReadonlyArray<ReviewFinding>): Reply => ({ kind: "reply", text: JSON.stringify(findings), session: null })
const unreadable = (text: string | null, session: string | null = null): Reply => ({ kind: "reply", text, session })
const room: RoomReader = () => ({ kind: "room" })

const scripted = (replies: ReadonlyArray<Reply>): { readonly runAgent: AgentRunner; readonly calls: ReadonlyArray<ReviewAgentRequest> } => {
  const calls: Array<ReviewAgentRequest> = []
  const runAgent: AgentRunner = (request) => Effect.sync(() => {
    const next = replies.at(calls.length)
    if (next === undefined) throw new Error("Unexpected reviewer call for " + request.reviewer.slot)
    calls.push(request)
    return next
  })
  return { calls, runAgent }
}

const decodeResult = Schema.decodeUnknownSync(Schema.fromJsonString(ReviewResultV1))

test("does not replace an earlier finding with a later one at the same file and topic", async () => {
  const duplicate = { ...finding, line: 12, id: "later", severity: "blocker" } satisfies ReviewFinding
  const anotherFile = { ...duplicate, file: "src/store.ts" }
  const anotherTopic = { ...duplicate, topic: "uncached-write", id: "write" }
  const { runAgent, calls } = scripted([reply([finding, duplicate]), reply([duplicate, anotherFile, anotherTopic])])
  const result = decodeResult(JSON.stringify(await Effect.runPromise(reviewChange(input, { roomOf: room, runAgent }))))

  expect(result).toEqual({
    ...range,
    version: "review-result.v1",
    status: "Completed",
    completed: [
      { slot: "first", model: "reviewer/one", position: 1, passed: [] },
      { slot: "second", model: "writer/one", position: 1, passed: [] }
    ],
    findings: [finding, anotherFile, anotherTopic]
  })
  expect(calls.map(({ reviewer, resumeSession }) => [reviewer.model, resumeSession])).toEqual([["reviewer/one", null], ["writer/one", null]])
})

test("does not start any review when a later required slot has no model with room", async () => {
  const { runAgent, calls } = scripted([])
  const roomOf: RoomReader = (model) => model === writerModel ? { kind: "no-room", reason: "quota exhausted" } : { kind: "room" }

  const result = await Effect.runPromise(reviewChange(input, { roomOf, runAgent }))

  expect(result).toMatchObject({ status: "Blocked", reason: { kind: "no-room", slot: "second" } })
  expect(calls).toEqual([])
})

test("does not treat a broken second review as clean or lose the first review's findings", async () => {
  const { runAgent, calls } = scripted([reply([finding]), unreadable(null, "second-session"), unreadable('[{"id":"not-a-finding"}]')])

  const result = await Effect.runPromise(reviewChange(input, { roomOf: room, runAgent }))

  expect(result).toMatchObject({ status: "Incomplete", findings: [finding], reason: { kind: "invalid-reply", slot: "second", model: writerModel } })
  expect(calls.map(({ reviewer, resumeSession }) => [reviewer.slot, resumeSession])).toEqual([
    ["first", null], ["second", null], ["second", "second-session"]
  ])
})

test("does not run a third answer or the next reviewer after two unreadable first replies", async () => {
  const { runAgent, calls } = scripted([unreadable("not JSON"), unreadable('[{"topic":"missing-fields"}]')])

  const result = await Effect.runPromise(reviewChange(input, { roomOf: room, runAgent }))

  expect(result).toMatchObject({ status: "Failed", reason: { kind: "invalid-reply", slot: "first" } })
  expect(calls.map(({ reviewer }) => reviewer.slot)).toEqual(["first", "first"])
  expect(calls.at(1)?.prompt).toContain(input.diff)
})

test("does not retry a sign-in refusal as if it were an unreadable reply", async () => {
  const { runAgent, calls } = scripted([{ kind: "sign-in", message: "Sign in to reviewer/one." }])

  const result = await Effect.runPromise(reviewChange(input, { roomOf: room, runAgent }))

  expect(result).toMatchObject({ status: "Blocked", reason: { kind: "sign-in", slot: "first", model: "reviewer/one", message: "Sign in to reviewer/one." } })
  expect(calls).toHaveLength(1)
})

test("does not add a second reviewer or use the default panel for a listed writer", async () => {
  const { runAgent, calls } = scripted([unreadable("not JSON", "retry-this"), reply([])])
  const roomOf: RoomReader = (model) => model === "reviewer/busy" ? { kind: "no-room", reason: "quota exhausted" } : { kind: "room" }
  const reviewers = {
    default: input.reviewers.default,
    byWriter: { [writerModel]: [{ slot: "one-slot", models: ["reviewer/busy", "reviewer/fallback"] }] }
  } satisfies ReviewInputV1["reviewers"]

  const result = await Effect.runPromise(reviewChange({ ...input, reviewers }, { roomOf, runAgent }))

  expect(result).toMatchObject({
    status: "Completed",
    completed: [{ slot: "one-slot", model: "reviewer/fallback", position: 2, passed: [{ model: "reviewer/busy", reason: "quota exhausted" }] }],
    findings: []
  })
  expect(calls.map(({ reviewer, resumeSession }) => [reviewer.model, resumeSession])).toEqual([["reviewer/fallback", null], ["reviewer/fallback", "retry-this"]])
})

test("does not impose Orc rules on a diff-only review unless the caller supplies them", async () => {
  const { runAgent, calls } = scripted([reply([]), reply([])])
  const diffOnly: ReviewInputV1 = { ...input, intent: null, reviewers: { default: [firstSlot] } }

  await Effect.runPromise(reviewChange(diffOnly, { roomOf: room, runAgent }))
  await Effect.runPromise(reviewChange({ ...diffOnly, rules: orcReviewRules }, { roomOf: room, runAgent }))

  const [neutral, withRules] = calls
  expect(neutral?.prompt).toContain(input.diff)
  expect(neutral?.prompt).not.toContain("CHANGELOG.md")
  expect(withRules?.prompt).toContain("CHANGELOG.md")
})
