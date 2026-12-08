import { carryAskUser, type Finding, missingFrom, needsPerson, sameFinding } from "./findings"

interface ReviewProblem {
  readonly kind: string
  readonly message: string
}

type AtHead<F extends Finding> =
  | { readonly status: "Completed"; readonly findings: ReadonlyArray<F> }
  | { readonly status: "Incomplete"; readonly findings: ReadonlyArray<F>; readonly reason: ReviewProblem }
  | { readonly status: "Blocked" | "Failed"; readonly reason: ReviewProblem }

export type ReviewReply<F extends Finding> =
  | ({ readonly head: string } & AtHead<F>)
  | { readonly status: "Failed"; readonly head?: never; readonly reason: ReviewProblem & { readonly kind: "input" } }

interface OrcPolicy<F extends Finding> {
  readonly mode: "orc"
  readonly maxFixRounds: number
  readonly sentPerRound: ReadonlyArray<ReadonlyArray<F>>
  readonly askUserFindings: ReadonlyArray<F>
}

export type ReviewPolicy<F extends Finding> = { readonly mode: "direct-PR" } | OrcPolicy<F>
type FixStop = "cleared" | "round-limit" | "repeat" | "severity-bar"

export type NextReviewStep<F extends Finding> =
  | { readonly kind: "wait-for-quota"; readonly detail: string }
  | { readonly kind: "stop" }
  | { readonly kind: "fix"; readonly findings: ReadonlyArray<F>; readonly askUserFindings: ReadonlyArray<F> }
  | { readonly kind: "publish"; readonly findings: ReadonlyArray<F>; readonly stop?: FixStop }

const fixStop = <F extends Finding>(
  fixable: ReadonlyArray<F>,
  eligible: ReadonlyArray<F>,
  { maxFixRounds, sentPerRound }: OrcPolicy<F>
): FixStop | null => {
  if (fixable.every(({ severity }) => severity === "minor")) return "cleared"
  if (sentPerRound.length >= maxFixRounds) return "round-limit"
  if (eligible.some((finding) => sentPerRound.some((sent) => sent.some((earlier) => sameFinding(finding, earlier))))) return "repeat"
  return eligible.length === 0 ? "severity-bar" : null
}

const continueOrc = <F extends Finding>(findings: ReadonlyArray<F>, policy: OrcPolicy<F>): NextReviewStep<F> => {
  const fixable = findings.filter((finding) => !needsPerson(finding))
  const eligible = policy.sentPerRound.length === 0 ? fixable : fixable.filter(({ severity }) => severity === "blocker")
  const stop = fixStop(fixable, eligible, policy)
  return stop === null
    ? { kind: "fix", findings: eligible, askUserFindings: carryAskUser(findings, policy.askUserFindings) }
    : { kind: "publish", findings: [...findings, ...missingFrom(findings, policy.askUserFindings)], stop }
}

export const continueReview = <F extends Finding>(result: ReviewReply<F>, policy: ReviewPolicy<F>): NextReviewStep<F> => {
  if (result.status === "Blocked" && result.reason.kind === "no-reviewer-room") {
    return { kind: "wait-for-quota", detail: result.reason.message }
  }
  if (!("findings" in result)) return policy.mode === "orc" ? { kind: "stop" } : { kind: "publish", findings: [] }
  return policy.mode === "orc" ? continueOrc(result.findings, policy) : { kind: "publish", findings: result.findings }
}
