import { arrayOf, child, fields, guardJson, literal, ok, oneOf, string, type Guard, type Guarded } from "./guard"

const fileProblems = ["missing", "unreadable", "invalid"] as const
const waitCategories = ["quota", "credential", "other"] as const

type FileProblem = typeof fileProblems[number]

type FileLocation = { readonly status: "read" | FileProblem; readonly path: string }
type BlockedProjects = { readonly status: "blocked"; readonly path: string; readonly dependency: "backlog/dispatch.json" }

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
  if (path.kind === "refused") return path
  const dependency = literal(object.value, "dependency", at, "backlog/dispatch.json")
  if (dependency.kind === "refused") return dependency
  return ok({ status: "blocked", path: path.value, dependency: dependency.value })
}

export interface BeatWait {
  readonly task: string
  readonly category: typeof waitCategories[number]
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
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*-\d+$/.test(task.value)) return { kind: "refused", reason: "Invalid task ID" }
  const category = oneOf(object.value, "category", at, waitCategories)
  if (category.kind === "refused") return category
  return ok({ task: task.value, category: category.value })
}

const snapshot: Guard<BeatSnapshot> = (value, at) => {
  const object = fields(value, at)
  if (object.kind === "refused") return object
  const stamp = object.value["at"]
  if (stamp !== null && (typeof stamp !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(stamp) || !Number.isFinite(Date.parse(stamp)))) {
    return { kind: "refused", reason: "Invalid snapshot time" }
  }
  const waits = arrayOf(object.value, "waits", at, wait)
  return waits.kind === "refused" ? waits : ok({ at: stamp, waits: waits.value })
}

const waitFile: Guard<FileReading<BeatSnapshot>> = (value, at) => {
  const status = file(value, at)
  if (status.kind === "refused") return status
  const { path, status: label } = status.value
  if (label !== "read") return ok({ status: label, path })
  const object = fields(value, at)
  if (object.kind === "refused") return object
  const reading = snapshot(object.value["value"], child(at, "value"))
  return reading.kind === "refused" ? reading : ok({ status: "read", path, value: reading.value })
}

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
  const dispatch = file(record["dispatch"], child(at, "dispatch"))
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
