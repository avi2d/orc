import { Effect, FileSystem, Option, Schema } from "effect"
import type { Decider } from "../../shared/lib/index"
import { closeQuestions, executorForRun, type Launch, readQuestionAnswers, registerQuestions } from "../executor/index"
import { assetPath } from "./asset-path"
import { readJsonFileIfPresent, writeWhole } from "../../shared/config/index"
import { AnswersFile, answersFileName, Asking, AskOption, askingFileName, CorrectionsFile, correctionsFileName, hasBlockingQuestion, isBlockingQuestion, type OpenQuestion, type QuestionAnswer } from "../review-gate/index"
import askExtensionFile from "./orc-ask-extension.ts" with { type: "file" }
import type { AskReply } from "./orc-ask-extension"

const workerQuestionPattern = /^ask-(\d+)$/

export const isWorkerQuestion = (id: string): boolean => workerQuestionPattern.test(id)

const longestAskWaitSeconds = 10 * 60

// TypeScript types a file import of a .ts module as its default export, while Bun hands over the file's path, so orc decodes it as a string.
export const askExtensionSource = Schema.decodeUnknownEffect(Schema.String)(askExtensionFile).pipe(Effect.map(assetPath))

// Bun bundles a module either as code or as an embedded file, so these copy the names orc-ask-extension.ts exports and must stay equal to them.
export const askToolName = "orc_ask"
export const askDirFlag = "orc-ask-dir"
const replySuffix = ".reply.json"
const askSuffix = ".ask.json"

interface WorkerAsk {
  readonly id: string
  readonly stem: string
  readonly question: string
  readonly text: string
  readonly options: ReadonlyArray<AskOption> | undefined
  readonly recommendation: string | undefined
  readonly deadline: number | null
  readonly askedAt: string
  replied: boolean
}

interface AskRunState {
  next: number
  asked: string | null
  timedOut: WorkerAsk | null
  readonly asks: Array<WorkerAsk>
  readonly recorded: Set<string>
  readonly corrected: Map<string, string>
  correctionsSent: number
}

export interface AskSetup {
  readonly runDir: string
  readonly askDir: string
  readonly extensionFile: string
  readonly waitSeconds: number
  readonly state: AskRunState
  readonly priorOpen: ReadonlyArray<OpenQuestion>
  readonly executor: Launch | null
}

const askNumbers = (ids: ReadonlyArray<string>): Array<number> =>
  ids.flatMap((id) => {
    const found = workerQuestionPattern.exec(id)?.[1]
    return found === undefined ? [] : [Number(found)]
  })

export const askSetupFor = (
  runDir: string,
  piSessionDir: string,
  answerWaitSeconds: number,
  answered: ReadonlyArray<QuestionAnswer>,
  priorOpen: ReadonlyArray<OpenQuestion> = []
): AskSetup => ({
  runDir,
  askDir: piSessionDir + "/asks",
  extensionFile: piSessionDir + "/orc-ask.ts",
  waitSeconds: Math.min(answerWaitSeconds, longestAskWaitSeconds),
  state: {
    next: 1 + Math.max(0, ...askNumbers([...answered.map((answer) => answer.question), ...priorOpen.map((question) => question.id)])),
    asked: null,
    timedOut: null,
    asks: [],
    recorded: new Set(),
    corrected: new Map(),
    correctionsSent: 0
  },
  executor: executorForRun(runDir),
  priorOpen: priorOpen.filter((question) => !answered.some((answer) => answer.question === question.id))
})

export type AskedQuestion = OpenQuestion & { readonly asked: string }

const AskArgs = Schema.Struct({
  question: Schema.String,
  context: Schema.optional(Schema.String),
  options: Schema.optional(Schema.Array(AskOption)),
  recommendation: Schema.optional(Schema.String),
  blocks: Schema.Boolean
})

type AskArgs = typeof AskArgs.Type

const decodeAskArgs = Schema.decodeUnknownOption(AskArgs)

const letter = (index: number): string => String.fromCharCode(65 + index)

const optionLine = (option: AskOption, index: number): string =>
  letter(index) + ") " + option.text +
  (option.picture === undefined ? "" : " (picture: " + option.picture + ")") +
  (option.outcome === undefined ? "" : "\n   Leads to: " + option.outcome)

const recommendationLine = (options: ReadonlyArray<AskOption>, recommendation: string): string => {
  const index = options.findIndex((option) => option.text === recommendation)
  return "Recommended: " + (index === -1 ? recommendation : letter(index) + ") " + recommendation)
}

const workerQuestionText = (args: Pick<AskArgs, "question" | "context" | "options" | "recommendation">): string =>
  [
    args.question.trim(),
    ...(args.context === undefined || args.context.trim() === "" ? [] : ["Context: " + args.context.trim()]),
    ...(args.options ?? []).map(optionLine),
    ...(args.recommendation === undefined ? [] : [recommendationLine(args.options ?? [], args.recommendation)])
  ].join("\n")

export const liveAskQuestions = (setup: AskSetup): ReadonlyArray<OpenQuestion> =>
  setup.state.asks.filter((ask) => !ask.replied).map((ask) => ({
    id: ask.id,
    text: ask.text,
    subject: ask.question,
    asked: ask.askedAt,
    blocks: ask.deadline !== null,
    ...(ask.options === undefined ? {} : { options: [...ask.options] }),
    ...(ask.recommendation === undefined ? {} : { recommendation: ask.recommendation })
  }))

export interface WorkerAsks {
  readonly tick: Effect.Effect<void>
  readonly timedOut: () => AskedQuestion | null
}

const writeReply = (setup: AskSetup, ask: WorkerAsk, reply: AskReply): Effect.Effect<boolean, never, FileSystem.FileSystem> =>
  writeWhole(setup.askDir + "/" + ask.stem + replySuffix, JSON.stringify(reply))

const provideFs = <A>(fs: FileSystem.FileSystem, effect: Effect.Effect<A, never, FileSystem.FileSystem>): Effect.Effect<A> =>
  Effect.provideService(effect, FileSystem.FileSystem, fs)

const readAskFile = (fs: FileSystem.FileSystem, setup: AskSetup, stem: string): Effect.Effect<AskArgs | null> =>
  Effect.gen(function*() {
    const text = yield* provideFs(fs, fs.readFileString(setup.askDir + "/" + stem + askSuffix).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(null))))
    if (text === null) {
      return null
    }
    const parsed: unknown = yield* Effect.try((): unknown => JSON.parse(text)).pipe(Effect.catchTag("UnknownError", () => Effect.succeed(null)))
    if (parsed === null) {
      return null
    }
    const decoded = Option.getOrNull(decodeAskArgs(parsed))
    return decoded !== null && decoded.question.trim() !== "" ? decoded : null
  })

const registerNew = (fs: FileSystem.FileSystem, setup: AskSetup): Effect.Effect<boolean> =>
  Effect.gen(function*() {
    const shared = setup.state
    const names = yield* provideFs(fs, fs.readDirectory(setup.askDir).pipe(Effect.catchTag("PlatformError", () => Effect.succeed([] as ReadonlyArray<string>))))
    let added = false
    for (const stem of names.filter((name) => name.endsWith(askSuffix)).map((name) => name.slice(0, -askSuffix.length)).toSorted()) {
      if (shared.asks.some((ask) => ask.stem === stem)) {
        continue
      }
      const decoded = yield* readAskFile(fs, setup, stem)
      if (decoded === null) {
        continue
      }
      const now = new Date().toISOString()
      const ask: WorkerAsk = {
        id: "ask-" + String(shared.next),
        stem,
        question: decoded.question.trim(),
        text: workerQuestionText(decoded),
        options: decoded.options,
        recommendation: decoded.recommendation,
        deadline: decoded.blocks ? Date.parse(now) + setup.waitSeconds * 1000 : null,
        askedAt: now,
        replied: false
      }
      if (setup.executor !== null) {
        const registered = yield* registerQuestions(setup.executor, [ask]).pipe(Effect.as(true), Effect.catchTag("RunnerError", () => Effect.succeed(false)))
        if (!registered) continue
      }
      shared.asks.push(ask)
      shared.next += 1
      added = true
    }
    return added
  })

const writeAsking = (fs: FileSystem.FileSystem, setup: AskSetup): Effect.Effect<boolean> =>
  Effect.gen(function*() {
    const askingFile = setup.runDir + "/" + askingFileName
    const answersFile = setup.runDir + "/" + answersFileName
    const shared = setup.state
    const previous = yield* provideFs(fs, readJsonFileIfPresent(askingFile, Asking).pipe(Effect.catchTag("ConfigError", () => Effect.succeed(null))))
    const asked = shared.asked ?? previous?.asked ?? new Date().toISOString()
    shared.asked = asked
    const open = shared.asks.filter((ask) => !ask.replied)
    const previousQuestions = (previous?.questions ?? []).filter((question) => !shared.asks.some((ask) => ask.id === question.id))
    const questions = [
      ...previousQuestions,
      ...open.map((ask) => ({
        id: ask.id,
        text: ask.text,
        subject: ask.question,
        ...(ask.options === undefined ? {} : { options: [...ask.options] }),
        ...(ask.recommendation === undefined ? {} : { recommendation: ask.recommendation }),
        blocks: ask.deadline !== null,
        asked: ask.askedAt
      }))
    ]
    if (questions.length === 0) {
      yield* provideFs(fs, fs.remove(askingFile, { force: true }).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(undefined))))
      yield* provideFs(fs, fs.remove(answersFile, { force: true }).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(undefined))))
      return true
    }
    const deadlines = open.flatMap((ask) => ask.deadline !== null ? [ask.deadline] : [])
    if (previous !== null && previous.questions.some(isBlockingQuestion)) {
      deadlines.push(Date.parse(previous.until))
    }
    const until = hasBlockingQuestion({ questions })
      ? new Date(deadlines.length > 0 ? Math.max(...deadlines) : Date.parse(asked)).toISOString()
      : asked
    return yield* provideFs(fs, writeWhole(askingFile, JSON.stringify({ asked, until, questions })))
  })

const relayReplies = (fs: FileSystem.FileSystem, setup: AskSetup, asked: string): Effect.Effect<boolean> =>
  Effect.gen(function*() {
    const answersFile = setup.runDir + "/" + answersFileName
    const answers = setup.executor === null
      ? yield* provideFs(fs, readJsonFileIfPresent(answersFile, AnswersFile).pipe(
        Effect.map((relayed) => relayed === null || relayed.asking !== asked ? [] : relayed.answers),
        Effect.catchTag("ConfigError", () => Effect.succeed([]))
      ))
      : yield* readQuestionAnswers(setup.executor).pipe(Effect.catchTag("RunnerError", () => Effect.succeed([])))
    let changed = false
    for (const ask of setup.state.asks) {
      const answer = answers.find((entry) => entry.question === ask.id)
      if (answer === undefined) {
        continue
      }
      if (ask.replied) {
        const known = setup.state.corrected.get(ask.id)
        if (known !== undefined && known !== answer.answer) {
          yield* deliverCorrection(fs, setup, ask.id, ask.question, answer.answer, answer.decider ?? null)
        }
        continue
      }
      if (yield* provideFs(fs, writeReply(setup, ask, { kind: "answer", id: ask.id, question: ask.question, words: answer.answer, decider: answer.decider ?? null }))) {
        ask.replied = true
        setup.state.corrected.set(ask.id, answer.answer)
        changed = true
      }
    }
    return changed
  })

// The worker already acted on the answer it got, so a replaced answer reaches it as a correction after its next tool call rather than as a reply.
const deliverCorrection = (fs: FileSystem.FileSystem, setup: AskSetup, id: string, question: string, words: string, decider: Decider | null): Effect.Effect<void> =>
  Effect.gen(function*() {
    setup.state.correctionsSent += 1
    const stem = "correction-" + id.replace(/[^A-Za-z0-9_-]/g, "_") + "-" + String(setup.state.correctionsSent)
    if (yield* provideFs(fs, writeWhole(setup.askDir + "/" + stem + replySuffix, JSON.stringify({ kind: "correction", id, question, words, decider } satisfies AskReply)))) {
      setup.state.corrected.set(id, words)
    }
  })

const relayCorrections = (fs: FileSystem.FileSystem, setup: AskSetup): Effect.Effect<void> =>
  Effect.gen(function*() {
    const file = yield* provideFs(fs, readJsonFileIfPresent(setup.runDir + "/" + correctionsFileName, CorrectionsFile).pipe(Effect.catchTag("ConfigError", () => Effect.succeed(null))))
    for (const correction of file?.corrections ?? []) {
      if (setup.state.corrected.get(correction.question) === correction.answer) {
        continue
      }
      const ask = setup.state.asks.find((candidate) => candidate.id === correction.question)
      yield* deliverCorrection(fs, setup, correction.question, ask?.question ?? "", correction.answer, correction.decider ?? "owner")
    }
  })

const expireAsks = (fs: FileSystem.FileSystem, setup: AskSetup, observedAt: number): Effect.Effect<boolean> =>
  Effect.gen(function*() {
    const late = setup.state.asks.filter((ask) => !ask.replied && ask.deadline !== null && observedAt >= ask.deadline)
    if (late.length === 0) {
      return false
    }
    let changed = false
    for (const ask of late) {
      if (yield* provideFs(fs, writeReply(setup, ask, { kind: "timeout", id: ask.id }))) {
        ask.replied = true
        changed = true
      }
    }
    if (setup.state.timedOut === null) {
      setup.state.timedOut = late[0]
    }
    return changed
  })

export const openWorkerAsks = (fs: FileSystem.FileSystem, setup: AskSetup): WorkerAsks => ({
  tick: Effect.andThen(serveAsks(fs, setup), setup.executor === null ? relayCorrections(fs, setup) : Effect.void),
  timedOut: () => {
    const timedOut = setup.state.timedOut
    return timedOut === null ? null : {
      id: timedOut.id,
      text: timedOut.text,
      subject: timedOut.question,
      asked: timedOut.askedAt,
      blocks: timedOut.deadline !== null,
      ...(timedOut.options === undefined ? {} : { options: [...timedOut.options] }),
      ...(timedOut.recommendation === undefined ? {} : { recommendation: timedOut.recommendation })
    }
  }
})

const serveAsks = (fs: FileSystem.FileSystem, setup: AskSetup): Effect.Effect<void> =>
  Effect.gen(function*() {
    let changed = yield* registerNew(fs, setup)
    if (setup.state.asks.length === 0) {
      return
    }
    if (changed) {
      yield* writeAsking(fs, setup)
    }
    const asked = setup.state.asked
    if (asked === null) {
      return
    }
    const observedAt = Date.now()
    if (yield* relayReplies(fs, setup, asked)) {
      changed = true
    }
    if (yield* expireAsks(fs, setup, observedAt)) {
      changed = true
    }
    if (changed) {
      if (setup.executor !== null) {
        const replied = setup.state.asks.filter((ask) => ask.replied).map((ask) => ask.id)
        if (replied.length > 0) yield* closeQuestions(setup.executor, replied).pipe(Effect.catchTag("RunnerError", () => Effect.void))
      }
      yield* writeAsking(fs, setup)
    }
  })
