import { expect, test } from "bun:test"
import { Effect, Schema } from "effect"
import { reviewChange, type AgentRunner, type ReviewAgentRequest, type RoomReader } from "../../../packages/review/src/features/review-change/index"
import { ReviewResultV1, type ReviewFinding, type ReviewInputV1 } from "../../../packages/review/src/shared/review-contract/index"

type ReviewerSlot = ReviewInputV1["reviewers"]["default"][number]

const range = { base: "a".repeat(40), mergeBase: "b".repeat(40), head: "c".repeat(40) }
const writerModel = "writer/one"
const firstSlot = { slot: "first", models: ["reviewer/one"] } satisfies ReviewerSlot
const secondSlot = { slot: "second", models: ["author"] } satisfies ReviewerSlot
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
const resultHeader = { ...range, version: "review-result.v1" } as const

const expectPublished = (result: ReviewResultV1, expected: ReviewResultV1): void => {
  expect(result).toEqual(expected)
  expect(Schema.encodeUnknownSync(ReviewResultV1)(result)).toEqual(expected)
  expect(decodeResult(JSON.stringify(result))).toEqual(expected)
}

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

  if (result.status !== "Blocked") throw new Error("Expected a Blocked result, got " + result.status)
  const { message, ...reason } = result.reason
  expect(reason).toEqual({ kind: "no-reviewer-room", slot: "second" })
  expect(message).toContain("quota exhausted")
  expect(Schema.encodeUnknownSync(ReviewResultV1)(result)).toEqual(result)
  expect(decodeResult(JSON.stringify(result))).toEqual(result)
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

test.each(["no-room", "sign-in"] as const)("does not drop the selected model or retry a first-turn %s refusal", async (kind) => {
  const message = kind === "no-room" ? "Quota exhausted." : "Sign in to reviewer/one."
  const { runAgent, calls } = scripted([{ kind, message }])

  const result = await Effect.runPromise(reviewChange(input, { roomOf: room, runAgent }))

  expectPublished(result, { ...resultHeader, status: "Blocked", reason: { kind, slot: "first", model: "reviewer/one", message } })
  expect(calls).toHaveLength(1)
})

test.each(["no-room", "sign-in"] as const)("does not lose completed findings or the selected model after a later %s refusal", async (kind) => {
  const message = kind === "no-room" ? "Quota exhausted." : "Sign in to writer/one."
  const { runAgent, calls } = scripted([reply([finding]), { kind, message }])

  const result = await Effect.runPromise(reviewChange(input, { roomOf: room, runAgent }))

  expectPublished(result, {
    ...resultHeader,
    status: "Incomplete",
    completed: [{ slot: "first", model: "reviewer/one", position: 1, passed: [] }],
    findings: [finding],
    reason: { kind, slot: "second", model: writerModel, message }
  })
  expect(calls).toHaveLength(2)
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

test("does not publish an empty skipped reason or bypass the ordered fallback reviewer", async () => {
  const { runAgent, calls } = scripted([reply([finding])])
  const checked: Array<string> = []
  const roomOf: RoomReader = (model) => {
    checked.push(model)
    return model === "reviewer/busy" ? { kind: "no-room", reason: "" } : { kind: "room" }
  }
  const reviewers = { default: [{ slot: "first", models: ["reviewer/busy", "reviewer/fallback", "reviewer/unused"] }] } satisfies ReviewInputV1["reviewers"]

  const result = await Effect.runPromise(reviewChange({ ...input, reviewers }, { roomOf, runAgent }))

  expectPublished(result, {
    ...resultHeader,
    status: "Completed",
    completed: [{ slot: "first", model: "reviewer/fallback", position: 2, passed: [{ model: "reviewer/busy", reason: "No room available." }] }],
    findings: [finding]
  })
  expect(checked).toEqual(["reviewer/busy", "reviewer/fallback"])
  expect(calls.map(({ reviewer }) => reviewer.model)).toEqual(["reviewer/fallback"])
})

test.each(["no-room", "sign-in", "agent"] as const)("does not publish an empty first-turn %s message or retry a hard refusal", async (kind) => {
  const { runAgent, calls } = scripted([{ kind, message: "" }])

  const result = await Effect.runPromise(reviewChange(input, { roomOf: room, runAgent }))

  const message = "Reviewer could not run (" + kind + ")."
  expectPublished(result, kind === "agent"
    ? { ...resultHeader, status: "Failed", reason: { kind, slot: "first", model: "reviewer/one", message } }
    : { ...resultHeader, status: "Blocked", reason: { kind, slot: "first", model: "reviewer/one", message } })
  expect(calls).toHaveLength(1)
})

test.each(["no-room", "sign-in", "agent"] as const)("does not publish an empty later %s message or lose completed findings", async (kind) => {
  const { runAgent, calls } = scripted([reply([finding]), unreadable("not JSON", "retry-session"), { kind, message: "" }])

  const result = await Effect.runPromise(reviewChange(input, { roomOf: room, runAgent }))

  expectPublished(result, {
    ...resultHeader,
    status: "Incomplete",
    completed: [{ slot: "first", model: "reviewer/one", position: 1, passed: [] }],
    findings: [finding],
    reason: { kind, slot: "second", model: writerModel, message: "Reviewer could not run (" + kind + ")." }
  })
  expect(calls.map(({ reviewer, resumeSession }) => [reviewer.slot, resumeSession])).toEqual([
    ["first", null], ["second", null], ["second", "retry-session"]
  ])
})

test("does not include caller rules in a diff-only review unless supplied", async () => {
  const callerRule = "Report missing cache invalidation."
  const { runAgent, calls } = scripted([reply([]), reply([])])
  const diffOnly: ReviewInputV1 = { ...input, intent: null, reviewers: { default: [firstSlot] } }

  await Effect.runPromise(reviewChange(diffOnly, { roomOf: room, runAgent }))
  await Effect.runPromise(reviewChange({ ...diffOnly, rules: [callerRule] }, { roomOf: room, runAgent }))

  expect(calls).toHaveLength(2)
  const [neutral, withRules] = calls
  expect(neutral.prompt).toContain(input.diff)
  expect(neutral.prompt).not.toContain(callerRule)
  expect(withRules.prompt).toContain(callerRule)
})
