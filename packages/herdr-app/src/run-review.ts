import { type Guard, arrayOf, fields, guardJson, number, ok, oneOf, string } from "./guard"
import type { Show, ShownStep } from "./guard-show"

const severities = ["error", "warning", "info", "blocker", "major", "minor"] as const
const findingGuard: Guard<{
  readonly file: string
  readonly line: number | null
  readonly topic: string | null
  readonly severity: typeof severities[number]
  readonly action: string
  readonly description: string
}> = (value, at) => {
  const record = fields(value, at)
  if (record.kind === "refused") return record
  const file = string(record.value, "file", at)
  if (file.kind === "refused") return file
  const line = record.value["line"] == null ? ok(null) : number(record.value, "line", at)
  if (line.kind === "refused") return line
  const topic = record.value["topic"] === undefined ? ok(null) : string(record.value, "topic", at)
  if (topic.kind === "refused") return topic
  const severity = oneOf(record.value, "severity", at, severities)
  if (severity.kind === "refused") return severity
  const action = string(record.value, "action", at)
  if (action.kind === "refused") return action
  const description = string(record.value, "description", at)
  return description.kind === "refused" ? description : ok({
    file: file.value, line: line.value, topic: topic.value, severity: severity.value, action: action.value, description: description.value
  })
}

type GuardType<G> = G extends Guard<infer A> ? A : never
export type ReviewFinding = GuardType<typeof findingGuard>

const findingsGuard: Guard<ReadonlyArray<ReviewFinding>> = (value, at) => arrayOf({ findings: value }, "findings", at, findingGuard)

type ReadFile = (path: string) => Promise<string | null>

const readOptional = (read: ReadFile, path: string | null): Promise<string | null> =>
  path === null ? Promise.resolve(null) : read(path).catch(() => null)

const readFindings = async (read: ReadFile, path: string | null): Promise<ReadonlyArray<ReviewFinding> | null> => {
  const text = await readOptional(read, path)
  if (text === null) return null
  const result = guardJson(text, findingsGuard)
  return result.kind === "ok" ? result.value : null
}

const reviewFile = (step: ShownStep): string | null =>
  step.evidence?.find((item) => item.direction === "out" && item.kind === "review")?.path ?? null

const fixFile = (step: ShownStep): string | null =>
  step.evidence?.find((item) => item.direction === "in" && /(?:^|\/)review-fix-\d+\.json$/.test(item.path ?? ""))?.path ?? null

const signal = (step: ShownStep, name: string): string | null =>
  step.signals?.find((item) => item.name === name)?.value ?? null

export interface ReviewTurn {
  readonly step: ShownStep
  readonly findings: ReadonlyArray<ReviewFinding> | null
}

export const lastPassedReview = (turns: ReadonlyArray<ReviewTurn>): ReviewTurn | undefined =>
  turns.filter(({ step }) => step.status === "passed").at(-1)

export const findingCount = ({ step, findings }: ReviewTurn): number | null => {
  if (findings !== null) return findings.length
  const recorded = signal(step, "review-findings")
  if (recorded === null || !/^\d+$/.test(recorded)) return null
  const count = Number(recorded)
  return Number.isSafeInteger(count) ? count : null
}

interface ReviewFix {
  readonly round: number
  readonly findings: ReadonlyArray<ReviewFinding> | null
}

type ReviewPhase = "pending" | "not-run" | "reviewing" | "fixing" | "checking" | "between" | "complete" | "failed" | "interrupted" | "quota"

export interface RunReview {
  readonly phase: ReviewPhase
  readonly turns: ReadonlyArray<ReviewTurn>
  readonly fixRoundsFinished: number
  readonly lastFindings: ReadonlyArray<ReviewFinding> | null
  readonly decisions: ReadonlyArray<ReviewFinding>
  readonly incomplete: boolean
  readonly notReportedAgain: number | null
  readonly reason: string | null
}

const isReview = (step: ShownStep): boolean => step.name === "review"

const phaseAfterReview = (last: ShownStep | undefined, ended: boolean, mode: string | null): ReviewPhase => {
  if (mode === "direct-PR" || last?.name === "pr") return "complete"
  if (last?.name !== "fix" && last?.name !== "checks") return ended ? "complete" : "between"
  if (ended || last.status === "failed") return "interrupted"
  if (last.status !== "running") return "between"
  return last.name === "fix" ? "fixing" : "checking"
}

const phaseOf = (show: Show, mode: string | null, quota: boolean, lastReview: ShownStep | undefined): ReviewPhase => {
  const ended = show.ended !== null
  const last = show.steps.at(-1)
  if (lastReview === undefined) return ended || last?.name === "no-mistakes" || last?.name === "pr" ? "not-run" : "pending"
  if (quota) return "quota"
  switch (lastReview.status) {
    case "failed": return "failed"
    case "running": return ended ? "interrupted" : "reviewing"
    case "skipped": return "not-run"
    case "passed": return phaseAfterReview(last, ended, mode)
  }
}

const findingKey = (finding: ReviewFinding): string | null =>
  finding.topic === null ? null : JSON.stringify([finding.file, finding.topic])

const decisionsFrom = (turns: ReadonlyArray<ReviewTurn>): ReadonlyArray<ReviewFinding> => {
  const held = new Map<string, ReviewFinding>()
  const unkeyed: Array<ReviewFinding> = []
  for (const { findings } of turns) {
    for (const finding of findings ?? []) {
      const key = findingKey(finding)
      if (key === null) {
        if (finding.action === "ask-user") unkeyed.push(finding)
      } else if (finding.action === "ask-user") held.set(key, finding)
      else held.delete(key)
    }
  }
  return [...held.values(), ...unkeyed]
}

const missingKeys = (before: ReadonlyArray<ReviewFinding>, after: ReadonlyArray<ReviewFinding>): ReadonlyArray<string> | null => {
  const reported = new Set(after.map(findingKey))
  const missing: Array<string> = []
  for (const finding of before) {
    const key = findingKey(finding)
    if (key === null) return null
    if (!reported.has(key)) missing.push(key)
  }
  return missing
}

const goneAfterFix = (turns: ReadonlyArray<ReviewTurn>, fixes: ReadonlyArray<ReviewFix>): number | null => {
  const gone = new Set<string>()
  let rechecked = false
  for (const { round, findings } of fixes) {
    const after = turns.find(({ step }) => step.attempt === round + 1)
    if (after === undefined || after.step.status !== "passed") continue
    rechecked = true
    if (after.findings === null || findings === null) return null
    const missing = missingKeys(findings, after.findings)
    if (missing === null) return null
    for (const key of missing) gone.add(key)
  }
  const latest = lastPassedReview(turns)
  for (const key of latest?.findings?.map(findingKey) ?? []) {
    if (key !== null) gone.delete(key)
  }
  return rechecked ? gone.size : null
}

export const readRunReview = async (show: Show, mode: string | null, read: ReadFile): Promise<RunReview> => {
  const steps = show.steps.filter(isReview)
  const lastReview = steps.at(-1)
  const quotaFile = show.taskFile.replace(/[^/]+$/, "reviewer-wait.json")
  const fixInputs = show.steps.flatMap((step) => {
    const file = step.name === "fix" && step.status === "passed" ? fixFile(step) : null
    const round = /review-fix-(\d+)\.json$/.exec(file ?? "")?.[1]
    return file === null || round === undefined ? [] : [{ round: Number(round), file }]
  })
  const [turns, fixes, wait] = await Promise.all([
    Promise.all(steps.map(async (step) => ({ step, findings: await readFindings(read, reviewFile(step)) }))),
    Promise.all(fixInputs.map(async ({ round, file }) => ({ round, findings: await readFindings(read, file) }))),
    mode === "orc" && lastReview?.status === "failed" && lastReview.model === null ? readOptional(read, quotaFile) : null
  ])
  const phase = phaseOf(show, mode, wait !== null, lastReview)
  const incomplete = turns.some(({ step, findings }, index) => step.attempt !== index + 1 || (step.status === "passed" && findings === null))
  const latest = lastPassedReview(turns)
  const reason = (phase === "failed" || phase === "quota") && lastReview !== undefined
    ? signal(lastReview, "review-failure")
    : phase === "interrupted" || phase === "complete" ? show.endReason ?? null : null
  return {
    phase, turns, fixRoundsFinished: fixes.length, lastFindings: latest?.findings ?? null, decisions: decisionsFrom(turns), incomplete,
    notReportedAgain: incomplete ? null : goneAfterFix(turns, fixes), reason
  }
}

export const reviewTranscriptText = (text: string): string => {
  const reply = text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, "$1")
  return reply.startsWith("[") && guardJson(reply, findingsGuard).kind === "ok" ? "" : text
}
