import { Clock, Effect, Option, Schema } from "effect"
import type { AdapterResponseV1 } from "../../shared/dispatch-contract/index"
import { type Command, ConversationUnavailable, type ConversationReceipts, NoEffect, type Outcome, type ReceiptIdentity, withReceipt } from "./receipts"

const customType = "orc-dispatch-message"

interface PiSession {
  readonly getSessionId: () => string
  readonly getSessionFile: () => string | undefined
  readonly getEntries: () => ReadonlyArray<unknown>
  readonly getBranch: () => ReadonlyArray<unknown>
}

export interface PiChat {
  readonly session: () => PiSession | undefined
  readonly sendMessage: (message: {
    readonly customType: string
    readonly content: string
    readonly display: true
    readonly details: { readonly orcCommand: string }
  }, options: { readonly triggerTurn: false }) => Promise<void>
}

const ChatInput = Schema.Struct({ sessionId: Schema.NonEmptyString, text: Schema.NonEmptyString })
const decodeInput = Schema.decodeUnknownEffect(ChatInput)

const Entry = Schema.Struct({ id: Schema.NonEmptyString })
const Content = Schema.Union([Schema.String, Schema.Array(Schema.Unknown)])
const Text = Schema.Struct({ type: Schema.Literal("text"), text: Schema.String })
const Turn = Schema.Struct({
  ...Entry.fields,
  type: Schema.Literal("message"),
  message: Schema.Struct({ role: Schema.Literals(["user", "assistant"]), content: Content })
})
const DispatchMessage = Schema.Struct({
  ...Entry.fields,
  type: Schema.Literal("custom_message"),
  customType: Schema.Literal(customType),
  content: Schema.String,
  details: Schema.Struct({ orcCommand: Schema.String })
})
const decodeFragment = Schema.decodeUnknownOption(Text)
const decodeTurn = Schema.decodeUnknownOption(Turn)
const decodeDispatchMessage = Schema.decodeUnknownOption(DispatchMessage)

const textOf = (content: typeof Content.Type): string =>
  typeof content === "string" ? content : content.flatMap((item) => {
    const fragment = decodeFragment(item)
    return Option.isSome(fragment) ? [fragment.value.text] : []
  }).join("")

type ChatMessage = { readonly id: string; readonly role: "user" | "assistant" | "orc"; readonly text: string }

const messages = (entries: ReadonlyArray<unknown>): ReadonlyArray<ChatMessage> => entries.flatMap((entry): ReadonlyArray<ChatMessage> => {
  const turn = decodeTurn(entry)
  if (Option.isSome(turn)) {
    const text = textOf(turn.value.message.content)
    return text === "" ? [] : [{ id: turn.value.id, role: turn.value.message.role, text }]
  }
  const dispatch = decodeDispatchMessage(entry)
  return Option.isSome(dispatch) ? [{ id: dispatch.value.id, role: "orc" as const, text: dispatch.value.content }] : []
})

export type Reading = typeof AdapterResponseV1.Type.observations[number]["reading"]

const accessPi = <A>(op: () => A) => Effect.try({ try: op, catch: () => new ConversationUnavailable() })

export const readChatMessages = (chat: PiChat, sessionId: string): Effect.Effect<Reading> =>
  Effect.gen(function*() {
    const value = yield* accessPi(() => {
      const session = chat.session()
      return session?.getSessionId() === sessionId ? messages(session.getBranch()) : null
    })
    if (value === null) {
      return { status: "unknown", reason: "The requested Pi session is not active" } satisfies Reading
    }
    return { status: "fresh", observedAt: yield* Clock.currentTimeMillis, value } satisfies Reading
  }).pipe(Effect.catchTag("ConversationUnavailable", () => Effect.succeed({ status: "unknown", reason: "Pi did not return its chat messages" } satisfies Reading)))

const readySession = (chat: PiChat, sessionId: string) => {
  const session = chat.session()
  // Pi does not persist custom entries before a user or assistant message.
  return session?.getSessionId() === sessionId && session.getSessionFile() !== undefined &&
    session.getEntries().some((entry) => Option.isSome(decodeTurn(entry))) ? session : undefined
}

const messageKey = ({ key, fingerprint }: ReceiptIdentity) =>
  JSON.stringify([key.homeId, key.taskId, key.attemptId, key.action, fingerprint])

const findMessage = (entries: ReadonlyArray<unknown>, orcCommand: string, text: string): string | null => {
  for (const entry of entries) {
    const message = decodeDispatchMessage(entry)
    if (Option.isSome(message) && message.value.details.orcCommand === orcCommand && message.value.content === text) {
      return message.value.id
    }
  }
  return null
}

const dispatchMessage = (chat: PiChat, sessionId: string, text: string, orcCommand: string, maySend: boolean) =>
  Effect.gen(function*() {
    const beforeSend = <A>(read: () => A) => Effect.try({
      try: read,
      catch: () => maySend ? new NoEffect({ reason: "Could not read the Pi session." }) : new ConversationUnavailable()
    })
    const session = yield* beforeSend(() => readySession(chat, sessionId))
    if (session === undefined) {
      return yield* maySend ? new NoEffect({ reason: "The requested Pi session is not active or cannot save messages yet." }) : new ConversationUnavailable()
    }
    const existing = yield* beforeSend(() => findMessage(session.getEntries(), orcCommand, text))
    if (existing !== null) {
      return { sessionId, messageId: existing }
    }
    if (!maySend) {
      return yield* new ConversationUnavailable()
    }
    const missingMessage = yield* Effect.tryPromise({
      try: () => chat.sendMessage({ customType, content: text, display: true, details: { orcCommand } }, { triggerTurn: false }),
      catch: () => new NoEffect({ reason: "Pi rejected the chat message." })
    }).pipe(Effect.match({ onFailure: (error) => error, onSuccess: () => new ConversationUnavailable() }))
    const messageId = yield* accessPi(() => findMessage(session.getEntries(), orcCommand, text))
    if (messageId !== null) {
      return { sessionId, messageId }
    }
    // Pi can accept a message without appending it until the current turn ends.
    return yield* missingMessage
  })

export const sendChatMessage = (chat: PiChat, receipts: ConversationReceipts, command: Extract<Command, { readonly kind: "execute" }>): Effect.Effect<Outcome> =>
  Effect.gen(function*() {
    const { sessionId, text } = yield* decodeInput(command.input, { onExcessProperty: "error" })
    return yield* withReceipt(receipts, command, [command.operation, sessionId, text], (maySend, identity) =>
      dispatchMessage(chat, sessionId, text, messageKey(identity), maySend))
  }).pipe(Effect.catchTag("SchemaError", () =>
    Effect.succeed({ status: "rejected", reason: "Expected a Pi session ID and message text" } satisfies Outcome)))
