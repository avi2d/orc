import { type Guard, type Step, absentOrString, arrayOf, child, fields, literal, nullableString, ok, pair, step, string } from "./guard"

const logEvidence: Guard<boolean> = (value, at) => {
  const record = fields(value, at)
  if (record.kind === "refused") return record
  return pair(record.value, at, "direction", "kind", (direction, kind) => direction === "out" && kind !== "session")
}

export interface ShownStep extends Step {
  readonly withoutLog?: true
  readonly model: string | null
  readonly thinking: string | null
  readonly piSessionFile: string | null
  readonly from: string | null
}

const shownStep: Guard<ShownStep> = (value, at) => {
  const brief = step(value, at)
  if (brief.kind === "refused") return brief
  const record = fields(value, at)
  if (record.kind === "refused") return record
  const model = nullableString(record.value, "model", at)
  if (model.kind === "refused") return model
  const thinking = nullableString(record.value, "thinking", at)
  if (thinking.kind === "refused") return thinking
  const piSessionFile = nullableString(record.value, "piSessionFile", at)
  if (piSessionFile.kind === "refused") return piSessionFile
  const from = nullableString(record.value, "from", at)
  if (from.kind === "refused") return from
  const details = { ...brief.value, model: model.value, thinking: thinking.value, piSessionFile: piSessionFile.value, from: from.value }
  if (details.name === "implement" || details.name === "fix" || details.name === "checks") return ok(details)
  const evidence = arrayOf(record.value, "evidence", at, logEvidence)
  if (evidence.kind === "refused") return evidence
  return ok(evidence.value.includes(true) ? details : { ...details, withoutLog: true })
}

export interface Show {
  readonly schema: "orc.show.v1"
  readonly prLink: string | null
  readonly endReason: string | null
  readonly taskFile: string
  readonly started: string | null
  readonly ended: string | null
  readonly steps: ReadonlyArray<ShownStep>
}

export const show: Guard<Show> = (value, at) => {
  const record = fields(value, at)
  if (record.kind === "refused") return record
  const schema = literal(record.value, "schema", at, "orc.show.v1")
  if (schema.kind === "refused") return schema
  const steps = arrayOf(record.value, "steps", at, shownStep)
  if (steps.kind === "refused") return steps
  const runFields = fields(record.value["run"], child(at, "run"))
  if (runFields.kind === "refused") return runFields
  const taskFile = string(runFields.value, "taskFile", child(at, "run"))
  if (taskFile.kind === "refused") return taskFile
  const started = absentOrString(runFields.value, "started", child(at, "run"))
  if (started.kind === "refused") return started
  const ended = absentOrString(runFields.value, "ended", child(at, "run"))
  if (ended.kind === "refused") return ended
  const prLink = absentOrString(runFields.value, "prLink", child(at, "run"))
  if (prLink.kind === "refused") return prLink
  const endReason = absentOrString(runFields.value, "endReason", child(at, "run"))
  if (endReason.kind === "refused") return endReason
  return ok({ schema: schema.value, taskFile: taskFile.value, started: started.value, ended: ended.value, steps: steps.value, prLink: prLink.value, endReason: endReason.value })
}
