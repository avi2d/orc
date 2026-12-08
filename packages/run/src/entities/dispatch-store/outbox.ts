import type { Database } from "bun:sqlite"
import { Equal, Schema } from "effect"
import { CommandKeyV1, CommandResultV1, CommandV1 } from "../../shared/dispatch-contract/index"
import { type QuestionRecord, requireHome, settleQuestion, strictFields, taskRecords } from "./records"
import { DispatchStoreError } from "./schema"

export type Command = typeof CommandV1.Type
export type CommandKey = typeof CommandKeyV1.Type
type CommandResult = typeof CommandResultV1.Type
type AnswerCommand = Extract<Command, { kind: "answer-question" }>
type ExecuteCommand = Extract<Command, { kind: "execute" }>
type CommandRow = { record: string; result: string | null }

const commandOf = Schema.decodeUnknownSync(CommandV1, strictFields)
const readCommand = Schema.decodeUnknownSync(Schema.fromJsonString(CommandV1), strictFields)
const readResult = Schema.decodeUnknownSync(Schema.fromJsonString(CommandResultV1), strictFields)

const idOf = (key: CommandKey): string => JSON.stringify([key.taskId, key.attemptId, key.action])
const readEntry = (row: CommandRow) => ({
  command: readCommand(row.record),
  result: row.result === null ? null : readResult(row.result)
})

const selectCommand = (db: Database, homeId: string, key: CommandKey): CommandRow | null => {
  requireHome(homeId, key)
  return db.query<CommandRow, [string]>("SELECT record, result FROM commands WHERE command_id = ?").get(idOf(key))
}

export const commandRecords = (db: Database, homeId: string) => ({
  getCommand: (key: CommandKey) => {
    const row = selectCommand(db, homeId, key)
    return row === null ? null : readEntry(row)
  },
  listPendingCommands: (): ReadonlyArray<Command> =>
    db.query<Pick<CommandRow, "record">, []>("SELECT record FROM commands WHERE result IS NULL ORDER BY command_id")
      .all().map(({ record }) => readCommand(record)),
  listUncertainCommands: () =>
    db.query<CommandRow, []>(`
      SELECT record, result FROM commands WHERE result ->> '$.outcome.status' = 'unknown' ORDER BY command_id
    `).all().map(readEntry)
})

const sameCommandExists = (db: Database, homeId: string, command: Command): boolean => {
  const row = selectCommand(db, homeId, command.key)
  if (row === null) return false
  if (!Equal.equals(readCommand(row.record), command)) {
    throw new DispatchStoreError({ message: "Command key already identifies a different action: " + command.key.action })
  }
  return true
}

const insertCommand = (db: Database, command: Command, result: CommandResult | null): void => {
  db.query("INSERT INTO commands (command_id, record, result) VALUES (?, ?, ?)")
    .run(idOf(command.key), JSON.stringify(command), result === null ? null : JSON.stringify(result))
}

export const recordResult = (db: Database, homeId: string, result: CommandResult): void => {
  const row = selectCommand(db, homeId, result.key)
  if (row === null) throw new DispatchStoreError({ message: "Result has no matching command: " + result.key.action })
  const previous = row.result === null ? null : readResult(row.result)
  if (previous !== null && previous.outcome.status !== "unknown") return
  db.query("UPDATE commands SET result = ? WHERE command_id = ?").run(JSON.stringify(result), idOf(result.key))
}

export const commandWrites = (db: Database, homeId: string, requireTransaction: () => void) => ({
  enqueueCommand: (input: ExecuteCommand): void => {
    requireTransaction()
    const command = commandOf(input)
    if (command.kind !== "execute") throw new DispatchStoreError({ message: "Use acceptAnswer to record an answer command" })
    if (!sameCommandExists(db, homeId, command)) insertCommand(db, command, null)
  },
  beginCommandDelivery: (key: CommandKey): boolean => {
    requireTransaction()
    requireHome(homeId, key)
    const result = {
      key,
      outcome: { status: "unknown", reason: "Delivery has not been confirmed" }
    } satisfies CommandResult
    return db.query("UPDATE commands SET result = ? WHERE command_id = ? AND result IS NULL")
      .run(JSON.stringify(result), idOf(key)).changes === 1
  },
  acceptAnswer: (input: AnswerCommand, delivery: "local" | "adapter"): QuestionRecord => {
    requireTransaction()
    const command = commandOf(input)
    if (command.kind !== "answer-question") throw new DispatchStoreError({ message: "Not an answer command" })
    const ref = {
      homeId: command.key.homeId, taskId: command.key.taskId,
      questionId: command.questionId, questionRevision: command.questionRevision
    }
    if (sameCommandExists(db, homeId, command)) {
      const question = taskRecords(db, homeId).getQuestion(ref)
      if (question?.state.kind === "answered") return question
      throw new DispatchStoreError({ message: "Accepted command has no stored answer: " + command.key.action })
    }
    const answer = settleQuestion(db, homeId, ref, { kind: "answered", words: command.words }, command.key.attemptId)
    insertCommand(db, command, delivery === "local" ? { key: command.key, outcome: { status: "confirmed", value: null } } : null)
    return answer
  }
})
