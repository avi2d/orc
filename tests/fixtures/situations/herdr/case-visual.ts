import { copyFileSync } from "node:fs"
import { join } from "node:path"
import { command, hasPrimaryFill, ocr } from "./case-image"
import type { Observation } from "./case-result"
import type { Theme } from "./captures"
import { type Bounds, lineRegions, regions, type VisualFrame } from "./case-types"

type Region = keyof typeof regions
type Word = { readonly text: string; readonly raw: string; readonly bounds: Bounds }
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
    rowWords.push(...words(text).map(word => ({ text: word, raw: text, bounds: wordBounds })))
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
    if (group.length !== needle.length || !group.every(({ text }, offset) => text === needle[offset])) return []
    const text = group.filter((word, index) => word.bounds !== group[index - 1]?.bounds).map(word => word.raw).join(" ")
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
  if (input.kind === "inspect") return ["inspect", "no input"]
  if (input.kind === "clickPoint") {
    const [x, y] = input.point
    command(["xdotool", "mousemove", "--window", window, String(x), String(y), "click", "1"])
    return ["click " + input.label, `window point (${x}, ${y})`]
  }
  const [region, label] = input.target
  capture()
  const match = matching(screenLines(path, region), label).at(0)?.bounds
  if (match === undefined) throw new Error(`Cannot locate ${label} in ${region}.`)
  const [x, y] = midpoint(match)
  const move = (left: number) => ["mousemove", "--window", window, String(left), String(y)]
  if (input.kind === "copy") {
    command(["xdotool", ...move(match[0] + 1), "mousedown", "1", "sleep", "0.1",
      ...move(x), "sleep", "0.1", ...move(match[2] + 6), "sleep", "0.1",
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

const assessField = (check: Extract<VisualFrame["checks"][number], { kind: "text" | "duration" }>, path: string): Observation => {
  const { bounds, element, expected } = check
  const observed = ocr(path, bounds, "7").trim()
  const duration = check.kind === "duration"
  const comparable = duration ? observed.replace(/\bO(?=[dhm]\b)/g, "0") : observed
  return {
    element, bounds, expected, observed,
    locator: duration ? "Bounded field OCR (O before a duration unit reads as 0)" : "Bounded field OCR",
    visible: observed !== "", passed: comparable === expected
  }
}

const assess = (check: VisualFrame["checks"][number], read: ReturnType<typeof reader>, path: string, theme: Theme): Observation => {
  if (check.kind === "text" || check.kind === "duration") return assessField(check, path)
  const [region, label] = check.target
  const lines = read(region)
  const matches = matching(lines, label)
  const hit = matches.at(0)
  const locator = region + " OCR"
  const bounds = hit?.bounds ?? regions[region]
  const visible = hit !== undefined
  const observed = matches.map(match => match.text).join("; ")
  const base = { element: label, locator, bounds, visible }
  switch (check.kind) {
    case "contains": return { ...base, expected: "Visible", observed, passed: visible }
    case "omits": return { ...base, expected: "Hidden", observed, passed: !visible }
    case "once": return { ...base, expected: "One occurrence", observed, passed: matches.length === 1 }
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
    case "button": {
      const [left] = bounds
      const [, y] = midpoint(bounds)
      const sample: Bounds = check.kind === "radio" ? [left - 24, y - 7, left - 7, y + 7] : [left - 8, y - 5, left - 2, y + 5]
      const active = visible && hasPrimaryFill(path, sample, theme)
      const term = check.kind === "radio" ? "Selected" : "Enabled"
      return { ...base, locator: locator + " and control pixels", bounds: visible ? sample : bounds,
        expected: `${term}: ${check.active}`, observed: `${term}: ${active}`, passed: visible && active === check.active }
    }
  }
}

export const visualObservations = (checks: VisualFrame["checks"], path: string, theme: Theme): readonly [Observation, ...Observation[]] => {
  const read = reader(path)
  const [first, ...rest] = checks
  const observe = (check: VisualFrame["checks"][number]) => assess(check, read, path, theme)
  return [observe(first), ...rest.map(observe)]
}
