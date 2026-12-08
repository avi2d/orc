import { expect, test } from "bun:test"
import { Effect, Result, type Schema } from "effect"
import { type AdapterRequestV1, type AdapterResponseV1, decodeTask, decodeAttempt, decodeQuestion, decodeAdapterRequest, decodeAdapterResponse } from "../../packages/run/src/shared/dispatch-contract/index"

const rejected = async (effect: Effect.Effect<unknown, Schema.SchemaError>): Promise<boolean> =>
  Result.isFailure(await Effect.runPromise(Effect.result(effect)))

const decoded = (effect: Effect.Effect<unknown, Schema.SchemaError>): Promise<unknown> => Effect.runPromise(effect)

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
  test(probe.objectId + " does not alter opaque object IDs, stale readings, or unsupported results during decoding", async () => {
    const request = await Effect.runPromise(decodeAdapterRequest(JSON.stringify(requestFor(probe.objectId))))
    expect(request.commands).toEqual([answer])
    const response = responseForProbe(probe, request)

    expect(await decoded(decodeAdapterResponse(JSON.stringify(response)))).toEqual({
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
  const ingest = (message: unknown) => Effect.flatMap(
    decodeAdapterRequest(JSON.stringify(message)),
    (request) => Effect.sync(() => writes.push(request)
  ))

  await Effect.runPromise(ingest(valid))
  expect(await rejected(ingest({ ...valid, schema: "orc.adapter.request.v2" }))).toBe(true)
  expect(await rejected(ingest({ ...valid, commands: [answer, { ...answer, questionRevision: undefined }] }))).toBe(true)
  expect(writes).toEqual([valid])
})

test("does not write any observations from an incompatible response or a response with a future observation", async () => {
  const valid = responseForProbe(numericProbe, requestFor(numericProbe.objectId))
  const futureObservation = { schema: "orc.observation.v2", kind: "attempt", objectId: "314", reading: { status: "unknown", reason: "Offline" } }
  const writes: Array<typeof AdapterResponseV1.Type> = []
  const ingest = (message: unknown) => Effect.flatMap(
    decodeAdapterResponse(JSON.stringify(message)),
    (response) => Effect.sync(() => writes.push(response)
  ))

  await Effect.runPromise(ingest(valid))
  expect(await rejected(ingest({ ...valid, schema: "orc.adapter.response.v2" }))).toBe(true)
  expect(await rejected(ingest({ ...valid, observations: [...valid.observations, futureObservation] }))).toBe(true)
  expect(writes).toEqual([valid])
})

test("rejects a task assignment without an attempt, a queue confirmation without a job, and an answer with no words", async () => {
  const ref = { homeId: "dispatch-west", taskId: "orc-42" }
  const task = {
    schema: "orc.task.v1", ...ref, revision: 1, project: "orc", title: "Check the branch", body: "",
    kind: "ship", machine: null, internal: false, parent: null, split: null, created: observedAt, hold: null,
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

  expect(await decoded(decodeTask(task))).toEqual(task)
  expect(await decoded(decodeAttempt(attempt))).toEqual(attempt)
  expect(await decoded(decodeQuestion(question))).toEqual(question)

  expect(await rejected(decodeTask({ ...task, state: { kind: "assigned" } }))).toBe(true)
  expect(await rejected(decodeAttempt({ ...attempt, state: { kind: "queued" } }))).toBe(true)
  expect(await rejected(decodeQuestion({ ...question, state: { kind: "answered" } }))).toBe(true)
})

const taskRecord = {
  schema: "orc.task.v1", homeId: "dispatch-west", taskId: "orc-42", revision: 1,
  project: "orc", title: "Check the branch", body: "", kind: "ship", machine: "runner-west", internal: true,
  parent: { homeId: "dispatch-west", taskId: "orc-41" },
  split: { by: "intake", reason: "Separate the adapter contract" },
  created: observedAt,
  hold: {
    reason: "Wait for approval", until: null, at: observedAt, repeat: false,
    questions: [{ questionId: "question-7", questionRevision: 2 }]
  },
  priority: 1, dependsOn: [{ homeId: "dispatch-west", taskId: "orc-40" }], state: { kind: "waiting" }
}

const attemptRecord = {
  schema: "orc.attempt.v1", homeId: "dispatch-west", taskId: "orc-42", attemptId: "attempt-3",
  revision: 1, runnerId: "runner-west", state: { kind: "queued", queueId: "314" }
}

const questionRecord = {
  schema: "orc.question.v1", homeId: "dispatch-west", taskId: "orc-42", attemptId: null,
  questionId: "question-7", questionRevision: 2, text: "Which branch?", state: { kind: "open" }
}

const strictRecordTest = (
  name: string,
  decode: (input: unknown) => Effect.Effect<unknown, Schema.SchemaError>,
  record: { readonly schema: string; readonly state: object }
) => {
  test(name + " decoding rejects future versions and fields instead of silently dropping them", async () => {
    expect(await decoded(decode(record))).toEqual(record)
    expect(await rejected(decode({ ...record, schema: "orc." + name + ".v2" }))).toBe(true)
    expect(await rejected(decode({ ...record, future: true }))).toBe(true)
    expect(await rejected(decode({ ...record, state: { ...record.state, future: true } }))).toBe(true)
  })
}

strictRecordTest("task", decodeTask, taskRecord)
strictRecordTest("attempt", decodeAttempt, attemptRecord)
strictRecordTest("question", decodeQuestion, questionRecord)

test("task decoding does not discard routing, hierarchy, creation, or hold metadata", async () => {
  for (const kind of ["ship", "scout", "task", "parent", "decision"]) {
    const task = { ...taskRecord, kind }
    expect(await decoded(decodeTask(task))).toEqual(task)
  }
  for (const by of ["intake", "run"]) {
    const task = { ...taskRecord, split: { ...taskRecord.split, by } }
    expect(await decoded(decodeTask(task))).toEqual(task)
  }
  for (const field of ["parent", "split", "hold"] as const) {
    expect(await rejected(decodeTask({
      ...taskRecord, [field]: { ...taskRecord[field], future: true }
    }))).toBe(true)
  }
  expect(await rejected(decodeTask({
    ...taskRecord, dependsOn: [{ homeId: "dispatch-west", taskId: "orc-40", future: true }]
  }))).toBe(true)
  expect(await rejected(decodeTask({
    ...taskRecord, hold: { ...taskRecord.hold, questions: [{ questionId: "question-7", questionRevision: 2, future: true }] }
  }))).toBe(true)
})

test("decision tasks decode waiting and closed but reject assignment while runnable kinds retain assignment", async () => {
  const assignment = { kind: "assigned", attemptId: "attempt-3" }
  expect(await rejected(decodeTask({ ...taskRecord, kind: "decision", state: assignment }))).toBe(true)
  for (const state of [{ kind: "waiting" }, { kind: "closed", outcome: "done", reason: "Answered" }]) {
    const task = { ...taskRecord, kind: "decision", state, hold: null }
    expect(await decoded(decodeTask(task))).toEqual(task)
  }
  for (const kind of ["ship", "scout", "task", "parent"]) {
    const task = { ...taskRecord, kind, hold: null, state: assignment }
    expect(await decoded(decodeTask(task))).toEqual(task)
  }
})

test("task-level answers and chat posts retain null command attempts without allowing attempt records to omit identity", async () => {
  const key = { ...commandKey, attemptId: null }
  const commands = [
    { ...answer, key },
    { kind: "execute", key: { ...key, action: "chat-post-closed" }, operation: "chat-post", input: { text: "Task closed" } }
  ]
  const request = { schema: "orc.adapter.request.v1", queries: [], commands }
  expect(await decoded(decodeAdapterRequest(JSON.stringify(request)))).toEqual(request)
  const response = {
    schema: "orc.adapter.response.v1", observations: [],
    results: commands.map((command) => ({ key: command.key, outcome: { status: "confirmed", value: null } }))
  }
  expect(await decoded(decodeAdapterResponse(JSON.stringify(response)))).toEqual(response)
  expect(await rejected(decodeAttempt({ ...attemptRecord, attemptId: null }))).toBe(true)
  expect(await rejected(decodeTask({ ...taskRecord, state: { kind: "assigned", attemptId: null } }))).toBe(true)
})

for (const status of ["fresh", "stale"]) {
  test(status + " readings reject missing timestamps instead of implying an observation time", async () => {
    const observation = {
      schema: "orc.observation.v1", kind: "attempt", objectId: "314", reading: { status, observedAt, value: "queued" }
    }
    const response = { schema: "orc.adapter.response.v1", observations: [observation], results: [] }
    expect(await decoded(decodeAdapterResponse(JSON.stringify(response)))).toEqual(response)
    const invalid = { ...response, observations: [{ ...observation, reading: { status, value: "queued" } }] }
    expect(await rejected(decodeAdapterResponse(JSON.stringify(invalid)))).toBe(true)
  })
}
