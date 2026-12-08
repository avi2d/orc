const severityAtBoundary = {
  error: "blocker",
  warning: "major",
  info: "minor",
  blocker: "blocker",
  major: "major",
  minor: "minor"
} as const

type ReportedSeverity = keyof typeof severityAtBoundary
type Severity = typeof severityAtBoundary[ReportedSeverity]

export const normalizeReviewFinding = <T extends { readonly severity: ReportedSeverity }>({ severity, ...finding }: T): Omit<T, "severity"> & { readonly severity: Severity } =>
  ({ ...finding, severity: severityAtBoundary[severity] })

export interface Finding {
  readonly file: string
  readonly topic: string
  readonly action: string
  readonly severity: Severity
}

export const sameFinding = (a: Finding, b: Finding): boolean => a.file === b.file && a.topic === b.topic

export const needsPerson = (finding: Finding): boolean => finding.action === "ask-user"

export const carryAskUser = <F extends Finding>(current: ReadonlyArray<F>, carried: ReadonlyArray<F>): ReadonlyArray<F> =>
  [...current.filter(needsPerson), ...missingFrom(current, carried)]

export const missingFrom = <F extends Finding>(current: ReadonlyArray<F>, previous: ReadonlyArray<F>): ReadonlyArray<F> =>
  previous.filter((finding) => !current.some((reported) => sameFinding(finding, reported)))
