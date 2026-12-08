import { Console, Duration, Effect, FileSystem, Schema } from "effect"
import { readJsonFileIfPresent, writeWhole } from "../../shared/config/index"
import { OrcRunError } from "../../shared/lib/index"
import { closeQuestions, executorForRun, type Launch, readQuestionAnswers, registerQuestions } from "../executor/index"
import { findingContext, OpenQuestion, QuestionAnswer, type QuestionContext } from "./question"

export const askingFileName = "asking.json"
export const answersFileName = "answers.json"
export const correctionsFileName = "corrections.json"

export const Asking = Schema.Struct({
  asked: Schema.String,
  until: Schema.String,
  questions: Schema.Array(OpenQuestion)
})

const RelayedAnswers = Schema.Array(QuestionAnswer)

export const AnswersFile = Schema.Struct({ asking: Schema.String, answers: RelayedAnswers })

export const CorrectionsFile = Schema.Struct({ corrections: RelayedAnswers })

interface AskedAt {
  readonly question: string
  readonly asked: string
}

export interface WaitResult {
  readonly asked: string | null
  readonly answers: ReadonlyArray<QuestionAnswer>
  readonly askedAt: ReadonlyArray<AskedAt>
}

const defaultAnswerWaitSeconds = 30 * 60

const pollMillis = 250

export const answerWaitFromEnv = (value: string | undefined): Effect.Effect<number, OrcRunError> => {
  const text = (value ?? "").trim()
  if (text === "") {
    return Effect.succeed(defaultAnswerWaitSeconds)
  }
  return /^(0|[1-9]\d*)$/.test(text)
    ? Effect.succeed(Number(text))
    : Effect.fail(new OrcRunError({ message: "orc: ORC_ANSWER_WAIT_SECONDS is " + text + ", which is not a whole number of seconds" }))
}

export const isBlockingQuestion = (question: { readonly blocks?: boolean | undefined }): boolean =>
  question.blocks !== false

export const hasBlockingQuestion = (asking: { readonly questions: ReadonlyArray<{ readonly blocks?: boolean | undefined }> }): boolean =>
  asking.questions.some(isBlockingQuestion)

type WaitingQuestion = { readonly id: string; readonly description: string } & Pick<OpenQuestion, "owner" | "asks"> & QuestionContext

const dropAnswersFor = (relayed: string, missing: ReadonlyArray<Pick<WaitingQuestion, "id">>, asked: string): Effect.Effect<void, never, FileSystem.FileSystem> =>
  readJsonFileIfPresent(relayed, AnswersFile).pipe(
    Effect.flatMap((stored) => {
      if (stored === null || stored.asking !== asked) {
        return Effect.void
      }
      const kept = stored.answers.filter((entry) => !missing.some((finding) => finding.id === entry.question))
      return kept.length === stored.answers.length
        ? Effect.void
        : writeWhole(relayed, JSON.stringify({ asking: asked, answers: kept })).pipe(Effect.asVoid)
    }),
    Effect.catchTag("ConfigError", () => Effect.succeed(undefined))
  )

const readRelayed = (file: string, asked: string): Effect.Effect<ReadonlyArray<QuestionAnswer>, never, FileSystem.FileSystem> =>
  readJsonFileIfPresent(file, AnswersFile).pipe(
    Effect.map((relayed) => relayed === null || relayed.asking !== asked ? [] : relayed.answers),
    Effect.catchTag("ConfigError", () => Effect.succeed([]))
  )

const openExecutorQuestions = (executor: Launch, fresh: ReadonlyArray<OpenQuestion>, deadline: number): Effect.Effect<boolean> =>
  registerQuestions(executor, fresh.map(({ id, text }) => ({ id, text, deadline }))).pipe(
    Effect.as(true),
    Effect.catchTag("RunnerError", (error) => Console.error(error.detail).pipe(Effect.as(false)))
  )

const settleAsking = (
  fs: FileSystem.FileSystem,
  files: { readonly asking: string; readonly relayed: string },
  missing: ReadonlyArray<WaitingQuestion>,
  window: { readonly asked: string; readonly until: string }
): Effect.Effect<void, never, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const { asking, relayed } = files
    const { asked, until } = window
    const remaining = (yield* readJsonFileIfPresent(asking, Asking).pipe(Effect.catchTag("ConfigError", () => Effect.succeed(null))))?.questions.filter((question) => !missing.some((finding) => finding.id === question.id)) ?? []
    if (remaining.length === 0) {
      yield* fs.remove(asking, { force: true }).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(undefined)))
      yield* fs.remove(relayed, { force: true }).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(undefined)))
      return
    }
    yield* writeWhole(asking, JSON.stringify({ asked, until: remaining.some(isBlockingQuestion) ? until : asked, questions: remaining }))
  })

export const waitForAnswers = (runDir: string, waitSeconds: number, waiter: string) =>
  (missing: ReadonlyArray<WaitingQuestion>): Effect.Effect<WaitResult, never, FileSystem.FileSystem> =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const asking = runDir + "/" + askingFileName
      const relayed = runDir + "/" + answersFileName
      if (waitSeconds === 0) {
        return { asked: null, answers: [], askedAt: [] }
      }
      const now = new Date().toISOString()
      const previous = yield* readJsonFileIfPresent(asking, Asking).pipe(Effect.catchTag("ConfigError", () => Effect.succeed(null)))
      const executor = executorForRun(runDir)
      if (executor === null) yield* dropAnswersFor(relayed, missing, previous?.asked ?? now)
      const asked = previous?.asked ?? now
      const deadline = Date.now() + waitSeconds * 1000
      const until = new Date(deadline).toISOString()
      const fresh: ReadonlyArray<OpenQuestion> = missing.map((finding) => ({
        ...findingContext(waiter, finding.id, finding.description),
        ...(finding.subject === undefined ? {} : { subject: finding.subject }),
        ...(finding.options === undefined ? {} : { options: finding.options }),
        ...(finding.recommendation === undefined ? {} : { recommendation: finding.recommendation }),
        id: finding.id,
        text: finding.description,
        ...(finding.asks === undefined ? {} : { asks: finding.asks }),
        blocks: true,
        asked: now,
        ...(finding.owner === undefined ? {} : { owner: finding.owner })
      }))
      const kept = (previous?.questions ?? []).filter((question) => !missing.some((finding) => finding.id === question.id))
      const merged = [...kept, ...fresh]
      if (!(yield* writeWhole(asking, JSON.stringify({ asked, until, questions: merged })))) {
        return { asked: null, answers: [], askedAt: [] }
      }
      if (executor !== null && !(yield* openExecutorQuestions(executor, fresh, deadline))) {
        return { asked: null, answers: [], askedAt: [] }
      }
      yield* Console.log("orc: " + waiter + " waits until " + until + " for the owner's answer to " + missing.map((finding) => finding.id).join(", ") + (executor === null ? ", read from " + relayed : ""))
      const answeredOf = (answers: ReadonlyArray<QuestionAnswer>) => answers.filter((entry) => missing.some((finding) => finding.id === entry.question))
      const readAnswers = executor === null ? readRelayed(relayed, asked)
        : readQuestionAnswers(executor).pipe(Effect.catchTag("RunnerError", () => Effect.succeed([])))
      let answered = answeredOf(yield* readAnswers)
      while (answered.length < missing.length && Date.now() < deadline) {
        yield* Effect.sleep(Duration.millis(Math.min(pollMillis, Math.max(0, deadline - Date.now()))))
        answered = answeredOf(yield* readAnswers)
      }
      if (executor !== null) {
        answered = yield* closeQuestions(executor, missing.map((question) => question.id)).pipe(
          Effect.catchTag("RunnerError", (error) => Console.error(error.detail).pipe(Effect.as(answered)))
        )
      }
      yield* settleAsking(fs, { asking, relayed }, missing, { asked, until })
      return { asked, answers: answered, askedAt: merged.map((question) => ({ question: question.id, asked: question.asked ?? asked })) }
    })
