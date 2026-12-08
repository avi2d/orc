import history from "../../fixtures/review-extraction/history.json"
import receipts from "../../fixtures/review-extraction/receipts.json"
import { severity, type Mode } from "../../fixtures/review-extraction/severity"
import { otherModel, replaySlots, writerModel, type ReplayRange } from "./legacy-replay"

type Severity = typeof severity[number]["direct-PR"]

const finding = (file: string, topic: string, rank: Severity, description: string, action = "Fix the finding.") =>
  ({ id: topic, file, topic, line: null, severity: rank, description, action })

type Finding = ReturnType<typeof finding>
type Reply = ReadonlyArray<Finding> | "unreadable"
type Pair<T> = readonly [T, T]

type Script = {
  readonly legacy: Pair<ReadonlyArray<Reply>> | "second-slot-blocked"
  readonly extracted:
    | { readonly status: "Completed" | "Incomplete"; readonly attempts: Pair<number>; readonly findings: ReadonlyArray<Finding> }
    | { readonly status: "Failed"; readonly attempts: Pair<number> }
    | { readonly status: "Blocked" }
}

const person = finding("packages/run/agents/implementer.md", "scratch-write-exception", "major", "Decide how far the scratch exception extends.", "ask-user")
const versionFloor = finding("packages/run/README.md", "pi-version-floor-unstated", "major", "The README does not name the Pi version floor.")
const wrongTotal = finding(receipts.file, "wrong-total", "blocker", "The total adds the price and quantity instead of multiplying.")
const missingUnit = finding(receipts.file, "missing-unit", "major", "The receipt prints no unit.")
const falseAlarm = finding(receipts.file, "factor-order", "minor", "The order of the factors is wrong.")

export const scripts: Readonly<Partial<Record<string, Script>>> = {
  "pr-461": {
    legacy: [["unreadable", [person]], [[person]]],
    extracted: { status: "Completed", attempts: [2, 1], findings: [person] }
  },
  "pr-470": {
    legacy: [[[versionFloor]], [[]]],
    extracted: { status: "Completed", attempts: [1, 1], findings: [] }
  },
  "pr-471": {
    legacy: [[[]], ["unreadable", "unreadable"]],
    extracted: { status: "Incomplete", attempts: [1, 2], findings: [] }
  },
  "pr-539": {
    legacy: "second-slot-blocked",
    extracted: { status: "Blocked" }
  },
  "pr-540": {
    legacy: [["unreadable", "unreadable"], [[]]],
    extracted: { status: "Failed", attempts: [2, 0] }
  },
  "seeded-wrong-total": {
    legacy: [[[wrongTotal]], [[]]],
    extracted: { status: "Completed", attempts: [1, 1], findings: [falseAlarm] }
  },
  "seeded-missing-unit": {
    legacy: [[[missingUnit]], ["unreadable", "unreadable"]],
    extracted: { status: "Completed", attempts: [1, 1], findings: [missingUnit] }
  },
  "clean-explicit-string": {
    legacy: [[[]], [[]]],
    extracted: { status: "Completed", attempts: [1, 1], findings: [] }
  },
  "clean-commutative-total": {
    legacy: [[[falseAlarm]], [[]]],
    extracted: { status: "Completed", attempts: [1, 1], findings: [] }
  }
} satisfies Record<typeof history[number]["id"] | typeof receipts.cases[number]["id"], Script>

export const legacyReplies = (script: Script["legacy"], mode: Mode): Pair<ReadonlyArray<string>> => {
  if (script === "second-slot-blocked") return [[], []]
  const encode = (reply: Reply) => reply === "unreadable" ? reply : JSON.stringify(reply.map((item) => ({
    ...item,
    severity: severity.find((rank) => rank["direct-PR"] === item.severity)?.[mode]
  })))
  return [script[0].map(encode), script[1].map(encode)]
}

export const extractedReplay = (range: ReplayRange, reply: Script["extracted"]) => {
  const slots = reply.status === "Blocked"
    ? replaySlots(otherModel, null, 0, 0)
    : replaySlots(otherModel, writerModel, ...reply.attempts)
  return { ...range, status: reply.status, slots, findings: "findings" in reply ? reply.findings : [] }
}
