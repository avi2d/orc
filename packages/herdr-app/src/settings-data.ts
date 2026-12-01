import { absentOrString, arrayOf, child, fields, guardJson, literal, namedFields, nullableString, ok, oneOf, refused, string, type Guard, type Guarded } from "./guard"

const fileProblems = ["missing", "unreadable", "invalid"] as const

type FileProblem = typeof fileProblems[number]

type FileLocation = { readonly status: "read" | FileProblem; readonly path: string }
type BlockedProjects = { readonly status: "blocked"; readonly path: string }

type FileReading<A> =
  | { readonly status: "read"; readonly path: string; readonly value: A }
  | { readonly status: FileProblem; readonly path: string }

const file: Guard<FileLocation> = (value, at) => {
  const object = fields(value, at)
  if (object.kind === "refused") return object
  const path = string(object.value, "path", at)
  if (path.kind === "refused") return path
  const status = oneOf(object.value, "status", at, ["read", ...fileProblems])
  if (status.kind === "refused") return status
  return ok({ status: status.value, path: path.value })
}

const projects: Guard<FileLocation | BlockedProjects> = (value, at) => {
  const object = fields(value, at)
  if (object.kind === "refused") return object
  if (object.value["status"] !== "blocked") return file(value, at)
  const path = string(object.value, "path", at)
  return path.kind === "refused" ? path : ok({ status: "blocked", path: path.value })
}

type WaitExplanation = { readonly summary: string; readonly next: string | null }

export interface BeatWait {
  readonly task: string
  readonly title: string | null
  readonly explanation: WaitExplanation | null
}

interface BeatSnapshot {
  readonly at: string | null
  readonly waits: readonly BeatWait[]
}

const wait: Guard<BeatWait> = (value, at) => {
  const object = fields(value, at)
  if (object.kind === "refused") return object
  const task = string(object.value, "task", at)
  if (task.kind === "refused") return task
  const title = absentOrString(object.value, "title", at)
  if (title.kind === "refused") return title
  const raw = object.value["explanation"]
  if (raw === undefined || raw === null) return ok({ task: task.value, title: title.value, explanation: null })
  const explanationAt = child(at, "explanation")
  const explanation = fields(raw, explanationAt)
  if (explanation.kind === "refused") return explanation
  const summary = string(explanation.value, "summary", explanationAt)
  if (summary.kind === "refused") return summary
  const next = nullableString(explanation.value, "next", explanationAt)
  if (next.kind === "refused") return next
  return ok({ task: task.value, title: title.value, explanation: { summary: summary.value, next: next.value } })
}

const snapshot: Guard<BeatSnapshot> = (value, at) => {
  const object = fields(value, at)
  if (object.kind === "refused") return object
  const stamp = nullableString(object.value, "at", at)
  if (stamp.kind === "refused") return stamp
  const waits = arrayOf(object.value, "waits", at, wait)
  return waits.kind === "refused" ? waits : ok({ at: stamp.value, waits: waits.value })
}

const fileReading = <A>(readValue: Guard<A>): Guard<FileReading<A>> => (value, at) => {
  const status = file(value, at)
  if (status.kind === "refused") return status
  const { path, status: label } = status.value
  if (label !== "read") return ok({ status: label, path })
  const object = fields(value, at)
  if (object.kind === "refused") return object
  const reading = readValue(object.value["value"], child(at, "value"))
  return reading.kind === "refused" ? reading : ok({ status: "read", path, value: reading.value })
}

const machine = (value: unknown, at: string) => {
  const named = namedFields(value, at)
  if (named.kind === "refused") return named
  const { name, record } = named.value
  const slots = record["slots"]
  if (typeof slots !== "number" || !Number.isInteger(slots) || slots < 0) {
    return refused(child(at, "slots"), "a nonnegative whole number", slots)
  }
  const priority = record["priority"]
  if (priority !== undefined && priority !== null && (typeof priority !== "number" || !Number.isInteger(priority) || priority < 1)) {
    return refused(child(at, "priority"), "a positive whole number or null", priority)
  }
  const loadLimit = record["loadLimit"]
  if (loadLimit !== null && (typeof loadLimit !== "number" || !Number.isFinite(loadLimit) || loadLimit <= 0)) {
    return refused(child(at, "loadLimit"), "a positive number or null", loadLimit)
  }
  const pinAt = child(at, "pinnedOnly")
  const pin = fields(record["pinnedOnly"], pinAt)
  if (pin.kind === "refused") return pin
  const pinnedOnly = pin.value["value"]
  if (typeof pinnedOnly !== "boolean") return refused(child(pinAt, "value"), "a boolean", pinnedOnly)
  return ok({ name, slots, priority, loadLimit, pinnedOnly })
}

const machineList = (value: unknown, at: string) => {
  const object = fields(value, at)
  return object.kind === "refused" ? object : arrayOf(object.value, "machines", at, machine)
}

const dispatchFile = fileReading(machineList)
const waitFile = fileReading(snapshot)

const relatedFiles = (value: unknown, at: string) => {
  const object = fields(value, at)
  if (object.kind === "refused") return object
  const ownerRules = string(object.value, "ownerRules", at)
  if (ownerRules.kind === "refused") return ownerRules
  const personalAgentOverrides = string(object.value, "personalAgentOverrides", at)
  if (personalAgentOverrides.kind === "refused") return personalAgentOverrides
  const checkoutAgentOverrides = literal(object.value, "checkoutAgentOverrides", at, ".orc/agents")
  if (checkoutAgentOverrides.kind === "refused") return checkoutAgentOverrides
  return ok({ ownerRules: ownerRules.value, personalAgentOverrides: personalAgentOverrides.value, checkoutAgentOverrides: checkoutAgentOverrides.value })
}

const readDocument = (value: unknown, at: string) => {
  const object = fields(value, at)
  if (object.kind === "refused") return object
  const record = object.value
  const schema = literal(record, "schema", at, "orc.app.settings.v1")
  if (schema.kind === "refused") return schema
  const home = string(record, "home", at)
  if (home.kind === "refused") return home
  const config = file(record["config"], child(at, "config"))
  if (config.kind === "refused") return config
  const dispatch = dispatchFile(record["dispatch"], child(at, "dispatch"))
  if (dispatch.kind === "refused") return dispatch
  const projectFile = projects(record["projects"], child(at, "projects"))
  if (projectFile.kind === "refused") return projectFile
  const waits = waitFile(record["waits"], child(at, "waits"))
  if (waits.kind === "refused") return waits
  const related = relatedFiles(record["relatedFiles"], child(at, "relatedFiles"))
  if (related.kind === "refused") return related
  return ok({ home: home.value, config: config.value, dispatch: dispatch.value, projects: projectFile.value, waits: waits.value, relatedFiles: related.value })
}

export const parseSettings = (text: string): SettingsDocument | null => {
  const document = guardJson(text, readDocument)
  return document.kind === "ok" ? document.value : null
}

export type SettingsDocument = ReturnType<typeof readDocument> extends Guarded<infer D> ? D : never
