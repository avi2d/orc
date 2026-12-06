import type { ChecksRoundSummary } from "./run-record"
import type { FailedReview, ReviewFinding } from "./review-outcome"
import { failedReviewSentence } from "./review-turn"
import { leftReasonLine, type LeftFinding } from "./left-findings"
import { beatReadsChecks } from "./checks"
import { isAgentFailureReason, oneLine } from "../../shared/lib/index"
import type { PrDraft } from "./pr-draft"

export type ReviewSection =
  | { readonly kind: "failed"; readonly reason: string }
  | { readonly kind: "unfixed"; readonly findings: ReadonlyArray<ReviewFinding>; readonly failedReview?: FailedReview | undefined }
  | { readonly kind: "left"; readonly findings: ReadonlyArray<LeftFinding>; readonly failedReview?: FailedReview | undefined }

const normalizedWords = (text: string): Array<string> =>
  text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

const repeatsTaskText = (text: string, taskText: string): boolean => {
  const words = normalizedWords(text)
  const normalizedTask = " " + normalizedWords(taskText).join(" ") + " "
  return words.some((_, index) =>
    index + 8 <= words.length && normalizedTask.includes(" " + words.slice(index, index + 8).join(" ") + " ")
  )
}

export const prAuthorBody = (draft: PrDraft | null, taskText: string): string => {
  const publicText = (text: string | null | undefined): string | null => {
    const trimmed = text?.trim() ?? ""
    return trimmed === "" || repeatsTaskText(trimmed, taskText) ? null : trimmed
  }
  const section = (text: string | undefined, fallback: string): string => {
    const safe = publicText(text)
    return safe === null || /^ {0,3}(?:(?:>|[-+*]|\d{1,9}[.)])[ \t]*)*(?:#{1,2}(?:\s|$)|=+\s*$|-+\s*$|[~`]{3}|<)/m.test(safe) || /<!--|<\/?details\b/i.test(safe)
      ? fallback
      : safe
  }
  const diagram = publicText(draft?.diagram)
  const changed = section(draft?.whatChanged, "See the branch diff in Files changed.")
  return [
    "## Why\n\n" + section(draft?.why, "No reason was recorded for this change. See What changed."),
    "## What changed\n\n" + changed + (diagram === null || /```|<!--/.test(diagram) ? "" : "\n\n```mermaid\n" + diagram + "\n```"),
    "## Before and After\n\n" + section(draft?.beforeAfter, "No before and after comparison was recorded."),
    "## How it was checked\n\n" + section(draft?.howChecked, "No separate author checks were recorded. See Orc's Validation record below."),
    "## What is out of scope or left\n\n" + section(draft?.outOfScope, "No scope notes were recorded.")
  ].join("\n\n")
}

const markdownLine = (text: string): string =>
  oneLine(text).replace(/[&<>`]/g, (char) => "&#" + char.charCodeAt(0).toString() + ";")

const findingLine = (finding: ReviewFinding): string =>
  "- " + finding.severity + " `" + markdownLine(finding.id) + "` at `" + markdownLine(finding.file) + (finding.line === null ? "" : ":" + finding.line.toString()) + "`: " + markdownLine(finding.description) + " Action: " + markdownLine(finding.action)

const leftFindingLines = (left: LeftFinding): string =>
  findingLine(left.finding) + "\n  - " + leftReasonLine(left.reason)

const openCountLine = (findings: ReadonlyArray<unknown>, subject: string, none: string): string =>
  findings.length === 0
    ? none
    : subject + " left " + findings.length.toString() + (findings.length === 1 ? " finding" : " findings") + " open, listed below."

const reviewStatusLine = (section: ReviewSection): string => {
  if (section.kind === "failed") {
    return "The review turn failed, so this PR lists no review findings." + (isAgentFailureReason(section.reason) ? " " + markdownLine(section.reason) : "")
  }
  if (section.failedReview === undefined) {
    return openCountLine(section.findings, "The review", "The review found nothing.")
  }
  return markdownLine(failedReviewSentence(section.failedReview)) + "\n" + openCountLine(section.findings, "The reviews before it", "The reviews before it found nothing.")
}

const openFindingLines = (section: ReviewSection): ReadonlyArray<string> => {
  if (section.kind === "failed" || section.findings.length === 0) return []
  if (section.kind === "unfixed") return ["### Open review findings\n\n" + section.findings.map(findingLine).join("\n")]
  const open = section.findings.filter((left) => left.finding.action !== "ask-user")
  const needsPerson = section.findings.filter((left) => left.finding.action === "ask-user")
  return [
    ...(open.length === 0 ? [] : ["### Open review findings\n\n" + open.map(leftFindingLines).join("\n")]),
    ...(needsPerson.length === 0 ? [] : ["### Findings that need a person\n\n" + needsPerson.map(leftFindingLines).join("\n")])
  ]
}

export const prRunResults = (head: string, checks: ChecksRoundSummary["checks"], review: ReviewSection): string =>
  [
    "Orc results for `" + markdownLine(head) + "`. This record does not report live GitHub checks.",
    reviewStatusLine(review),
    checks.length === 0
      ? "No local checks ran. " + beatReadsChecks
      : checks.map((check) => "- " + markdownLine(check.name) + ": " + (check.passed ? "passed" : "failed")).join("\n"),
    ...openFindingLines(review)
  ].join("\n\n")
