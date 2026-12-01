import { type Guard, type Step, absentOrString, arrayOf, child, fields, literal, nullableString, ok, pair, step, string } from "./guard"

interface Evidence {
  readonly direction: string
  readonly kind: string
  readonly path: string | null
}

const shownEvidence: Guard<Evidence> = (value, at) => {
  const record = fields(value, at)
  if (record.kind === "refused") return record
  const label = pair(record.value, at, "direction", "kind", (direction, kind) => ({ direction, kind }))
  if (label.kind === "refused") return label
  const path = absentOrString(record.value, "path", at)
  return path.kind === "refused" ? path : ok({ ...label.value, path: path.value })
}

const shownSignal: Guard<{ readonly name: string; readonly value: string }> = (value, at) => {
  const record = fields(value, at)
  if (record.kind === "refused") return record
  return pair(record.value, at, "name", "value", (name, text) => ({ name, value: text }))
}

export interface ShownStep extends Step {
  readonly withoutLog?: true
  readonly started?: string | null
  readonly ended?: string | null
  readonly model: string | null
  readonly thinking: string | null
  readonly piSessionFile: string | null
  readonly from: string | null
  readonly evidence?: ReadonlyArray<Evidence>
  readonly signals?: ReadonlyArray<{ readonly name: string; readonly value: string }>
}

const stepArtifacts = (record: Readonly<Record<string, unknown>>, at: string, legacyLog: boolean) => {
  const evidence = legacyLog && record["evidence"] === undefined ? ok(undefined) : arrayOf(record, "evidence", at, shownEvidence)
  if (evidence.kind === "refused") return evidence
  const signals = record["signals"] === undefined ? ok(undefined) : arrayOf(record, "signals", at, shownSignal)
  if (signals.kind === "refused") return signals
  const hasLog = legacyLog || evidence.value?.some((item) => item.direction === "out" && item.kind !== "session") === true
  return ok({
    ...(evidence.value === undefined ? {} : { evidence: evidence.value }),
    ...(signals.value === undefined ? {} : { signals: signals.value }),
    ...(hasLog ? {} : { withoutLog: true as const })
  })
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
  const started = absentOrString(record.value, "started", at)
  if (started.kind === "refused") return started
  const ended = absentOrString(record.value, "ended", at)
  if (ended.kind === "refused") return ended
  const { name } = brief.value
  const legacyLog = name === "implement" || name === "fix" || name === "checks"
  const artifacts = stepArtifacts(record.value, at, legacyLog)
  return artifacts.kind === "refused" ? artifacts : ok({
    ...brief.value, started: started.value, ended: ended.value, model: model.value, thinking: thinking.value,
    piSessionFile: piSessionFile.value, from: from.value, ...artifacts.value
  })
}

export interface Show {
  readonly schema: "orc.show.v1"
  readonly prLink: string | null
  readonly taskFile: string
  readonly started: string | null
  readonly ended: string | null
  readonly endReason?: string | null
  readonly report?: string | null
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
  const report = absentOrString(runFields.value, "report", child(at, "run"))
  if (report.kind === "refused") return report
  return ok({ schema: schema.value, taskFile: taskFile.value, started: started.value, ended: ended.value, steps: steps.value, prLink: prLink.value, endReason: endReason.value, report: report.value })
}
