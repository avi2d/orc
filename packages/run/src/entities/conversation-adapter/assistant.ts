import { Effect, Schema } from "effect"
import { decodeQuestion } from "../../shared/dispatch-contract/index"
import type { DeciderRequest } from "./pi-assistant"
import { type Command, ConversationUnavailable, type ConversationReceipts, NoEffect, type Outcome, withReceipt } from "./receipts"

const AssistantInput = Schema.Struct({ question: Schema.Unknown, policy: Schema.NonEmptyString, prompt: Schema.NonEmptyString })
const decodeInput = Schema.decodeUnknownEffect(AssistantInput)

export type AskAssistant<R> = (input: DeciderRequest) => Effect.Effect<string, NoEffect, R>

export const askVersionedQuestion = <R>(ask: AskAssistant<R>, receipts: ConversationReceipts, command: Extract<Command, { readonly kind: "execute" }>): Effect.Effect<Outcome, never, R> =>
  Effect.gen(function*() {
    const { question: raw, policy, prompt } = yield* decodeInput(command.input, { onExcessProperty: "error" })
    const question = yield* decodeQuestion(raw)
    const { homeId, taskId, attemptId, questionId, questionRevision } = question
    if (command.key.homeId !== homeId || command.key.taskId !== taskId || command.key.attemptId !== attemptId || question.state.kind !== "open") {
      return { status: "rejected", reason: "Expected an open question for the command's home, task, and attempt" } satisfies Outcome
    }
    return yield* withReceipt(receipts, command, [command.operation, questionId, questionRevision, question.text, policy, prompt], (maySend) =>
      maySend
        ? ask({ policy, prompt }).pipe(Effect.flatMap((reply) => reply.trim() === ""
          ? Effect.fail(new NoEffect({ reason: "Pi returned an empty reply." }))
          : Effect.succeed({ questionId, questionRevision, reply })))
        : Effect.fail(new ConversationUnavailable()))
  }).pipe(Effect.catchTag("SchemaError", () => Effect.succeed({ status: "rejected", reason: "Expected a v1 question, policy, and prompt" } satisfies Outcome)))
