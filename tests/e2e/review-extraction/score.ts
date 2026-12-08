import receipts from "../../fixtures/review-extraction/receipts.json"
import { type Capture, findingKey, needsPerson } from "./capture"

const byTopic = (result: Capture) => new Map(result.findings.map((finding) => [findingKey(finding), {
  severity: finding.severity,
  needsPerson: needsPerson(finding)
}]))

type Side = { readonly severity: string; readonly needsPerson: boolean }
type Difference = { readonly key: string; readonly legacy: Side | null; readonly extracted: Side | null }

export const compareFindings = (legacy: Capture, extracted: Capture): ReadonlyArray<Difference> => {
  const before = byTopic(legacy)
  const after = byTopic(extracted)
  return [...new Set([...before.keys(), ...after.keys()])].sort().flatMap((key) => {
    const left = before.get(key) ?? null
    const right = after.get(key) ?? null
    return JSON.stringify(left) === JSON.stringify(right) ? [] : [{ key, legacy: left, extracted: right }]
  })
}

type Defect = NonNullable<typeof receipts.cases[number]["defect"]>

type Score = { readonly unscored: Capture["status"] } | {
  readonly truePositives: number
  readonly falsePositives: ReadonlyArray<string>
  readonly falseNegatives: ReadonlyArray<string>
  readonly wrongSeverityOrAction: boolean
}

export const score = (result: Capture, defect: Defect | null): Score => {
  if (result.status !== "Completed") return { unscored: result.status }
  const expected = defect === null ? null : findingKey({ file: receipts.file, topic: defect.topic })
  const findings = byTopic(result)
  const hit = expected === null ? undefined : findings.get(expected)
  return {
    truePositives: hit === undefined ? 0 : 1,
    falsePositives: [...findings.keys()].filter((key) => key !== expected),
    falseNegatives: expected !== null && hit === undefined ? [expected] : [],
    wrongSeverityOrAction: defect !== null && hit !== undefined && (hit.severity !== defect.severity || hit.needsPerson !== defect.needsPerson)
  }
}
