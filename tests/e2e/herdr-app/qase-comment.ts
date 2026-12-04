import type { Frame, Observation, ThemeResult } from "../../fixtures/situations/herdr/case-result"

type ThemeStep = Pick<ThemeResult, "theme" | "frames" | "outcome">
type StepStatus = "passed" | "failed" | "blocked"

const themeName = (theme: ThemeStep["theme"]) => theme === "graphite" ? "Graphite" : "Paper"

const text = (value: string) => value.replaceAll("\\", "\\\\").replace(/[|`*_\[\]<>&]/g, "\\$&").replace(/\s+/g, " ").trim()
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

const technical = (theme: ThemeStep["theme"], frames: readonly [Frame, ...Frame[]]): string => {
  const start = frames[0].startedAt
  const end = Math.max(...frames.map(({ startedAt, durationMs }) => Date.parse(startedAt) + durationMs))
  const duration = end - Date.parse(start)
  const actions = frames.map(({ action, locator }) => code(action) + " at " + code(locator))
  return `- **${themeName(theme)}:** ${actions.join("; ")}. Start: ${code(start)}. Duration: ${duration} ms.`
}

const describe = ({ theme, frames, outcome }: ThemeStep): string => {
  const title = "**" + themeName(theme) + "**"
  if (frames.length === 0) return title + "\n\nStep not reached (" + outcome + ")."
  return [title, ...frames.map(({ action, checks }) => code(action) + "\n\n" + table(checks))].join("\n\n")
}

export const stepComment = (readings: readonly ThemeStep[], status: StepStatus): string => {
  const checks = readings.flatMap(({ frames }) => frames.flatMap((frame) => frame.checks))
  const passed = checks.filter((check) => check.passed).length
  const count = `${passed} of ${checks.length} ${checks.length === 1 ? "check" : "checks"} passed`
  const verdict = status === "blocked" ? (checks.length === 0 ? "⏸️ Step not reached" : "⏸️ " + count + " (step incomplete)") :
    (status === "passed" ? "✅ " : "❌ ") + count
  const details = readings.flatMap(({ theme, frames: [first, ...rest] }) =>
    first === undefined ? [] : [technical(theme, [first, ...rest])])
  return [
    "**" + verdict + "**", ...readings.map(describe),
    ...(details.length === 0 ? [] : ["**Technical details**\n\n" + details.join("\n")])
  ].join("\n\n")
}
