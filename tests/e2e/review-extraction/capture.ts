import { askUser, modes, severity, type Mode } from "../../fixtures/review-extraction/severity"
import { isSha } from "./git"

const statuses = ["Completed", "Incomplete", "Blocked", "Failed"] as const

type CaptureRange = { readonly base: string; readonly mergeBase: string; readonly head: string; readonly mode: string }
type Finding = { readonly file: string; readonly topic: string; readonly severity: string; readonly action: string }

export type Capture = CaptureRange & {
  readonly status: typeof statuses[number]
  readonly findings: ReadonlyArray<Finding>
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const nonempty = (value: unknown): value is string => typeof value === "string" && value.trim() !== ""

export const findingKey = (finding: Pick<Finding, "file" | "topic">): string =>
  JSON.stringify([finding.file, finding.topic])

const decodeFinding = (input: unknown, vocabulary: Mode): Finding => {
  if (!isObject(input) || !nonempty(input.file) || !nonempty(input.topic) || !nonempty(input.severity) || !nonempty(input.action)) {
    throw new Error("Each finding requires a file, topic, severity, and action")
  }
  const rank = severity.find((row) => row[vocabulary] === input.severity)
  if (rank === undefined) throw new Error(`Invalid severity ${input.severity} for the ${vocabulary} vocabulary`)
  return { file: input.file, topic: input.topic, severity: rank["direct-PR"], action: input.action }
}

const decodeCapture = (input: unknown, side: "legacy" | "extracted"): Capture => {
  if (!isObject(input) || !isSha(input.base) || !isSha(input.mergeBase) || !isSha(input.head) || !Array.isArray(input.findings)) {
    throw new Error("Capture requires full base, mergeBase, and head SHAs and a findings array")
  }
  const mode = modes.find((candidate) => candidate === input.mode)
  const status = statuses.find((candidate) => candidate === input.status)
  if (mode === undefined || status === undefined) throw new Error("Capture has an unknown mode or status")
  const findings = input.findings.map((finding: unknown) => decodeFinding(finding, side === "legacy" ? mode : "direct-PR"))
  if ((status === "Blocked" || status === "Failed") && findings.length > 0) {
    throw new Error(`${status} capture cannot have findings`)
  }
  if (new Set(findings.map(findingKey)).size !== findings.length) throw new Error("Duplicate file and topic in capture")
  return { base: input.base, mergeBase: input.mergeBase, head: input.head, mode, status, findings }
}

export const loadCapture = async (path: string, side: "legacy" | "extracted", range: CaptureRange): Promise<Capture> => {
  const input: unknown = await Bun.file(path).json()
  const result = decodeCapture(input, side)
  for (const key of ["base", "mergeBase", "head", "mode"] as const) {
    if (result[key] !== range[key]) throw new Error(`${side} ${key} does not match fixture: ${result[key]} != ${range[key]}`)
  }
  return result
}

export const needsPerson = (finding: Finding): boolean => finding.action === askUser.action
