import { createHash } from "node:crypto"
import { Effect, Schema } from "effect"
import type { AdapterRequestV1, AdapterResponseV1 } from "../../shared/dispatch-contract/index"

export type Command = typeof AdapterRequestV1.Type.commands[number]
export type Outcome = typeof AdapterResponseV1.Type.results[number]["outcome"]

export class ConversationUnavailable extends Schema.TaggedError<ConversationUnavailable>()("ConversationUnavailable", {}) {}

export class NoEffect extends Schema.TaggedError<NoEffect>()("NoEffect", { reason: Schema.NonEmptyString }) {}

export interface ReceiptIdentity {
  readonly key: Command["key"]
  readonly fingerprint: string
}

type Claim =
  | { readonly kind: "claimed" }
  | { readonly kind: "pending" }
  | { readonly kind: "conflict" }
  | { readonly kind: "confirmed"; readonly value: Schema.Json }

export interface ConversationReceipts {
  // The claim must survive process exit before it grants the first transport call.
  readonly claim: (identity: ReceiptIdentity) => Effect.Effect<Claim, ConversationUnavailable>
  readonly confirm: (identity: ReceiptIdentity, value: Schema.Json) => Effect.Effect<void, ConversationUnavailable>
  // Only an unconfirmed claim is released, so the next claim for the key returns `claimed`.
  readonly release: (identity: ReceiptIdentity) => Effect.Effect<void, ConversationUnavailable>
}

type Recoverable<R> = (maySend: boolean, identity: ReceiptIdentity) => Effect.Effect<Schema.Json, ConversationUnavailable | NoEffect, R>

export const withReceipt = <R>(receipts: ConversationReceipts, command: Command, content: ReadonlyArray<string | number>, transport: Recoverable<R>): Effect.Effect<Outcome, never, R> =>
  Effect.gen(function*() {
    const fingerprint = createHash("sha256").update(JSON.stringify(content)).digest("hex")
    const identity: ReceiptIdentity = { key: command.key, fingerprint }
    const receipt = yield* receipts.claim(identity)
    switch (receipt.kind) {
      case "conflict":
        return { status: "rejected", reason: "The command key is bound to different input" } satisfies Outcome
      case "confirmed":
        return { status: "confirmed", value: receipt.value } satisfies Outcome
      case "claimed":
      case "pending":
        return yield* transport(receipt.kind === "claimed", identity).pipe(
          Effect.tap((value) => receipts.confirm(identity, value)),
          Effect.map((value): Outcome => ({ status: "confirmed", value })),
          Effect.catchTag("NoEffect", ({ reason }) => Effect.as(receipts.release(identity), {
            status: "unknown", reason: reason + " Retry with the same command key."
          } satisfies Outcome)))
    }
  }).pipe(Effect.catchTag("ConversationUnavailable", () => Effect.succeed({ status: "unknown", reason: "No confirmed result for this command" } satisfies Outcome)))
