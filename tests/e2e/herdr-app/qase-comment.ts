import type { Frame, Observation, ThemeResult } from "../../fixtures/situations/herdr/case-result"

export type ThemeStep = Pick<ThemeResult, "theme" | "frames" | "outcome"> & { readonly unknownReads: readonly string[] }
type StepStatus = "passed" | "failed" | "blocked"

const themeName = (theme: ThemeStep["theme"]) => theme === "graphite" ? "Graphite" : "Paper"

const text = (value: string) => value.replaceAll("\\", "\\\\").replace(/[|`*_[\]<>&]/g, "\\$&").replace(/\s+/g, " ").trim()
const code = (value: string) => "`" + value.replaceAll("`", "'") + "`"

const cells = ({ element, locator, bounds, expected, observed, visible, passed }: Observation): string[] => {
  const [left, top, right, bottom] = bounds
  return [
    element, visible ? "Yes" : "No", expected, observed || "No text",
    locator, `(${left}, ${top}); ${right - left} × ${bottom - top} px`, passed ? "✅" : "❌"
  ]
}

const table = (checks: readonly Observation[]): string => [
  "| Element | Visible | Expected | Observed | Locator | Position and size | Result |",
  "| --- | --- | --- | --- | --- | --- | --- |",
  ...checks.map((check) => "| " + cells(check).map(text).join(" | ") + " |")
].join("\n")

const technical = (theme: ThemeStep["theme"], frames: readonly Frame[]): string => {
  const start = frames[0].startedAt
  const end = Math.max(...frames.map(({ startedAt, durationMs }) => Date.parse(startedAt) + durationMs))
  const duration = end - Date.parse(start)
  const actions = frames.map(({ action, locator }) => code(action) + " at " + code(locator))
  return `- **${themeName(theme)}:** ${actions.join("; ")}. Start: ${code(start)}. Duration: ${duration} ms.`
}

const unknown = ({ outcome, unknownReads }: ThemeStep): string[] => unknownReads.length === 0 ? [] :
  ["Outcome: " + code(outcome) + ". The App made reads the fixture holds no reply for: " + unknownReads.map(code).join(", ") + "."]

const describe = (reading: ThemeStep): string => {
  const { theme, frames, outcome } = reading
  const title = "**" + themeName(theme) + "**"
  if (frames.length === 0) return [title, "Step not reached (" + outcome + ").", ...unknown(reading)].join("\n\n")
  return [title, ...frames.map(({ action, checks }) => code(action) + "\n\n" + table(checks)), ...unknown(reading)].join("\n\n")
}

export const stepComment = (readings: readonly ThemeStep[], status: StepStatus): string => {
  const checks = readings.flatMap(({ frames }) => frames.flatMap((frame) => frame.checks))
  const passed = checks.filter((check) => check.passed).length
  const count = `${passed} of ${checks.length} ${checks.length === 1 ? "check" : "checks"} passed`
  const verdict = status === "blocked" ? (checks.length === 0 ? "⏸️ Step not reached" : "⏸️ " + count + " (step incomplete)") :
    (status === "passed" ? "✅ " : "❌ ") + count + (readings.some(({ unknownReads }) => unknownReads.length > 0) ? "; unknown App reads" : "")
  const details = readings.filter(({ frames }) => frames.length > 0).map(({ theme, frames }) => technical(theme, frames))
  return [
    "**" + verdict + "**", ...readings.map(describe),
    ...(details.length === 0 ? [] : ["**Technical details**\n\n" + details.join("\n")])
  ].join("\n\n")
}
