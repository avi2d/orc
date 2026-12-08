import type { Database } from "bun:sqlite"
import { Equal, Result, Schema } from "effect"
import { CommandKeyV1, CommandResultV1, CommandV1 } from "../../shared/dispatch-contract/index"
import { decoderOf, refuse, requireHome, sqlite, type StoreResult } from "./result"
import { type QuestionRecord, settleQuestion, taskRecords } from "./records"

type Command = typeof CommandV1.Type
type CommandKey = typeof CommandKeyV1.Type
type CommandResult = typeof CommandResultV1.Type
type AnswerCommand = Extract<Command, { kind: "answer-question" }>
type ExecuteCommand = Extract<Command, { kind: "execute" }>
type CommandRow = { record: string; result: string | null }
type CommandEntry = { readonly command: Command; readonly result: CommandResult | null }

const commandOf = decoderOf(CommandV1)
const readCommand = decoderOf(Schema.fromJsonString(CommandV1))
const readResult = decoderOf(Schema.fromJsonString(CommandResultV1))

export interface CommandReads {
  readonly getCommand: (key: CommandKey) => StoreResult<CommandEntry | null>
  readonly listPendingCommands: () => StoreResult<ReadonlyArray<Command>>
  readonly listUncertainCommands: () => StoreResult<ReadonlyArray<CommandEntry>>
}

export interface CommandWrites {
  readonly enqueueCommand: (input: ExecuteCommand) => StoreResult<void>
  readonly beginCommandDelivery: (key: CommandKey) => StoreResult<boolean>
  readonly acceptAnswer: (input: AnswerCommand, delivery: "local" | "adapter") => StoreResult<QuestionRecord>
}

const idOf = (key: CommandKey): string => JSON.stringify([key.taskId, key.attemptId, key.action])

const readEntry = (row: CommandRow): StoreResult<CommandEntry> =>
  Result.gen(function*() {
    const command = yield* readCommand(row.record)
    const result = row.result === null ? null : yield* readResult(row.result)
    return { command, result }
  })

const selectCommand = (db: Database, homeId: string, key: CommandKey): StoreResult<CommandRow | null> =>
  Result.flatMap(requireHome(homeId, key), () =>
    sqlite(() => db.query<CommandRow, [string]>("SELECT record, result FROM commands WHERE command_id = ?").get(idOf(key))))

export const commandRecords = (db: Database, homeId: string): CommandReads => ({
  getCommand: (key) =>
    Result.flatMap(selectCommand(db, homeId, key), (row) => row === null ? Result.succeed(null) : readEntry(row)),
  listPendingCommands: () =>
    Result.flatMap(
      sqlite(() =>
        db.query<Pick<CommandRow, "record">, []>("SELECT record FROM commands WHERE result IS NULL ORDER BY command_id").all()
      ),
      (rows) => Result.all(rows.map(({ record }) => readCommand(record)))
    ),
  listUncertainCommands: () =>
    Result.flatMap(
      sqlite(() =>
        db.query<CommandRow, []>(`
          SELECT record, result FROM commands WHERE result ->> '$.outcome.status' = 'unknown' ORDER BY command_id
        `).all()
      ),
      (rows) => Result.all(rows.map(readEntry))
    )
})

const sameCommandExists = (db: Database, homeId: string, command: Command): StoreResult<boolean> =>
  Result.gen(function*() {
    const row = yield* selectCommand(db, homeId, command.key)
    if (row === null) return false
    const stored = yield* readCommand(row.record)
    if (!Equal.equals(stored, command)) {
      return yield* refuse("Command key already identifies a different action: " + command.key.action)
    }
    return true
  })

const insertCommand = (db: Database, command: Command, result: CommandResult | null): StoreResult<void> =>
  Result.map(
    sqlite(() =>
      db.query("INSERT INTO commands (command_id, record, result) VALUES (?, ?, ?)")
        .run(idOf(command.key), JSON.stringify(command), result === null ? null : JSON.stringify(result))
    ),
    () => undefined
  )

export const recordResult = (db: Database, homeId: string, result: CommandResult): StoreResult<void> =>
  Result.gen(function*() {
    const row = yield* selectCommand(db, homeId, result.key)
    if (row === null) return yield* refuse("Result has no matching command: " + result.key.action)
    const previous = row.result === null ? null : yield* readResult(row.result)
    if (previous !== null && previous.outcome.status !== "unknown") return
    yield* sqlite(() =>
      db.query("UPDATE commands SET result = ? WHERE command_id = ?").run(JSON.stringify(result), idOf(result.key))
    )
  })

export const commandWrites = (db: Database, homeId: string, requireTransaction: () => StoreResult<void>): CommandWrites => ({
  enqueueCommand: (input) =>
    Result.gen(function*() {
      yield* requireTransaction()
      const command = yield* commandOf(input)
      if (command.kind !== "execute") return yield* refuse("Use acceptAnswer to record an answer command")
      if (!(yield* sameCommandExists(db, homeId, command))) yield* insertCommand(db, command, null)
    }),
  beginCommandDelivery: (key) =>
    Result.gen(function*() {
      yield* requireTransaction()
      yield* requireHome(homeId, key)
      const result = {
        key,
        outcome: { status: "unknown", reason: "Delivery has not been confirmed" }
      } satisfies CommandResult
      const { changes } = yield* sqlite(() =>
        db.query("UPDATE commands SET result = ? WHERE command_id = ? AND result IS NULL")
          .run(JSON.stringify(result), idOf(key))
      )
      return changes === 1
    }),
  acceptAnswer: (input, delivery) =>
    Result.gen(function*() {
      yield* requireTransaction()
      const command = yield* commandOf(input)
      if (command.kind !== "answer-question") return yield* refuse("Not an answer command")
      const ref = {
        homeId: command.key.homeId, taskId: command.key.taskId,
        questionId: command.questionId, questionRevision: command.questionRevision
      }
      if (yield* sameCommandExists(db, homeId, command)) {
        const question = yield* taskRecords(db, homeId).getQuestion(ref)
        if (question?.state.kind === "answered") return question
        return yield* refuse("Accepted command has no stored answer: " + command.key.action)
      }
      const answer = yield* settleQuestion(db, homeId, ref, { kind: "answered", words: command.words }, command.key.attemptId)
      yield* insertCommand(
        db, command, delivery === "local" ? { key: command.key, outcome: { status: "confirmed", value: null } } : null
      )
      return answer
    })
})
