import { copyFileSync } from "node:fs"
import { join } from "node:path"
import { type Bounds, command, hasPrimaryFill, ocr, readBadge, readCount } from "./case-image"
import type { Observation } from "./case-result"
import type { Theme } from "./captures"
import { lineRegions, regions, type VisualFrame } from "./native-cases"

type Region = keyof typeof regions
type Word = { readonly normalized: string; readonly text: string; readonly bounds: Bounds }
type Match = { readonly text: string; readonly bounds: Bounds }

const words = (text: string): string[] => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)

const screenLines = (path: string, region: Region): readonly Word[][] => {
  const bounds = regions[region]
  const lines = new Map<string, Word[]>()
  for (const row of ocr(path, bounds, Object.hasOwn(lineRegions, region) ? "7" : "11", "tsv").split("\n").slice(1)) {
    const [level, page, block, paragraph, line, , left, top, width, height, , text] = row.split("\t")
    if (level !== "5" || !text) continue
    const point = (origin: number, value: number) => origin + Math.round((value - 24) / 3)
    const x1 = point(bounds[0], Number(left))
    const y1 = point(bounds[1], Number(top))
    const x2 = point(bounds[0], Number(left) + Number(width))
    const y2 = point(bounds[1], Number(top) + Number(height))
    if (![x1, y1, x2, y2].every(Number.isFinite)) continue
    const key = [page, block, paragraph, line].join(":")
    const rowWords = lines.get(key) ?? []
    const wordBounds: Bounds = [x1, y1, x2, y2]
    rowWords.push(...words(text).map(normalized => ({ normalized, text, bounds: wordBounds })))
    lines.set(key, rowWords)
  }
  return [...lines.values()]
}

const groupBounds = (group: readonly Word[]): Bounds => [
  Math.min(...group.map(({ bounds }) => bounds[0])),
  Math.min(...group.map(({ bounds }) => bounds[1])),
  Math.max(...group.map(({ bounds }) => bounds[2])),
  Math.max(...group.map(({ bounds }) => bounds[3]))
]

const matching = (lines: readonly Word[][], label: string): readonly Match[] => {
  const needle = words(label)
  return lines.flatMap(line => line.flatMap((_word, start) => {
    const group = line.slice(start, start + needle.length)
    if (group.length !== needle.length || !group.every(({ normalized }, offset) => normalized === needle[offset])) return []
    const text = group.filter((word, index) => word.bounds !== group[index - 1]?.bounds).map(word => word.text).join(" ")
    return [{ bounds: groupBounds(group), text }]
  }))
}

const reader = (path: string) => {
  const seen = new Map<Region, readonly Word[][]>()
  return (region: Region) => {
    const lines = seen.get(region) ?? screenLines(path, region)
    seen.set(region, lines)
    return lines
  }
}

const midpoint = (bounds: Bounds): readonly [number, number] =>
  [Math.round((bounds[0] + bounds[2]) / 2), Math.round((bounds[1] + bounds[3]) / 2)]

export const visualInput = (input: VisualFrame["input"], path: string, window: string, capture: () => void, appHome: string): readonly [string, string] => {
  if (input.kind === "inspect") return ["inspect frame", "no input"]
  if (input.kind === "clickPoint") {
    const [x, y] = input.point
    command(["xdotool", "mousemove", "--window", window, String(x), String(y), "click", "1"])
    return ["click " + input.label, `window point (${x}, ${y})`]
  }
  const [region, label] = input.target
  capture()
  const match = matching(screenLines(path, region), label).at(0)
  if (match === undefined) throw new Error(`Cannot locate ${label} in ${region}.`)
  const [x, y] = midpoint(match.bounds)
  const move = (left: number) => ["mousemove", "--window", window, String(left), String(y)]
  if (input.kind === "copy") {
    command(["xdotool", ...move(match.bounds[0] + 1), "mousedown", "1", "sleep", "0.1",
      ...move(x), "sleep", "0.1", ...move(match.bounds[2] + 6), "sleep", "0.1",
      "mouseup", "1", "sleep", "0.2", "key", "--clearmodifiers", "ctrl+c"])
  } else {
    if (input.kind === "refreshSettings") {
      copyFileSync(join(appHome, "dispatch-after.json"), join(appHome, "settings-home", "backlog", "dispatch.json"))
    }
    command(["xdotool", ...move(x), "click", "1"])
  }
  const action = input.kind === "refreshSettings" ? "replace the synthetic dispatch file and click " : input.kind + " "
  return [action + label, `window point (${x}, ${y}) from ${region} OCR`]
}

const clipboard = (expected: string): Pick<Observation, "observed" | "passed"> => {
  try {
    const observed = command(["xclip", "-out", "-selection", "clipboard"]).toString().trim()
    return { observed, passed: words(observed).join(" ") === words(expected).join(" ") }
  } catch {
    return { observed: "No text available on the X11 clipboard", passed: false }
  }
}

type Frame = VisualFrame["checks"][number]

const assessBadge = (check: Extract<Frame, { kind: "badge" }>, path: string, theme: Theme): Observation => {
  const bounds = regions.inboxBadge
  const value = readBadge(path, bounds, theme)
  return { element: "Inbox question badge", locator: "Toolbar badge pixels and OCR", bounds,
    visible: value !== null, expected: check.text ?? "Hidden", observed: value ?? "", passed: value === check.text }
}

const assessCount = (check: Extract<Frame, { kind: "count" }>, path: string): Observation => {
  const bounds = regions[check.region]
  const observed = readCount(path, bounds)
  const expected = String(check.value)
  return { element: check.label, locator: check.region + " OCR", bounds,
    visible: observed !== "", expected, observed, passed: observed === expected }
}

const assessControl = (
  check: Extract<Frame, { kind: "radio" | "button" }>, base: Pick<Observation, "element" | "locator" | "bounds" | "visible">, path: string, theme: Theme
): Observation => {
  const { bounds, visible, locator } = base
  const [left] = bounds
  const [, y] = midpoint(bounds)
  const sample: Bounds = check.kind === "radio" ? [left - 24, y - 7, left - 7, y + 7] : [left - 8, y - 5, left - 2, y + 5]
  const active = visible && hasPrimaryFill(path, sample, theme)
  const term = check.kind === "radio" ? "Selected" : "Enabled"
  return { ...base, locator: locator + " and control pixels", bounds: visible ? sample : bounds,
    expected: `${term}: ${check.active}`, observed: `${term}: ${active}`, passed: visible && active === check.active }
}

const assess = (check: Frame, read: ReturnType<typeof reader>, path: string, theme: Theme): Observation => {
  if (check.kind === "badge") return assessBadge(check, path, theme)
  if (check.kind === "count") return assessCount(check, path)
  const [region, label] = check.target
  const lines = read(region)
  const matches = matching(lines, label)
  const hit = matches.at(0)
  const locator = region + " OCR"
  const bounds = hit?.bounds ?? regions[region]
  const visible = hit !== undefined
  const observed = hit?.text ?? ""
  const base = { element: label, locator, bounds, visible }
  switch (check.kind) {
    case "contains": return { ...base, expected: "Visible", observed, passed: visible }
    case "omits": return { ...base, expected: "Hidden", observed, passed: !visible }
    case "once": return { ...base, expected: "One occurrence", observed: matches.length > 1 ? `${observed} (${matches.length} occurrences)` : observed, passed: matches.length === 1 }
    case "clipboard": return { ...base, locator: "X11 clipboard", expected: label, ...clipboard(label) }
    case "beside": {
      const [neighborRegion, neighborLabel] = check.neighbor
      const neighbor = matching(read(neighborRegion), neighborLabel).find(candidate =>
        hit !== undefined && candidate.bounds[0] >= bounds[2] && Math.abs(midpoint(candidate.bounds)[1] - midpoint(bounds)[1]) <= 8)
      return { ...base, expected: "Beside " + neighborLabel,
        bounds: neighbor === undefined ? bounds : [bounds[0], Math.min(neighbor.bounds[1], bounds[1]), neighbor.bounds[2], Math.max(neighbor.bounds[3], bounds[3])],
        observed: neighbor === undefined ? observed : observed + " | " + neighbor.text, passed: neighbor !== undefined }
    }
    case "radio":
    case "button": return assessControl(check, base, path, theme)
  }
}

export const visualObservations = (checks: VisualFrame["checks"], path: string, theme: Theme): readonly [Observation, ...Observation[]] => {
  const read = reader(path)
  const [first, ...rest] = checks
  const observe = (check: VisualFrame["checks"][number]) => assess(check, read, path, theme)
  return [observe(first), ...rest.map(observe)]
}
