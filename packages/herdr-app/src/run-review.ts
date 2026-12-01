import { type Guard, absentOrString, arrayOf, fields, guardJson, number, ok, oneOf, string } from "./guard"
import type { Show, ShownStep } from "./guard-show"

const severities = ["error", "warning", "info", "blocker", "major", "minor"] as const
const findingGuard: Guard<{
  readonly file: string
  readonly line: number | null
  readonly topic: string | null
  readonly title: string | null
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
  const title = absentOrString(record.value, "title", at)
  if (title.kind === "refused") return title
  const severity = oneOf(record.value, "severity", at, severities)
  if (severity.kind === "refused") return severity
  const action = string(record.value, "action", at)
  if (action.kind === "refused") return action
  const description = string(record.value, "description", at)
  return description.kind === "refused" ? description : ok({
    file: file.value, line: line.value, topic: topic.value, title: title.value, severity: severity.value, action: action.value, description: description.value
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

const reviewSignal = (step: ShownStep, name: string): string | null =>
  step.signals?.find((item) => item.name === name)?.value ?? null

export interface ReviewTurn {
  readonly kind: "review"
  readonly step: ShownStep
  readonly findings: ReadonlyArray<ReviewFinding> | null
}

const lastPassedReview = (turns: ReadonlyArray<ReviewTurn>): ReviewTurn | undefined =>
  turns.filter(({ step }) => step.status === "passed").at(-1)

export const findingCount = ({ step, findings }: ReviewTurn): number | null => {
  if (findings !== null) return findings.length
  const recorded = reviewSignal(step, "review-findings")
  if (recorded === null || !/^\d+$/.test(recorded)) return null
  const count = Number(recorded)
  return Number.isSafeInteger(count) ? count : null
}

interface ReviewFix {
  readonly kind: "fix"
  readonly step: ShownStep
  readonly input: { readonly round: number; readonly findings: ReadonlyArray<ReviewFinding> | null } | null
}

export type ReviewStep = ReviewTurn | ReviewFix | { readonly kind: "checks" | "pr"; readonly step: ShownStep }

export const reviewTurns = (steps: ReadonlyArray<ReviewStep>): ReadonlyArray<ReviewTurn> =>
  steps.flatMap((item) => item.kind === "review" ? [item] : [])

type ReviewPhase = "pending" | "not-run" | "reviewing" | "fixing" | "checking" | "between" | "complete" | "failed" | "interrupted" | "quota"

export interface RunReview {
  readonly phase: ReviewPhase
  readonly steps: ReadonlyArray<ReviewStep>
  readonly maxReviewRounds: number | null
  readonly ended: string | null
  readonly prLink: string | null
  readonly lastFindings: ReadonlyArray<ReviewFinding> | null
  readonly decisions: ReadonlyArray<ReviewFinding>
  readonly incomplete: boolean
  readonly notReportedAgain: ReadonlyArray<ReviewFinding> | null
  readonly reason: string | null
}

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

const addUnreported = (
  gone: Map<string, ReviewFinding>, targets: ReadonlyArray<ReviewFinding> | null, after: ReadonlyArray<ReviewFinding> | null
): boolean => {
  if (targets === null || after === null) return false
  const reported = new Set(after.map(findingKey))
  for (const finding of targets) {
    const key = findingKey(finding)
    if (key === null) return false
    if (finding.action !== "ask-user" && !reported.has(key)) gone.set(key, finding)
  }
  return true
}

const goneAfterFix = (turns: ReadonlyArray<ReviewTurn>, steps: ReadonlyArray<ReviewStep>): ReadonlyArray<ReviewFinding> | null => {
  const gone = new Map<string, ReviewFinding>()
  let rechecked = false
  for (const { input } of finishedReviewFixes(steps)) {
    if (input === null) continue
    const after = turns.find(({ step }) => step.attempt === input.round + 1 && step.status === "passed")
    if (after === undefined) continue
    rechecked = true
    if (!addUnreported(gone, input.findings, after.findings)) return null
  }
  for (const finding of lastPassedReview(turns)?.findings ?? []) {
    const key = findingKey(finding)
    if (key !== null) gone.delete(key)
  }
  return rechecked ? [...gone.values()] : null
}

export const finishedReviewFixes = (steps: ReadonlyArray<ReviewStep>): ReadonlyArray<ReviewFix> =>
  steps.flatMap((item) => item.kind === "fix" && item.step.status === "passed" && item.input !== null ? [item] : [])

const readReviewStep = async (step: ShownStep, read: ReadFile): Promise<ReviewStep | null> => {
  switch (step.name) {
    case "review": return { kind: "review", step, findings: await readFindings(read, reviewFile(step)) }
    case "fix": {
      const file = fixFile(step)
      const round = /review-fix-(\d+)\.json$/.exec(file ?? "")?.[1]
      const input = file === null || round === undefined ? null : { round: Number(round), findings: await readFindings(read, file) }
      return { kind: "fix", step, input }
    }
    case "checks": return { kind: "checks", step }
    case "pr": return { kind: "pr", step }
    default: return null
  }
}

export const readRunReview = async (show: Show, mode: string | null, read: ReadFile, maxFixRounds: number | null = null): Promise<RunReview> => {
  const lastReview = show.steps.filter((step) => step.name === "review").at(-1)
  const quotaFile = show.taskFile.replace(/[^/]+$/, "reviewer-wait.json")
  const [recorded, wait] = await Promise.all([
    Promise.all(show.steps.map((step) => readReviewStep(step, read))),
    mode === "orc" && lastReview?.status === "failed" && lastReview.model === null ? readOptional(read, quotaFile) : null
  ])
  const steps = recorded.filter((item) => item !== null)
  const turns = reviewTurns(steps)
  const phase = phaseOf(show, mode, wait !== null, lastReview)
  const incomplete = turns.some(({ step, findings }, index) => step.attempt !== index + 1 || (step.status === "passed" && findings === null))
  const reason = (phase === "failed" || phase === "quota") && lastReview !== undefined
    ? reviewSignal(lastReview, "review-failure")
    : phase === "interrupted" ? show.endReason ?? null : null
  return {
    phase, steps, ended: show.ended, prLink: show.prLink,
    maxReviewRounds: maxFixRounds === null ? null : maxFixRounds + 1,
    lastFindings: lastPassedReview(turns)?.findings ?? null, decisions: decisionsFrom(turns), incomplete,
    notReportedAgain: incomplete ? null : goneAfterFix(turns, steps), reason
  }
}

export const reviewTranscriptText = (text: string): string => {
  const reply = text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, "$1")
  return reply.startsWith("[") && guardJson(reply, findingsGuard).kind === "ok" ? "" : text
}
