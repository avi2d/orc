import type { Database } from "bun:sqlite"
import { Effect, Schema } from "effect"
import type { RunnerError } from "../../shared/process/index"
import { decoder, type Executor, sql, withExecutorDatabase } from "./database"
import { type AttemptKey, attemptObjectId, type CommandOutcome, type ExecutorCommand, type Launch } from "./identity"

const Question = Schema.Struct({ question: Schema.String, revision: Schema.Int, text: Schema.String, deadline: Schema.NullOr(Schema.Int), words: Schema.NullOr(Schema.String) })
const decodeQuestion = decoder(Schema.NullOr(Question))
const decodeQuestions = decoder(Schema.Array(Question))
const decodeAnswer = decoder(Schema.NullOr(Schema.Struct({ question: Schema.String, revision: Schema.Int, words: Schema.String })))

type OwnerAnswer = { readonly question: string; readonly answer: string; readonly decider: "owner" }

export const openQuestions = (db: Database, id: string, now: number): Effect.Effect<ReadonlyArray<typeof Question.Type>, RunnerError> =>
  sql("read open questions", () => decodeQuestions(db.query("SELECT question, revision, text, deadline, words FROM questions WHERE attempt = ? AND closed = 0 AND (deadline IS NULL OR deadline > ?) AND words IS NULL ORDER BY question").all(id, now)))

export const registerQuestions = (launch: Launch, questions: ReadonlyArray<{ readonly id: string; readonly text: string; readonly deadline: number | null }>): Effect.Effect<void, RunnerError> =>
  withExecutorDatabase(launch.dir, false, (db) => sql("open questions", () => db.transaction(() => {
    const upsert = db.query(`
      INSERT INTO questions (attempt, question, revision, text, deadline) VALUES (?, ?, 1, ?, ?)
      ON CONFLICT (attempt, question) DO UPDATE SET revision = revision + 1, text = excluded.text,
        deadline = excluded.deadline, closed = 0, words = NULL
    `)
    for (const question of questions) upsert.run(launch.id, question.id, question.text, question.deadline)
  }).immediate()))

const openAnswers = (db: Database, id: string): Array<OwnerAnswer> =>
  decodeQuestions(db.query("SELECT question, revision, text, deadline, words FROM questions WHERE attempt = ? AND closed = 0 AND words IS NOT NULL").all(id))
    .flatMap(({ question, words }): Array<OwnerAnswer> => words === null ? [] : [{ question, answer: words, decider: "owner" }])

export const readQuestionAnswers = (launch: Launch): Effect.Effect<Array<OwnerAnswer>, RunnerError> =>
  withExecutorDatabase(launch.dir, false, (db) => sql("read answers", () => openAnswers(db, launch.id)))

export const closeQuestions = (launch: Launch, questions: ReadonlyArray<string>): Effect.Effect<Array<OwnerAnswer>, RunnerError> =>
  withExecutorDatabase(launch.dir, false, (db) => sql("close questions", () => db.transaction(() => {
    const answers = openAnswers(db, launch.id).filter((answer) => questions.includes(answer.question))
    const close = db.query("UPDATE questions SET closed = 1 WHERE attempt = ? AND question = ?")
    for (const id of questions) close.run(launch.id, id)
    return answers
  }).immediate()))

const rejected = (reason: string): CommandOutcome => ({ status: "rejected", reason })

export const recordAnswer = (
  executor: Executor,
  key: AttemptKey,
  answer: Pick<Extract<ExecutorCommand, { kind: "answer-question" }>, "questionId" | "questionRevision" | "words">,
  hasLiveJob: boolean
): Effect.Effect<CommandOutcome, RunnerError> =>
  sql("accept an answer", () => executor.db.transaction((): CommandOutcome => {
    const { db } = executor
    const id = attemptObjectId(key)
    const { questionId, questionRevision, words } = answer
    const previous = decodeAnswer(db.query("SELECT question, revision, words FROM answers WHERE attempt = ? AND action = ?").get(id, key.action))
    const accepted = { status: "confirmed", value: { questionId, questionRevision } } as const
    if (previous !== null) {
      return previous.question === questionId && previous.revision === questionRevision && previous.words === words
        ? accepted
        : rejected("The answer key already names a different answer")
    }
    const current = decodeQuestion(db.query(`
      SELECT question, revision, text, deadline, words FROM questions JOIN attempts ON attempts.id = questions.attempt
      WHERE attempt = ? AND question = ? AND closed = 0 AND attempts.outcome IS NULL AND attempts.action <> ?
    `).get(id, questionId, key.action))
    if (current === null || current.revision !== questionRevision || (current.deadline !== null && current.deadline <= Date.now()) || current.words !== null) {
      return rejected("This attempt no longer waits for that question revision")
    }
    if (!hasLiveJob) return { status: "unknown", reason: "The runner cannot verify a running or paused Pueue job for this answer" }
    db.query("INSERT INTO answers (attempt, action, question, revision, words) VALUES (?, ?, ?, ?, ?)").run(id, key.action, questionId, questionRevision, words)
    db.query("UPDATE questions SET words = ? WHERE attempt = ? AND question = ?").run(words, id, questionId)
    return accepted
  }).immediate())
