import { Clock, Duration, Effect, type FileSystem, Option, Result, Schema } from "effect"
import type { ChildProcessSpawner } from "effect/process"
import { type ExecutorCommand, type CommandOutcome, type AttemptKey, decodeQueueInput, openExecutor } from "../../entities/executor/index"
import { type AdapterRequestV1, type AdapterResponseV1, decodeAdapterRequest, decodeAdapterResponse } from "../../shared/dispatch-contract/index"
import { TaskId } from "../../shared/lib/index"
import { capture, type Command, RunnerError } from "../../shared/process/index"
import { answerQuestion, enqueue, readAttempt, refreshAttempts } from "./executor-queue"

type Request = typeof AdapterRequestV1.Type
type Response = typeof AdapterResponseV1.Type

const response = (observations: Response["observations"], results: Response["results"]): Response =>
  ({ schema: "orc.adapter.response.v1", observations, results })

const unsupported = (reason: string) => ({ status: "unsupported", reason } as const)
const unknown = (reason: string) => ({ status: "unknown", reason } as const)
const rejected = (reason: string) => ({ status: "rejected", reason } as const)

const decodeTaskId = Schema.decodeUnknownEffect(TaskId.check(Schema.isPattern(/^(?!.*\.\.).+$/)))

const prepare = Effect.fnUntraced(function*(command: ExecutorCommand) {
  const { key } = command
  const { attemptId } = key
  if (attemptId === null) return { kind: "invalid", key, outcome: rejected("An executor command needs an attempt ID") } as const
  const attemptKey: AttemptKey = { ...key, attemptId }
  if (command.kind === "answer-question") return { kind: "answer", key: attemptKey, command } as const
  if (command.operation !== "enqueue") return { kind: "invalid", key, outcome: unsupported("The executor does not support " + command.operation) } as const
  const decoded = yield* Effect.result(Effect.gen(function*() {
    yield* decodeTaskId(key.taskId)
    return yield* decodeQueueInput(command.input, { onExcessProperty: "error" })
  }))
  if (Result.isFailure(decoded)) return { kind: "invalid", key, outcome: rejected("Invalid executor enqueue key or input") } as const
  return { kind: "enqueue", key: attemptKey, input: decoded.success } as const
})

const observation = (query: Request["queries"][number], reading: Response["observations"][number]["reading"]): Response["observations"][number] =>
  ({ schema: "orc.observation.v1", ...query, reading })

export const serveExecutor = (text: string, self: Command, dir: string): Effect.Effect<Response, RunnerError, FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function*() {
    const request = yield* decodeAdapterRequest(text)
    const commands = yield* Effect.forEach(request.commands, prepare)
    if (commands.length === 0 && request.queries.length === 0) return response([], [])
    return yield* openExecutor(dir, (executor) => Effect.gen(function*() {
      const now = yield* Clock.currentTimeMillis
      const hasQueueWork = commands.length > 0 || request.queries.some((query) => query.kind === "attempt")
      const tasks = hasQueueWork ? yield* refreshAttempts(executor, now) : null
      const observations = yield* Effect.forEach(request.queries, (query) => query.kind === "attempt"
        ? Effect.map(readAttempt(executor, query.objectId, tasks, now), (reading) => observation(query, reading))
        : Effect.succeed(observation(query, unsupported("The executor does not support " + query.kind))))
      const results = yield* Effect.forEach(commands, (command) => Effect.gen(function*() {
        const outcome: CommandOutcome = command.kind === "invalid" ? command.outcome
          : command.kind === "answer" ? yield* answerQuestion(executor, command.key, command.command, tasks)
          : yield* enqueue(executor, self, command.key, command.input)
        return { key: command.key, outcome }
      }))
      return response(observations, results)
    }))
  }).pipe(Effect.catchTag("SchemaError", () => Effect.fail(new RunnerError({ detail: "Invalid executor adapter request" }))))

const keyOf = ({ homeId, taskId, attemptId, action }: ExecutorCommand["key"]): string =>
  JSON.stringify([homeId, taskId, attemptId, action])

const queryOf = ({ kind, objectId }: Request["queries"][number]): string => JSON.stringify([kind, objectId])

const matchingResponse = (request: Request, reply: Response): boolean =>
  request.commands.length === reply.results.length && request.queries.length === reply.observations.length &&
  request.commands.every((command, index) => {
    return keyOf(command.key) === keyOf(reply.results[index].key)
  }) && request.queries.every((query, index) => {
    return queryOf(query) === queryOf(reply.observations[index])
  })

export const exchangeExecutor = (reach: Command, request: Request): Effect.Effect<Response, never, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function*() {
    if (request.queries.length === 0 && request.commands.length === 0) return response([], [])
    const exchange = capture([...reach, "runner", "queue"], JSON.stringify(request)).pipe(
      Effect.flatMap((reply) => reply.exitCode === 0 ? decodeAdapterResponse(reply.stdout) : Effect.succeed(null)),
      Effect.timeout(Duration.seconds(30)),
      Effect.option
    )
    const reply = Option.getOrNull(yield* exchange)
    if (reply !== null && matchingResponse(request, reply)) return reply
    const outcome = unknown("The executor did not return a matching response")
    return response(
      request.queries.map((query) => observation(query, outcome)),
      request.commands.map(({ key }) => ({ key, outcome }))
    )
  })
