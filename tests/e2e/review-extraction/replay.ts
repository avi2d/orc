import { mkdirSync } from "node:fs"
import { join, resolve } from "node:path"
import history from "../../fixtures/review-extraction/history.json"
import receipts from "../../fixtures/review-extraction/receipts.json"
import { modes } from "../../fixtures/review-extraction/severity"
import { loadCapture } from "./capture"
import { compareFindings, score } from "./compare"
import { historicalCase } from "./history"
import { legacyReplay, scratchGit, type ReplayRange, type ReplaySlot } from "./legacy-replay"
import { prepareReceipts, receiptRange } from "./receipts"
import { extractedReplay, legacyReplies, scripts } from "./scripted"

type Case = {
  readonly id: string
  readonly range: ReplayRange
  readonly labels: { readonly kind: "receipt"; readonly defect: typeof receipts.cases[number]["defect"] }
    | { readonly kind: "history"; readonly reportedFindingIds: ReadonlyArray<string>; readonly reportedAskUserIds: ReadonlyArray<string> }
}

const summary = (slots: ReadonlyArray<ReplaySlot>) =>
  slots.map(({ slot, model, attempts }) => `${slot}: ${model ?? "unavailable"} (${attempts})`).join(", ")

const counts = (result: ReturnType<typeof score> | null): string =>
  result === null ? "unlabelled" : "unscored" in result ? `unscored (${result.unscored})`
    : [result.truePositives, result.falsePositives.length, result.falseNegatives.length].join("/")

const replayMode = (value: string): ReplayRange["mode"] => {
  const mode = modes.find((item) => item === value)
  if (mode === undefined) throw new Error("Invalid replay mode: " + value)
  return mode
}

const replayCase = async (project: string, scratch: string, entry: Case) => {
  const { id, range, labels } = entry
  const script = scripts[id]
  if (script === undefined) throw new Error("No scripted replies for " + id)
  const dir = join(scratch, id)
  mkdirSync(dir)
  await Bun.write(join(dir, "task.md"), `Review ${id} against its pinned Git range.\n`)
  const legacy = await legacyReplay(project, dir, range, legacyReplies(script.legacy, range.mode),
    script.legacy === "second-slot-blocked", labels.kind === "receipt")
  const extracted = extractedReplay(range, script.extracted)
  const legacyFile = join(dir, "legacy.json")
  const extractedFile = join(dir, "extracted-scripted.json")
  await Bun.write(legacyFile, JSON.stringify(legacy, null, 2) + "\n")
  await Bun.write(extractedFile, JSON.stringify(extracted, null, 2) + "\n")
  const before = await loadCapture(legacyFile, "legacy", range)
  const after = await loadCapture(extractedFile, "extracted", range)
  const findingDifferences = compareFindings(before, after)
  const scores = labels.kind === "receipt" ? { legacy: score(before, labels.defect), extracted: score(after, labels.defect) } : null
  const row = {
    id, ...range, labels,
    legacy: { status: before.status, slots: legacy.slots },
    extractedScripted: { status: after.status, slots: extracted.slots },
    findingDifferences,
    scores
  }
  await Bun.write(join(dir, "comparison.json"), JSON.stringify(row, null, 2) + "\n")
  return [
    id, range.mode, range.base, range.mergeBase, range.head,
    before.status, summary(legacy.slots), after.status, summary(extracted.slots),
    findingDifferences.length === 0 ? "none" : JSON.stringify(findingDifferences),
    counts(scores?.legacy ?? null), counts(scores?.extracted ?? null)
  ]
}

const main = async (args: ReadonlyArray<string | undefined>): Promise<void> => {
  const [kind, sourceArg, scratchArg] = args
  const usage = "Usage: bun replay.ts history ORC-REPO NEW-SCRATCH-DIR | receipts NEW-SCRATCH-DIR"
  const scratchPath = kind === "history" ? scratchArg : sourceArg
  if ((kind !== "history" && kind !== "receipts") || sourceArg === undefined || scratchPath === undefined || args.length !== (kind === "history" ? 3 : 2)) {
    throw new Error(usage)
  }
  const scratch = resolve(scratchPath)
  const source = kind === "history" ? resolve(sourceArg) : join(scratch, "receipts")
  mkdirSync(scratch)
  const cases: ReadonlyArray<Case> = kind === "history"
    ? history.map(({ id }) => {
      const { base, mergeBase, head, mode, reportedFindingIds, reportedAskUserIds } = historicalCase(source, id)
      return { id, range: { base, mergeBase, head, mode: replayMode(mode.name) }, labels: { kind: "history", reportedFindingIds, reportedAskUserIds } }
    })
    : (() => {
      prepareReceipts(source, console.error)
      return receipts.cases.map((entry) => {
        const { base, mergeBase, head } = receiptRange(source, entry)
        return { id: entry.id, range: { base, mergeBase, head, mode: replayMode(entry.mode) }, labels: { kind: "receipt", defect: entry.defect } }
      })
    })()

  const project = scratchGit(source, join(scratch, "legacy.git"))
  console.log("The extracted column uses canned results, not the extracted reviewer. Slot counts are reply attempts.")
  console.log("Score columns count true, false, and missed findings. Historical PRs have published IDs, not defect labels.")
  console.log("")
  const headings = ["Case", "Mode", "Base", "Merge base", "Head", "Legacy outcome", "Legacy slots",
    "Extracted stub outcome", "Extracted stub slots", "Finding differences", "Legacy score", "Extracted stub score"]
  console.log("| " + headings.join(" | ") + " |")
  console.log("| " + headings.map(() => "---").join(" | ") + " |")
  for (const entry of cases) {
    const cells = await replayCase(project, scratch, entry)
    console.log("| " + cells.map((cell) => cell.replaceAll("|", "&#124;")).join(" | ") + " |")
  }
}

if (import.meta.main) await main(process.argv.slice(2))
