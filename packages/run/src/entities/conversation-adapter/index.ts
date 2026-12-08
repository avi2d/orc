import { Effect, type FileSystem, type Schema } from "effect"
import type { ChildProcessSpawner } from "effect/process"
import { type AdapterRequestV1, type AdapterResponseV1, decodeAdapterRequest } from "../../shared/dispatch-contract/index"
import { type AskAssistant, askVersionedQuestion } from "./assistant"
import { type PiChat, type Reading, readChatMessages, sendChatMessage } from "./chat"
import { askPiAssistant } from "./pi-assistant"
import { type Command, type ConversationReceipts, NoEffect, type Outcome } from "./receipts"

export type { PiChat } from "./chat"
export { askPiAssistant, type AskModel, type DeciderRequest, DeciderUnheard } from "./pi-assistant"
export { ConversationUnavailable, type ConversationReceipts, type ReceiptIdentity } from "./receipts"

type Request = typeof AdapterRequestV1.Type
type Response = typeof AdapterResponseV1.Type

interface ConversationPorts<R> {
  readonly receipts: ConversationReceipts
  readonly ask?: AskAssistant<R>
  readonly chat?: PiChat
}

const runCommand = <R>({ receipts, ask, chat }: ConversationPorts<R>, command: Command): Effect.Effect<Outcome, never, R> => {
  if (command.kind === "execute") {
    if (command.operation === "ask-assistant" && ask !== undefined) {
      return askVersionedQuestion(ask, receipts, command)
    }
    if (command.operation === "send-chat-message" && chat !== undefined) {
      return sendChatMessage(chat, receipts, command)
    }
  }
  return Effect.succeed({ status: "unsupported", reason: "No conversation transport for this command" })
}

const readQueries = (chat: PiChat | undefined, queries: Request["queries"]) =>
  Effect.gen(function*() {
    const sessions = new Set(queries.filter(({ kind }) => kind === "chat-messages").map(({ objectId }) => objectId))
    const readings = new Map(chat === undefined ? [] : yield* Effect.forEach(sessions, (session) =>
      readChatMessages(chat, session).pipe(Effect.map((reading) => [session, reading] as const))))
    const unsupported = { status: "unsupported", reason: "No conversation transport for this query" } satisfies Reading
    return queries.map((query) => ({
      schema: "orc.observation.v1" as const, ...query, reading: query.kind === "chat-messages" ? readings.get(query.objectId) ?? unsupported : unsupported
    }))
  })

export const makeConversationAdapter = <R = never>(ports: ConversationPorts<R>) => (message: unknown): Effect.Effect<Response, Schema.SchemaError, R> =>
  Effect.gen(function*() {
    const request = yield* decodeAdapterRequest(message)
    const observations = yield* readQueries(ports.chat, request.queries)
    const results = yield* Effect.forEach(request.commands, (command) =>
      runCommand(ports, command).pipe(Effect.map((outcome) => ({ key: command.key, outcome }))))
    return { schema: "orc.adapter.response.v1", observations, results } satisfies Response
  })

export const makePiAssistant = (home: string, timeoutMillis: number): AskAssistant<FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner> => {
  const ask = askPiAssistant(home, timeoutMillis)
  return (request) => ask(request).pipe(Effect.mapError(({ failure }) => {
    switch (failure.kind) {
      case "config":
        return new NoEffect({ reason: "Could not read the Orc config." })
      case "missing-model":
        return new NoEffect({ reason: "The Orc config has no models.decider." })
      case "exit":
        return new NoEffect({ reason: `Pi exited with code ${failure.exitCode} without a usable reply.` })
      case "timeout":
        return new NoEffect({ reason: "Pi timed out before returning a usable reply." })
      case "platform":
        return new NoEffect({ reason: "Could not start Pi or read its output." })
    }
  }))
}
