import { expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BunServices } from "@effect/platform-bun"
import { Effect, Exit, Layer, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import {
  ConversationUnavailable,
  type ConversationReceipts,
  makeConversationAdapter,
  makePiAssistant,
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

type Confirmation = "kept" | "stored-then-lost" | "lost"

const receiptFixture = (confirmation: Confirmation = "kept") => {
  let firstConfirmation = confirmation
  const entries = new Map<string, { readonly fingerprint: string; readonly value?: StoredReceipt }>()
  const idOf = (identity: ReceiptIdentity) => JSON.stringify([identity.key.homeId, identity.key.taskId, identity.key.attemptId, identity.key.action])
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
    confirm: (identity, value) => Effect.suspend(() => {
      const outcome = firstConfirmation
      firstConfirmation = "kept"
      if (outcome !== "lost") entries.set(idOf(identity), { fingerprint: identity.fingerprint, value })
      return outcome === "kept" ? Effect.void : Effect.fail(new ConversationUnavailable())
    }),
    release: (identity) => Effect.sync(() => {
      if (entries.get(idOf(identity))?.value === undefined) entries.delete(idOf(identity))
    })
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
  expect(Exit.isFailure(await Effect.runPromiseExit(handle(request([askCommand]).replace("orc.adapter.request.v1", "orc.adapter.request.v2"))))).toBe(true)
  expect(fixture.calls()).toBe(0)
})

const ConfirmedReply = Schema.Struct({
  status: Schema.Literal("confirmed"),
  value: Schema.Struct({ questionId: Schema.String, questionRevision: Schema.Int, reply: Schema.String })
})
const decodeConfirmedReply = Schema.decodeUnknownSync(ConfirmedReply)

test("a lost acknowledgment does not ask Pi twice or release the hold for a replacement question", async () => {
  const { receipts } = receiptFixture("stored-then-lost")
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

test("does not ask the assistant again when its reply was produced but never stored", async () => {
  const { receipts } = receiptFixture("lost")
  let asks = 0
  const handle = makeConversationAdapter({
    receipts,
    ask: () => Effect.sync(() => {
      asks++
      return "Option A"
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

test("does not send a second chat message after Pi appended the first and its confirmation was lost", async () => {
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
      return Promise.resolve()
    }
  }
  const { receipts } = receiptFixture("lost")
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

test("does not send a chat message before Pi can persist it or read messages from another session", async () => {
  const { receipts } = receiptFixture()
  let sends = 0
  const handle = makeConversationAdapter({
    receipts,
    chat: {
      session: () => ({ getSessionId: () => "session-1", getSessionFile: () => "/session.jsonl", getEntries: () => [], getBranch: () => [] }),
      sendMessage: () => {
        sends++
        return Promise.resolve()
      }
    }
  })
  const query = { kind: "chat-messages", objectId: "another-session" }
  const response = await Effect.runPromise(handle(request([chatCommand], [query])))
  expect(response.observations[0]?.reading.status).toBe("unknown")
  expect(response.results[0]?.outcome.status).toBe("unknown")
  expect(sends).toBe(0)
})

const deciderConfig = JSON.stringify({ providers: [], models: { decider: "anthropic/decider-model" } })

const piReplacedBy = (argv: readonly [string, ...Array<string>]) =>
  Layer.effect(ChildProcessSpawner.ChildProcessSpawner, Effect.gen(function*() {
    const real = yield* ChildProcessSpawner.ChildProcessSpawner
    return ChildProcessSpawner.make((command) => {
      if (ChildProcess.isStandardCommand(command) && command.command === "pi") {
        const [program, ...args] = argv
        return real.spawn(ChildProcess.make(program, args))
      }
      return real.spawn(command)
    })
  })).pipe(Layer.provide(BunServices.layer))

const unproductiveAsks = [
  { name: "an unreadable Orc config", config: "{", pi: ["sh", "-c", "echo 'Option A'"], reason: "Could not read the Orc config." },
  {
    name: "a config without models.decider", config: JSON.stringify({ providers: [] }), pi: ["sh", "-c", "echo 'Option A'"],
    reason: "The Orc config has no models.decider."
  },
  { name: "Pi failing to start", config: deciderConfig, pi: ["orc-test-missing-pi-binary"], reason: "Could not start Pi or read its output." },
  {
    name: "Pi exiting with private stderr and no reply", config: deciderConfig, pi: ["sh", "-c", "echo 'AUTH=test-only-secret; Which option?' >&2; exit 3"],
    reason: "Pi exited with code 3 without a usable reply."
  },
  { name: "Pi timing out", config: deciderConfig, pi: ["sleep", "5"], reason: "Pi timed out before returning a usable reply." },
  { name: "an empty reply", config: deciderConfig, pi: ["sh", "-c", "printf '\\n'"], reason: "Pi returned an empty reply." }
] satisfies ReadonlyArray<{ readonly name: string; readonly reason: string; readonly config: string; readonly pi: readonly [string, ...Array<string>] }>

for (const { name, config, pi, reason } of unproductiveAsks) {
  test(`does not leak private details or leave the ask stuck at unknown after ${name}`, async () => {
    const home = await mkdtemp(join(tmpdir(), "orc-conversation-adapter-"))
    try {
      await writeFile(join(home, "config.json"), config)
      const { receipts } = receiptFixture()
      const failed = await Effect.runPromise(makeConversationAdapter({ receipts, ask: makePiAssistant(home, 500) })(request([askCommand])).pipe(
        Effect.provide(Layer.merge(BunServices.layer, piReplacedBy(pi)))
      ))
      expect(failed.results[0]?.outcome).toEqual({ status: "unknown", reason: reason + " Retry with the same command key." })
      const retry = await Effect.runPromise(makeConversationAdapter({ receipts, ask: () => Effect.succeed("Option A") })(request([askCommand])))
      expect(retry.results[0]?.outcome).toEqual({ status: "confirmed", value: { questionId: "choose", questionRevision: 1, reply: "Option A" } })
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
}

const chatFixture = (send: (entries: Array<unknown>, message: Parameters<PiChat["sendMessage"]>[0], attempt: number) => Promise<void>) => {
  const user = { type: "message", id: "user-1", message: { role: "user", content: "What happened?" } }
  const entries: Array<unknown> = [user]
  let active = "session-1"
  let sends = 0
  const chat: PiChat = {
    session: () => ({ getSessionId: () => active, getSessionFile: () => "/session.jsonl", getEntries: () => entries, getBranch: () => entries }),
    sendMessage: (message) => send(entries, message, ++sends)
  }
  return { chat, entries, sends: () => sends, activate: (sessionId: string) => { active = sessionId } }
}

const append = (entries: Array<unknown>, message: Parameters<PiChat["sendMessage"]>[0]) => {
  entries.push({ type: "custom_message", id: "orc-" + entries.length, ...message })
}

test("does not hide a confirmed chat send after a lost acknowledgment and session change", async () => {
  const fixture = chatFixture((entries, message) => {
    append(entries, message)
    return Promise.resolve()
  })
  const { receipts } = receiptFixture("stored-then-lost")
  const handle = makeConversationAdapter({ receipts, chat: fixture.chat })
  const batch = request([chatCommand])
  expect((await Effect.runPromise(handle(batch))).results[0]?.outcome.status).toBe("unknown")
  fixture.activate("session-2")
  expect((await Effect.runPromise(handle(batch))).results[0]?.outcome).toEqual({
    status: "confirmed", value: { sessionId: "session-1", messageId: "orc-1" }
  })
  expect(fixture.sends()).toBe(1)
})

const chatAdapter = (send: Parameters<typeof chatFixture>[0]) => {
  const fixture = chatFixture(send)
  const { receipts } = receiptFixture()
  return { fixture, handle: makeConversationAdapter({ receipts, chat: fixture.chat }) }
}

const expectChatRetryConfirmed = async (handle: ReturnType<typeof chatAdapter>["handle"]) => {
  const retry = await Effect.runPromise(handle(request([chatCommand])))
  expect(retry.results[0]?.outcome).toEqual({ status: "confirmed", value: { sessionId: "session-1", messageId: "orc-1" } })
}

const sentMessages = (entries: ReadonlyArray<unknown>) => entries.filter((entry) => typeof entry === "object" && entry !== null && "customType" in entry)

test("does not leave a chat message stuck at unknown after Pi rejected its append", async () => {
  const { fixture, handle } = chatAdapter((entries, message, attempt) => {
    if (attempt === 1) return Promise.reject(new Error("ENOSPC: the session file could not be written"))
    append(entries, message)
    return Promise.resolve()
  })
  expect((await Effect.runPromise(handle(request([chatCommand])))).results[0]?.outcome.status).toBe("unknown")
  await expectChatRetryConfirmed(handle)
  expect(sentMessages(fixture.entries)).toHaveLength(1)
})

test("does not leave a chat message stuck at unknown when the session changed after the claim", async () => {
  const fixture = chatFixture((entries, message) => {
    append(entries, message)
    return Promise.resolve()
  })
  const store = receiptFixture()
  let switched = false
  const receipts: ConversationReceipts = {
    ...store.receipts,
    claim: (identity) => store.receipts.claim(identity).pipe(Effect.tap(() => Effect.sync(() => {
      if (!switched) fixture.activate("session-2")
      switched = true
    })))
  }
  const handle = makeConversationAdapter({ receipts, chat: fixture.chat })
  expect((await Effect.runPromise(handle(request([chatCommand])))).results[0]?.outcome.status).toBe("unknown")
  expect(fixture.sends()).toBe(0)
  fixture.activate("session-1")
  await expectChatRetryConfirmed(handle)
  expect(fixture.sends()).toBe(1)
})

test("does not send again while Pi holds an accepted message during a model turn", async () => {
  const deferred: Array<Parameters<PiChat["sendMessage"]>[0]> = []
  const { fixture, handle } = chatAdapter((_entries, message) => {
    deferred.push(message)
    return Promise.resolve()
  })
  expect((await Effect.runPromise(handle(request([chatCommand])))).results[0]?.outcome.status).toBe("unknown")
  expect((await Effect.runPromise(handle(request([chatCommand])))).results[0]?.outcome.status).toBe("unknown")
  for (const message of deferred.splice(0)) append(fixture.entries, message)
  const settled = await Effect.runPromise(handle(request([chatCommand])))
  expect(settled.results[0]?.outcome).toEqual({ status: "confirmed", value: { sessionId: "session-1", messageId: "orc-1" } })
  expect(fixture.sends()).toBe(1)
})
