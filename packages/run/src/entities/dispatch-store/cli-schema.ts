import { Schema } from "effect"
import { AttentionItem, Decision, ItemAnswer } from "../attention/index"
import { AnsweredHold, CiRerun, MergeRecord, Rebase } from "../backlog/index"

const Timestamp = Schema.String
const Claim = Schema.Struct({ beat: Schema.String, machine: Schema.String, account: Schema.String, takenAt: Timestamp })
const Started = Schema.Struct({ at: Timestamp, log: Schema.String })
const AnswerDetails = Schema.Struct({ at: Timestamp, decider: ItemAnswer.fields.decider })
const Parked = Schema.Struct({
  branch: Schema.String,
  origin: Schema.optionalKey(Schema.Struct({
    machine: Schema.String, run: Schema.String, resumeAttempts: Schema.optionalKey(Schema.Literal(1)),
    pr: Schema.optionalKey(Schema.String), reviewerQuota: Schema.optionalKey(Schema.String)
  })),
  at: Schema.optionalKey(Timestamp),
  sentBackAt: Schema.optionalKey(Timestamp)
})

// These are presentation details absent from the adapter contract, not another copy of task state.
export const TaskDisplay = Schema.Struct({
  claim: Schema.optionalKey(Claim),
  started: Schema.optionalKey(Started),
  closedAt: Schema.optionalKey(Timestamp),
  postedAt: Schema.optionalKey(Timestamp),
  landedIn: Schema.optionalKey(Schema.String),
  removedFromPlan: Schema.optionalKey(Schema.Literal(true)),
  pr: Schema.optionalKey(Schema.String),
  report: Schema.optionalKey(Schema.String),
  parked: Schema.optionalKey(Parked),
  holdGeneration: Schema.optionalKey(Schema.Int),
  holdHistory: Schema.optionalKey(Schema.Array(AnsweredHold)),
  merge: Schema.optionalKey(MergeRecord),
  pendingUpdate: Schema.optionalKey(Schema.Struct({ url: Schema.String, head: Schema.String, green: Schema.Array(Schema.String) })),
  retry: Schema.optionalKey(Schema.Struct({ run: Schema.String, at: Timestamp })),
  rebase: Schema.optionalKey(Rebase),
  ciReruns: Schema.optionalKey(Schema.Array(CiRerun)),
  ciSentBack: Schema.optionalKey(Schema.Array(Schema.String)),
  priorPr: Schema.optionalKey(Schema.String),
  releasedHold: Schema.optionalKey(Schema.Struct({
    reason: Schema.String,
    at: Schema.NullOr(Timestamp),
    until: Schema.NullOr(Timestamp),
    repeat: Schema.Boolean
  }))
})
export type TaskDisplay = typeof TaskDisplay.Type

export const QuestionDisplay = Schema.Struct({
  role: Schema.Literals(["parked", "held", "release", "decision"]),
  asked: Timestamp,
  blocks: Schema.optionalKey(Schema.Boolean),
  position: Schema.optionalKey(Schema.Int),
  subject: AttentionItem.fields.subject,
  options: AttentionItem.fields.options,
  recommendation: AttentionItem.fields.recommendation,
  asks: Schema.optionalKey(Schema.String),
  owner: Schema.optionalKey(AttentionItem.fields.owner),
  decision: Schema.optionalKey(Decision),
  answer: Schema.optionalKey(AnswerDetails),
  askedBack: Schema.optionalKey(Schema.Literal(true)),
  relayedTo: Schema.optionalKey(Schema.String),
  correctionQueued: Schema.optionalKey(Schema.Literal(true)),
  overturned: Schema.optionalKey(ItemAnswer)
})
export type QuestionDisplay = typeof QuestionDisplay.Type

export const cliSchema = `
  CREATE TABLE task_display (
    task_id TEXT PRIMARY KEY REFERENCES tasks (task_id),
    record TEXT NOT NULL CHECK (json_valid(record))
  ) STRICT;
  CREATE TABLE question_display (
    task_id TEXT NOT NULL,
    question_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    record TEXT NOT NULL CHECK (json_valid(record)),
    PRIMARY KEY (task_id, question_id, revision),
    FOREIGN KEY (task_id, question_id, revision) REFERENCES questions (task_id, question_id, revision)
  ) STRICT;
  CREATE TABLE inbox_items (
    item_id TEXT PRIMARY KEY,
    revision INTEGER NOT NULL CHECK (revision >= 1),
    record TEXT NOT NULL CHECK (json_valid(record))
  ) STRICT;
`
