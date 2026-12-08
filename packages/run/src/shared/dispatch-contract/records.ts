import { Schema } from "effect"

export const Id = Schema.String.check(Schema.isPattern(/\S/))
export const Revision = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
export const EpochMilliseconds = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

const TaskRef = Schema.Struct({ homeId: Id, taskId: Id })
const AttemptRef = Schema.Struct({ ...TaskRef.fields, attemptId: Id })
export const QuestionRevision = Schema.Struct({ questionId: Id, questionRevision: Revision })

const TaskFields = Schema.Struct({
  schema: Schema.Literal("orc.task.v1"),
  ...TaskRef.fields,
  revision: Revision,
  project: Id,
  title: Id,
  body: Schema.String,
  machine: Schema.NullOr(Id),
  internal: Schema.Boolean,
  parent: Schema.NullOr(TaskRef),
  split: Schema.NullOr(Schema.Struct({ by: Schema.Literals(["intake", "run"]), reason: Id })),
  created: EpochMilliseconds,
  hold: Schema.NullOr(Schema.Struct({
    reason: Id,
    until: Schema.NullOr(EpochMilliseconds),
    at: Schema.NullOr(EpochMilliseconds),
    repeat: Schema.Boolean,
    questions: Schema.Array(QuestionRevision)
  })),
  priority: Schema.NullOr(Schema.Literals([0, 1, 2, 3, 4])),
  dependsOn: Schema.Array(TaskRef)
})

const UnassignedState = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("waiting") }),
  Schema.Struct({
    kind: Schema.Literal("closed"),
    outcome: Schema.Literals(["done", "failed", "stopped", "dropped", "start-failed"]),
    reason: Schema.String
  })
])

export const TaskV1 = Schema.Union([
  Schema.Struct({
    ...TaskFields.fields,
    kind: Schema.Literals(["ship", "scout", "task", "parent"]),
    state: Schema.Union([UnassignedState, Schema.Struct({ kind: Schema.Literal("assigned"), attemptId: Id })])
  }),
  Schema.Struct({ ...TaskFields.fields, kind: Schema.Literal("decision"), state: UnassignedState })
])

export const AttemptV1 = Schema.Struct({
  schema: Schema.Literal("orc.attempt.v1"),
  ...AttemptRef.fields,
  revision: Revision,
  runnerId: Id,
  state: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("reserved") }),
    Schema.Struct({ kind: Schema.Literal("queued"), queueId: Id }),
    Schema.Struct({ kind: Schema.Literal("running") }),
    Schema.Struct({ kind: Schema.Literal("waiting-for-answer"), ...QuestionRevision.fields }),
    Schema.Struct({
      kind: Schema.Literal("finished"),
      outcome: Schema.Literals(["succeeded", "failed", "stopped"]),
      reason: Schema.String
    })
  ])
})

export const QuestionV1 = Schema.Struct({
  schema: Schema.Literal("orc.question.v1"),
  ...TaskRef.fields,
  attemptId: Schema.NullOr(Id),
  ...QuestionRevision.fields,
  text: Id,
  state: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("open") }),
    Schema.Struct({ kind: Schema.Literal("answered"), words: Id }),
    Schema.Struct({ kind: Schema.Literal("withdrawn"), reason: Id })
  ])
})

export const CommandKeyV1 = Schema.Struct({
  schema: Schema.Literal("orc.command-key.v1"),
  ...TaskRef.fields,
  attemptId: Schema.NullOr(Id),
  action: Id
})
