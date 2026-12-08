import { expect, test } from "bun:test"
import { Effect, Schema } from "effect"
import { type AdapterRequestV1, type AdapterResponseV1, AttemptV1, decodeAdapterRequest, decodeAdapterResponse, QuestionV1, TaskV1 } from "../../packages/run/src/shared/dispatch-contract/index"

const commandKey = {
  schema: "orc.command-key.v1",
  homeId: "dispatch-west",
  taskId: "orc-42",
  attemptId: "attempt-3",
  action: "answer-question-7-revision-2"
} as const

const answer = {
  kind: "answer-question",
  key: commandKey,
  questionId: "question-7",
  questionRevision: 2,
  words: "Use the existing branch."
} as const

const observedAt = 1_797_000_000_000

const numericProbe = {
  objectId: "314",
  read: (id: string) => {
    const queue = new Map([[314, { state: 1, updated: observedAt / 1000 }]])
    const job = queue.get(Number(id))
    return job === undefined ? null : { state: job.state === 1 ? "queued" : "running", at: job.updated * 1000 }
  }
}

const namedProbe = {
  objectId: "jobs/dispatch-west/attempt-3",
  read: (id: string) => {
    const tasks = new Map([["jobs/dispatch-west/attempt-3", { pending: true, changedAt: new Date(observedAt) }]])
    const job = tasks.get(id)
    return job === undefined ? null : { state: job.pending ? "queued" : "running", at: job.changedAt.getTime() }
  }
}

const requestFor = (objectId: string) => ({
  schema: "orc.adapter.request.v1",
  queries: [{ kind: "attempt", objectId }],
  commands: [answer]
} satisfies typeof AdapterRequestV1.Type)

const responseForProbe = (
  probe: typeof numericProbe,
  request: typeof AdapterRequestV1.Type
) => ({
  schema: "orc.adapter.response.v1",
  observations: request.queries.map((query) => {
    const job = probe.read(query.objectId)
    return {
      schema: "orc.observation.v1",
      ...query,
      reading: job === null
        ? { status: "unknown", reason: "No job found" }
        : { status: "stale", observedAt: job.at, value: job.state }
    }
  }),
  results: request.commands.map((command) => ({
    key: command.key,
    outcome: { status: "unsupported", reason: "Read-only probe" }
  }))
} satisfies typeof AdapterResponseV1.Type)

for (const probe of [numericProbe, namedProbe]) {
  test(probe.objectId + " does not report an old queue reading as running or an unsupported answer as delivered", async () => {
    const request = await Effect.runPromise(decodeAdapterRequest(JSON.stringify(requestFor(probe.objectId))))
    expect(request.commands).toEqual([answer])
    const response = responseForProbe(probe, request)

    expect(await Effect.runPromise(decodeAdapterResponse(JSON.stringify(response)))).toEqual({
      schema: "orc.adapter.response.v1",
      observations: [{
        schema: "orc.observation.v1",
        kind: "attempt",
        objectId: probe.objectId,
        reading: { status: "stale", observedAt, value: "queued" }
      }],
      results: [{ key: commandKey, outcome: { status: "unsupported", reason: "Read-only probe" } }]
    })
  })
}

test("does not write any commands from an incompatible request or with an unversioned answer", async () => {
  const valid = requestFor(numericProbe.objectId)
  const writes: Array<typeof AdapterRequestV1.Type> = []
  const ingest = (message: unknown) => Effect.runPromise(Effect.flatMap(
    decodeAdapterRequest(JSON.stringify(message)),
    (request) => Effect.sync(() => writes.push(request))
  ))

  await ingest(valid)
  await expect(ingest({ ...valid, schema: "orc.adapter.request.v2" })).rejects.toThrow()
  await expect(ingest({ ...valid, commands: [answer, { ...answer, questionRevision: undefined }] })).rejects.toThrow()
  expect(writes).toEqual([valid])
})

test("does not write any observations from an incompatible response or a response with a future observation", async () => {
  const valid = responseForProbe(numericProbe, requestFor(numericProbe.objectId))
  const futureObservation = { schema: "orc.observation.v2", kind: "attempt", objectId: "314", reading: { status: "unknown", reason: "Offline" } }
  const writes: Array<typeof AdapterResponseV1.Type> = []
  const ingest = (message: unknown) => Effect.runPromise(Effect.flatMap(
    decodeAdapterResponse(JSON.stringify(message)),
    (response) => Effect.sync(() => writes.push(response))
  ))

  await ingest(valid)
  await expect(ingest({ ...valid, schema: "orc.adapter.response.v2" })).rejects.toThrow()
  await expect(ingest({ ...valid, observations: [...valid.observations, futureObservation] })).rejects.toThrow()
  expect(writes).toEqual([valid])
})

test("rejects a task assignment without an attempt, a queue confirmation without a job, and an answer with no words", () => {
  const ref = { homeId: "dispatch-west", taskId: "orc-42" }
  const task = {
    schema: "orc.task.v1", ...ref, revision: 1, project: "orc", title: "Check the branch", body: "",
    priority: null, dependsOn: [], state: { kind: "assigned", attemptId: "attempt-3" }
  }
  const attempt = {
    schema: "orc.attempt.v1", ...ref, attemptId: "attempt-3", revision: 1, runnerId: "runner-west",
    state: { kind: "queued", queueId: "314" }
  }
  const question = {
    schema: "orc.question.v1", ...ref, attemptId: "attempt-3", questionId: "question-7", questionRevision: 2,
    text: "Which branch?", state: { kind: "answered", words: "Use the existing branch." }
  }

  expect(Schema.decodeUnknownSync(TaskV1)(task)).toEqual(task)
  expect(Schema.decodeUnknownSync(AttemptV1)(attempt)).toEqual(attempt)
  expect(Schema.decodeUnknownSync(QuestionV1)(question)).toEqual(question)

  expect(() => Schema.decodeUnknownSync(TaskV1)({ ...task, state: { kind: "assigned" } })).toThrow()
  expect(() => Schema.decodeUnknownSync(AttemptV1)({ ...attempt, state: { kind: "queued" } })).toThrow()
  expect(() => Schema.decodeUnknownSync(QuestionV1)({ ...question, state: { kind: "answered" } })).toThrow()
})
