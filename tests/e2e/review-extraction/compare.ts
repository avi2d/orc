import receipts from "../../fixtures/review-extraction/receipts.json"
import { askUser, severity } from "../../fixtures/review-extraction/severity"
import { loadCapture } from "./capture"
import { historicalCase, showHistory } from "./history"
import { prepareReceipts, receiptRange } from "./receipts"

import { compareFindings, score } from "./score"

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
  else if (command === "replay") await (await import("./replay")).replay(args.slice(1))
  else if (command === "compare" && args.length === 5 && repo !== undefined && id !== undefined && legacy !== undefined && extracted !== undefined) {
    await compare(repo, id, legacy, extracted)
  } else {
    throw new Error("Usage: bun compare.ts rules | history REPO | prepare NEW-REPO | compare REPO CASE LEGACY.json EXTRACTED.json | replay history REPO NEW-SCRATCH-DIR | replay receipts NEW-SCRATCH-DIR")
  }
}

if (import.meta.main) await main(process.argv.slice(2))
