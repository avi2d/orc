import receipts from "../../fixtures/review-extraction/receipts.json"
import { askUser, severity } from "../../fixtures/review-extraction/severity"
import { type Capture, findingKey, loadCapture, needsPerson } from "./capture"
import { historicalCase, showHistory } from "./history"
import { prepareReceipts, receiptRange } from "./receipts"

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

export type Score = { readonly unscored: Capture["status"] } | {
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

const comparisonCase = (repo: string, id: string) => {
  const receipt = receipts.cases.find((entry) => entry.id === id)
  if (receipt !== undefined) return { ...receiptRange(repo, receipt), defect: receipt.defect, kind: "receipt" } as const
  const { base, mergeBase, head, mode, url, reportedFindingIds, reportedAskUserIds } = historicalCase(repo, id)
  return { base, mergeBase, head, mode: mode.name, url, reportedFindingIds, reportedAskUserIds, kind: "history" } as const
}

const compare = async (repo: string, id: string, legacyFile: string, extractedFile: string): Promise<void> => {
  const fixture = comparisonCase(repo, id)
  const { base, mergeBase, head, mode } = fixture
  const legacy = await loadCapture(legacyFile, "legacy", fixture)
  const extracted = await loadCapture(extractedFile, "extracted", fixture)
  console.log(JSON.stringify({
    id, base, mergeBase, head, mode,
    status: { legacy: legacy.status, extracted: extracted.status },
    findingDifferences: compareFindings(legacy, extracted),
    recordedOutcome: fixture.kind === "receipt" ? null : {
      url: fixture.url,
      reportedFindingIds: fixture.reportedFindingIds,
      reportedAskUserIds: fixture.reportedAskUserIds
    },
    score: fixture.kind === "history" ? null : {
      legacy: score(legacy, fixture.defect),
      extracted: score(extracted, fixture.defect)
    }
  }, null, 2))
}

const main = async (args: ReadonlyArray<string | undefined>): Promise<void> => {
  const [command, repo, id, legacy, extracted] = args
  if (command === "rules" && args.length === 1) console.log(JSON.stringify({ severity, askUser }, null, 2))
  else if (command === "history" && args.length === 2 && repo !== undefined) showHistory(repo)
  else if (command === "prepare" && args.length === 2 && repo !== undefined) prepareReceipts(repo)
  else if (command === "compare" && args.length === 5 && repo !== undefined && id !== undefined && legacy !== undefined && extracted !== undefined) {
    await compare(repo, id, legacy, extracted)
  } else {
    throw new Error("Usage: bun compare.ts rules | history REPO | prepare NEW-REPO | compare REPO CASE LEGACY.json EXTRACTED.json")
  }
}

if (import.meta.main) await main(process.argv.slice(2))
