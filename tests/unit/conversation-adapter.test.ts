import { expect, test } from "bun:test"
import { Effect, Schema } from "effect"
import {
  ConversationUnavailable,
  type ConversationReceipts,
  makeConversationAdapter,
  type PiChat,
  type ReceiptIdentity
} from "../../packages/run/src/entities/conversation-adapter/index"
import { type AdapterRequestV1, decodeAdapterResponse, decodeQuestion, decodeTask } from "../../packages/run/src/shared/dispatch-contract/index"
import { answerQuestion } from "../../packages/run/src/shared/dispatch-rules/index"

type Request = typeof AdapterRequestV1.Type
type Command = Request["commands"][number]
type StoredReceipt = Parameters<ConversationReceipts["confirm"]>[1]

const key = { schema: "orc.command-key.v1", homeId: "home-a", taskId: "orc-12", attemptId: "attempt-1", action: "ask-choose-1" } as const
const question = {
  schema: "orc.question.v1", homeId: key.homeId, taskId: key.taskId, attemptId: key.attemptId,
  questionId: "choose", questionRevision: 1, text: "Which option?", state: { kind: "open" }
}
const askCommand = {
  kind: "execute", operation: "ask-assistant", key,
  input: { question, policy: "Reply with just the option.", prompt: "Which option?" }
} satisfies Command
const chatCommand = {
  kind: "execute", operation: "send-chat-message", key: { ...key, action: "post-ready" },
  input: { sessionId: "session-1", text: "Ready for review." }
} satisfies Command

const request = (commands: Request["commands"] = [], queries: Request["queries"] = []): string =>
  JSON.stringify({ schema: "orc.adapter.request.v1", commands, queries } satisfies Request)

const receiptFixture = (loseFirstConfirmation = false) => {
  const entries = new Map<string, { readonly fingerprint: string; readonly value?: StoredReceipt }>()
  const idOf = ({ key }: ReceiptIdentity) => JSON.stringify([key.homeId, key.taskId, key.attemptId, key.action])
  let calls = 0
  const receipts: ConversationReceipts = {
    claim: (identity) => Effect.sync(() => {
      calls++
      const id = idOf(identity)
      const previous = entries.get(id)
      if (previous === undefined) {
        entries.set(id, { fingerprint: identity.fingerprint })
        return { kind: "claimed" }
      }
      if (previous.fingerprint !== identity.fingerprint) return { kind: "conflict" }
      return previous.value === undefined ? { kind: "pending" } : { kind: "confirmed", value: previous.value }
    }),
    confirm: (identity, value) =>
      Effect.sync(() => entries.set(idOf(identity), { fingerprint: identity.fingerprint, value })).pipe(
        Effect.andThen(() => {
          if (!loseFirstConfirmation) return Effect.void
          loseFirstConfirmation = false
          return Effect.fail(new ConversationUnavailable())
        })
      )
  }
  return { receipts, calls: () => calls }
}

test("does not call either transport or claim a receipt for empty, unsupported, or undecodable work", async () => {
  const fixture = receiptFixture()
  const unexpected = (): never => { throw new Error("called without work") }
  const handle = makeConversationAdapter({
    receipts: fixture.receipts,
    ask: unexpected,
    chat: { session: unexpected, sendMessage: unexpected }
  })
  expect(await Effect.runPromise(handle(request()))).toEqual({ schema: "orc.adapter.response.v1", results: [], observations: [] })
  const unsupported = await Effect.runPromise(handle(request([{ ...askCommand, operation: "start-attempt" }], [{ kind: "quota", objectId: "main" }])))
  expect(unsupported.results[0]?.outcome.status).toBe("unsupported")
  expect(unsupported.observations[0]?.reading.status).toBe("unsupported")
  await expect(Effect.runPromise(handle(request([askCommand]).replace("orc.adapter.request.v1", "orc.adapter.request.v2")))).rejects.toThrow()
  expect(fixture.calls()).toBe(0)
})

const ConfirmedReply = Schema.Struct({
  status: Schema.Literal("confirmed"),
  value: Schema.Struct({ questionId: Schema.String, questionRevision: Schema.Int, reply: Schema.String })
})
const decodeConfirmedReply = Schema.decodeUnknownSync(ConfirmedReply)

test("a lost acknowledgment does not ask Pi twice or release the hold for a replacement question", async () => {
  const { receipts } = receiptFixture(true)
  let asks = 0
  const handle = () => makeConversationAdapter({
    receipts,
    ask: () => Effect.sync(() => { asks++; return "Option A" })
  })
  const batch = request([askCommand])
  expect((await Effect.runPromise(handle()(batch))).results[0]?.outcome.status).toBe("unknown")
  const replacement = await Effect.runPromise(decodeQuestion({ ...question, questionRevision: 2 }))
  const sameKeyOnReplacement = { ...askCommand, input: { ...askCommand.input, question: replacement } }
  expect((await Effect.runPromise(handle()(request([sameKeyOnReplacement])))).results[0]?.outcome.status).toBe("rejected")
  const replay = await Effect.runPromise(handle()(batch))
  expect(replay.results).toEqual([{ key, outcome: { status: "confirmed", value: { questionId: "choose", questionRevision: 1, reply: "Option A" } } }])
  expect(await Effect.runPromise(decodeAdapterResponse(JSON.stringify(replay)))).toEqual(replay)
  expect(asks).toBe(1)

  const held = await Effect.runPromise(decodeTask({
    schema: "orc.task.v1", homeId: key.homeId, taskId: key.taskId, revision: 2,
    kind: "ship", project: "orc", title: "Choose an option", body: "", machine: null,
    internal: false, parent: null, split: null, created: 1, priority: 0, dependsOn: [],
    hold: { reason: "Waiting for a choice", at: 1, until: null, repeat: false, questions: [{ questionId: "choose", questionRevision: 2 }] },
    state: { kind: "assigned", attemptId: key.attemptId }
  }))
  const { value: { questionId, questionRevision, reply } } = decodeConfirmedReply(replay.results[0]?.outcome)
  expect(answerQuestion(held, held.revision, replacement, {
    kind: "answer-question", key: { ...key, action: "answer-choose-1" }, questionId, questionRevision, words: reply
  }, null)).toEqual({ kind: "refused", reason: "question-changed" })
})

test("does not ask the assistant again when no reply can be confirmed", async () => {
  const { receipts } = receiptFixture()
  let asks = 0
  const handle = makeConversationAdapter({
    receipts,
    ask: () => Effect.suspend(() => {
      asks++
      return Effect.fail(new ConversationUnavailable())
    })
  })
  const { results } = await Effect.runPromise(handle(request([askCommand, askCommand])))
  expect(results.map(({ outcome }) => outcome.status)).toEqual(["unknown", "unknown"])
  expect(asks).toBe(1)
})

test("does not send a withdrawn question or a question from another attempt to the assistant", async () => {
  const fixture = receiptFixture()
  const handle = makeConversationAdapter({ receipts: fixture.receipts, ask: () => { throw new Error("called for an ineligible question") } })
  const withdrawn = { ...askCommand, input: { ...askCommand.input, question: { ...question, state: { kind: "withdrawn", reason: "Replaced" } } } }
  const wrongAttempt = { ...askCommand, key: { ...key, attemptId: "another-attempt" } }
  const { results } = await Effect.runPromise(handle(request([withdrawn, wrongAttempt])))
  expect(results.map(({ outcome }) => outcome.status)).toEqual(["rejected", "rejected"])
  expect(fixture.calls()).toBe(0)
})

test("does not send a second chat message after Pi appended the first without an acknowledgment", async () => {
  const user = { type: "message", id: "user-1", message: { role: "user", content: [{ type: "text", text: "What happened?" }] } }
  const entries: Array<unknown> = [user]
  const triggeredTurns: Array<boolean> = []
  let reads = 0
  const chat: PiChat = {
    session: () => {
      reads++
      return { getSessionId: () => "session-1", getSessionFile: () => "/session.jsonl", getEntries: () => entries, getBranch: () => entries }
    },
    sendMessage: (message, options) => {
      triggeredTurns.push(options.triggerTurn)
      entries.push({ type: "custom_message", id: "orc-1", ...message })
      throw new Error("Pi appended the message but the connection was lost")
    }
  }
  const { receipts } = receiptFixture()
  const first = await Effect.runPromise(makeConversationAdapter({ receipts, chat })(request([chatCommand])))
  expect(first.results[0]?.outcome.status).toBe("unknown")
  const handle = makeConversationAdapter({ receipts, chat })
  const retry = await Effect.runPromise(handle(request([chatCommand])))
  expect(retry.results).toEqual([{ key: chatCommand.key, outcome: { status: "confirmed", value: { sessionId: "session-1", messageId: "orc-1" } } }])
  const readsBeforeQuery = reads
  const query = { kind: "chat-messages", objectId: "session-1" }
  const { observations } = await Effect.runPromise(handle(request([], [query, query])))
  expect(observations.map(({ reading }) => reading)).toEqual(Array.from({ length: 2 }, () => ({
    status: "fresh", observedAt: expect.any(Number),
    value: [{ id: "user-1", role: "user", text: "What happened?" }, { id: "orc-1", role: "orc", text: "Ready for review." }]
  })))
  expect(reads - readsBeforeQuery).toBe(1)
  expect(triggeredTurns).toEqual([false])
})

test("does not confirm a chat message against another session or claim work that Pi cannot persist yet", async () => {
  const fixture = receiptFixture()
  const handle = makeConversationAdapter({
    receipts: fixture.receipts,
    chat: {
      session: () => ({ getSessionId: () => "session-1", getSessionFile: () => "/session.jsonl", getEntries: () => [], getBranch: () => [] }),
      sendMessage: () => { throw new Error("called before a durable chat existed") }
    }
  })
  const query = { kind: "chat-messages", objectId: "another-session" }
  const response = await Effect.runPromise(handle(request([chatCommand], [query])))
  expect(response.observations[0]?.reading.status).toBe("unknown")
  expect(response.results[0]?.outcome.status).toBe("unknown")
  expect(fixture.calls()).toBe(0)
})
