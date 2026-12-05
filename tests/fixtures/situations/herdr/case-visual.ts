import { copyFileSync } from "node:fs"
import { join } from "node:path"
import { command, hasPrimaryFill, ocr, readBadge } from "./case-image"
import type { Observation } from "./case-result"
import type { Theme } from "./captures"
import { countRegions, lineRegions, regions, type Bounds, type Region, type VisualFrame } from "./visual-case"

type OcrWord = { readonly value: string; readonly bounds: Bounds }
type Word = { readonly text: string; readonly source: OcrWord }

const words = (text: string): string[] => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)

const screenLines = (path: string, region: Region): readonly Word[][] => {
  const bounds = regions[region]
  const lines = new Map<string, Word[]>()
  const rows = ocr(path, bounds, Object.hasOwn(lineRegions, region) ? "7" : "11", {
    format: "tsv", digitsOnly: Object.hasOwn(countRegions, region)
  }).split("\n").slice(1)
  for (const row of rows) {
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
    const source: OcrWord = { value: text, bounds: [x1, y1, x2, y2] }
    rowWords.push(...words(text).map(word => ({ text: word, source })))
    lines.set(key, rowWords)
  }
  return [...lines.values()]
}

const readWords = (group: readonly Word[]): string =>
  [...new Set(group.map(({ source }) => source))].map(({ value }) => value).join(" ")

const groupBounds = (group: readonly OcrWord[]): Bounds => [
  Math.min(...group.map(({ bounds }) => bounds[0])),
  Math.min(...group.map(({ bounds }) => bounds[1])),
  Math.max(...group.map(({ bounds }) => bounds[2])),
  Math.max(...group.map(({ bounds }) => bounds[3]))
]

const matching = (lines: readonly Word[][], label: string): readonly OcrWord[] => {
  const needle = words(label)
  if (needle.length === 0) return []
  return lines.flatMap(line => line.flatMap((_word, start) => {
    const group = line.slice(start, start + needle.length)
    return group.length === needle.length && group.every(({ text }, offset) => text === needle[offset])
      ? [{ value: readWords(group), bounds: groupBounds(group.map(({ source }) => source)) }]
      : []
  }))
}

const seen = (found: readonly OcrWord[]): string =>
  found.length === 0 ? "Not found" : found.map(({ value }) => value).join(", ")

const reader = (path: string) => {
  const cache = new Map<Region, readonly Word[][]>()
  return (region: Region) => {
    const lines = cache.get(region) ?? screenLines(path, region)
    cache.set(region, lines)
    return lines
  }
}

const midpoint = (bounds: Bounds): readonly [number, number] =>
  [Math.round((bounds[0] + bounds[2]) / 2), Math.round((bounds[1] + bounds[3]) / 2)]

type Input = VisualFrame["input"]
type Pointed = Extract<Input, { point: unknown }>
type Targeted = Extract<Input, { target: unknown }>
type Described = readonly [string, string]

const keyed = (input: Extract<Input, { kind: "key" | "typeKeys" }>, window: string): Described => {
  if (input.kind === "key") {
    command(["xdotool", "key", "--window", window, "--clearmodifiers", input.chord])
    return ["press " + input.chord, "X11 key event to the App window"]
  }
  command(["xdotool", "type", "--window", window, "--delay", "40", input.text])
  if (input.enter) command(["xdotool", "key", "--window", window, "Return"])
  return ["type " + JSON.stringify(input.text) + (input.enter ? " and press Return" : ""), "X11 key events to the App window"]
}

const pointed = (input: Pointed, window: string): Described => {
  const [x, y] = input.point
  command(["xdotool", "mousemove", "--window", window, String(x), String(y), "click", "1"])
  const locator = `window point (${x}, ${y})`
  if (input.kind === "type") {
    command(["xdotool", "type", "--clearmodifiers", "--delay", "12", "--", input.text])
    return [`type "${input.text}" into ${input.label}`, locator]
  }
  if (input.kind === "clear") {
    command(["xdotool", "key", "--clearmodifiers", "ctrl+a", "BackSpace"])
    return ["clear " + input.label, locator]
  }
  return ["click " + input.label, locator]
}

const targeted = (
  input: Targeted, path: string, window: string, capture: () => void, appHome: string, beforeInput: () => void
): Described => {
  const [region, label] = input.target
  capture()
  const match = matching(screenLines(path, region), label).at(0)
  if (match === undefined) throw new Error(`Cannot locate ${label} in ${region}.`)
  const { bounds } = match
  const [x, y] = midpoint(bounds)
  const move = (left: number) => ["mousemove", "--window", window, String(left), String(y)]
  beforeInput()
  if (input.kind === "copy") {
    command(["xdotool", ...move(bounds[0] + 1), "mousedown", "1", "sleep", "0.1",
      ...move(x), "sleep", "0.1", ...move(bounds[2] + 6), "sleep", "0.1",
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

export const visualInput = (
  input: Input, path: string, window: string, capture: () => void, appHome: string, beforeInput: () => void
): Described => {
  if (input.kind === "inspect") {
    beforeInput()
    return ["inspect", "no input"]
  }
  if (input.kind === "key" || input.kind === "typeKeys") {
    beforeInput()
    return keyed(input, window)
  }
  if ("point" in input) {
    beforeInput()
    return pointed(input, window)
  }
  return targeted(input, path, window, capture, appHome, beforeInput)
}

const clipboard = (expected: string): Pick<Observation, "observed" | "passed"> => {
  try {
    const observed = command(["xclip", "-out", "-selection", "clipboard"]).toString().trim()
    return { observed, passed: words(observed).join(" ") === words(expected).join(" ") }
  } catch {
    return { observed: "No text available on the X11 clipboard", passed: false }
  }
}

type Check = VisualFrame["checks"][number]
type Base = Pick<Observation, "element" | "locator" | "bounds" | "visible">
type Neighbor = Extract<Check, { neighbor: unknown }>["neighbor"]

const assessBlank = (check: Extract<Check, { kind: "blank" }>, read: ReturnType<typeof reader>): Observation => {
  const row = read(check.region).find(candidate => candidate.length > 0) ?? []
  const visible = row.length > 0
  return { element: check.element, locator: check.region + " OCR", bounds: regions[check.region],
    expected: "No row text", observed: readWords(row), visible, passed: !visible }
}

const besideObservation = (
  neighbors: Neighbor, read: ReturnType<typeof reader>, hit: OcrWord | undefined, base: Base, first: readonly OcrWord[],
): Observation => {
  const [neighborRegion, neighborLabel] = neighbors
  const { bounds, visible } = base
  const neighbor = matching(read(neighborRegion), neighborLabel).find(({ bounds: candidate }) =>
    hit !== undefined && candidate[0] >= hit.bounds[2] && Math.abs(midpoint(candidate)[1] - midpoint(hit.bounds)[1]) <= 8)
  return { ...base, expected: "Beside " + neighborLabel,
    bounds: neighbor === undefined ? bounds : groupBounds([neighbor, hit ?? neighbor]),
    observed: neighbor !== undefined ? seen([...first, neighbor]) :
      visible ? neighborLabel + " not beside " + seen(first) : seen(first),
    passed: neighbor !== undefined }
}

const largerObservation = (
  neighbors: Neighbor, read: ReturnType<typeof reader>, hit: OcrWord | undefined, base: Base, first: readonly OcrWord[],
): Observation => {
  const [neighborRegion, neighborLabel] = neighbors
  const { bounds, element, locator, visible } = base
  const neighbor = matching(read(neighborRegion), neighborLabel).at(0)
  const height = bounds[3] - bounds[1]
  const bodyHeight = neighbor === undefined ? 0 : neighbor.bounds[3] - neighbor.bounds[1]
  const measured = (found: boolean, value: number) => found ? value + " px" : "not found"
  const compared = hit === undefined || neighbor === undefined ? [] : [hit, neighbor]
  return { ...base, expected: "Taller than " + neighborLabel,
    locator: locator + " glyph heights (" + element + ": " + measured(visible, height) + "; " +
      neighborLabel + ": " + measured(neighbor !== undefined, bodyHeight) + ")",
    bounds: compared.length === 0 ? bounds : groupBounds(compared),
    observed: seen(neighbor === undefined ? first : [...first, neighbor]),
    passed: visible && bodyHeight > 0 && height >= bodyHeight * 1.5 }
}

const assessBadge = (check: Extract<Check, { kind: "badge" }>, path: string, theme: Theme): Observation => {
  const bounds = regions.inboxBadge
  const value = readBadge(path, bounds, theme)
  return { element: "Inbox question badge", locator: "Toolbar badge pixels and OCR", bounds,
    visible: value !== null, expected: check.text ?? "Hidden", observed: value ?? "", passed: value === check.text }
}

const controlObservation = (
  check: Extract<Check, { kind: "radio" | "button" }>, path: string, theme: Theme, base: Base,
): Observation => {
  const { bounds, visible, locator } = base
  const [left] = bounds
  const [, y] = midpoint(bounds)
  const sample: Bounds = check.kind === "radio" ? [left - 24, y - 7, left - 7, y + 7] : [left - 8, y - 5, left - 2, y + 5]
  const active = visible && hasPrimaryFill(path, sample, theme)
  const term = check.kind === "radio" ? "Selected" : "Enabled"
  return { ...base, locator: locator + " and control pixels", bounds: visible ? sample : bounds,
    expected: term + ": " + check.active, observed: term + ": " + active, passed: visible && active === check.active }
}

const thinStrokes = (text: string) => text.replace(/[iIl!|]/g, "l")
const fieldReadings = {
  text: { locator: "Bounded field OCR", comparable: (text: string) => text },
  duration: { locator: "Bounded field OCR (O before a duration unit reads as 0)", comparable: (text: string) => text.replace(/\bO(?=[dhm]\b)/g, "0") },
  keys: { locator: "Bounded field OCR (i, I, l, ! and | read as one thin stroke)", comparable: thinStrokes }
} as const

const assessField = (check: Extract<Check, { kind: keyof typeof fieldReadings }>, path: string): Observation => {
  const { bounds, element, expected } = check
  const observed = ocr(path, bounds, "7").trim()
  const { locator, comparable } = fieldReadings[check.kind]
  return { element, bounds, expected, observed, locator, visible: observed !== "", passed: comparable(observed) === comparable(expected) }
}

const assess = (check: Check, read: ReturnType<typeof reader>, path: string, theme: Theme): Observation => {
  if (check.kind === "blank") return assessBlank(check, read)
  if (check.kind === "badge") return assessBadge(check, path, theme)
  if (check.kind === "text" || check.kind === "duration" || check.kind === "keys") return assessField(check, path)
  const [region, label] = check.target
  const lines = read(region)
  const matches = matching(lines, label)
  const hit = matches.at(0)
  const locator = region + " OCR"
  const bounds = hit?.bounds ?? regions[region]
  const visible = hit !== undefined
  const first = matches.slice(0, 1)
  const observed = seen(first)
  const base = { element: label, locator, bounds, visible }
  switch (check.kind) {
    case "equals": {
      const value = lines.map(readWords).join(" ")
      return { ...base, element: check.element, visible: value !== "", expected: label, observed: value, passed: value === label }
    }
    case "contains": return { ...base, expected: "Visible", observed, passed: visible }
    case "omits": return { ...base, expected: "Hidden", observed, passed: !visible }
    case "once": return { ...base, expected: "One occurrence",
      observed: matches.length > 1 ? `${seen(matches)} (${matches.length} occurrences)` : observed, passed: matches.length === 1 }
    case "clipboard": return { ...base, locator: "X11 clipboard", expected: label, ...clipboard(label) }
    case "beside": return besideObservation(check.neighbor, read, hit, base, first)
    case "larger": return largerObservation(check.neighbor, read, hit, base, first)
    case "below": {
      const [neighborRegion, neighborLabel] = check.neighbor
      const above = matching(read(neighborRegion), neighborLabel).at(0)
      const passed = hit !== undefined && above !== undefined && above.bounds[3] <= hit.bounds[1]
      return { ...base, expected: "Below " + neighborLabel,
        bounds: above === undefined || hit === undefined ? bounds : groupBounds([above, hit]),
        observed: seen([...(above === undefined ? [] : [above]), ...first]), passed }
    }
    case "radio":
    case "button": return controlObservation(check, path, theme, base)
  }
}

export const visualObservations = (checks: VisualFrame["checks"], path: string, theme: Theme): readonly [Observation, ...Observation[]] => {
  const read = reader(path)
  const [first, ...rest] = checks
  const observe = (check: Check) => assess(check, read, path, theme)
  return [observe(first), ...rest.map(observe)]
}
