import { type Bounds, command, hasPrimaryFill, ocr } from "./case-image"
import type { Observation } from "./case-result"
import type { Theme } from "./captures"
import { lineRegions, regions, type VisualFrame } from "./native-cases"

type Region = keyof typeof regions
type Word = { readonly text: string; readonly token: string; readonly bounds: Bounds }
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
    const tokenBounds = [x1, y1, x2, y2] as const
    rowWords.push(...words(text).map(word => ({ text: word, token: text, bounds: tokenBounds })))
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
    if (group.length === 0 || group.length !== needle.length || !group.every(({ text }, offset) => text === needle[offset])) return []
    const tokens = group.filter((word, index) => index === 0 || word.bounds !== group[index - 1]?.bounds)
    return [{ text: tokens.map(({ token }) => token).join(" "), bounds: groupBounds(group) }]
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

export const visualInput = (input: VisualFrame["input"], path: string, window: string, capture: () => void): readonly [string, string] => {
  if (input.kind === "inspect") return ["inspect visible card", "no input"]
  if ("point" in input) {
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
    command(["xdotool", ...move(x), "click", "1"])
  }
  return [input.kind + " " + label, `window point (${x}, ${y}) from ${region} OCR`]
}

const clipboard = (expected: string): Pick<Observation, "observed" | "passed"> => {
  try {
    const observed = command(["xclip", "-out", "-selection", "clipboard"]).toString().trim()
    return { observed, passed: words(observed).join(" ") === words(expected).join(" ") }
  } catch {
    return { observed: "No text available on the X11 clipboard", passed: false }
  }
}

const assess = (check: VisualFrame["checks"][number], read: ReturnType<typeof reader>, path: string, theme: Theme): Observation => {
  if (check.kind === "blank") {
    const line = read(check.region).find(line => line.length > 0) ?? []
    const observed = line.filter((word, index) => index === 0 || word.bounds !== line[index - 1]?.bounds)
      .map(({ token }) => token).join(" ")
    const visible = line.length > 0
    return { element: check.element, locator: check.region + " OCR", bounds: regions[check.region],
      expected: "No row text", observed, visible, passed: !visible }
  }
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
      const neighbor = matching(read(neighborRegion), neighborLabel).map(match => match.bounds).find(candidate =>
        visible && candidate[0] >= bounds[2] && Math.abs(midpoint(candidate)[1] - midpoint(bounds)[1]) <= 8)
      return { ...base, expected: "Beside " + neighborLabel,
        bounds: neighbor === undefined ? bounds : [bounds[0], Math.min(neighbor[1], bounds[1]), neighbor[2], Math.max(neighbor[3], bounds[3])],
        observed, passed: neighbor !== undefined }
    }
    case "larger": {
      const [neighborRegion, neighborLabel] = check.neighbor
      const neighbor = matching(read(neighborRegion), neighborLabel).at(0)
      const height = bounds[3] - bounds[1]
      const bodyHeight = neighbor === undefined ? 0 : neighbor.bounds[3] - neighbor.bounds[1]
      return { ...base, locator: locator + " and glyph height", expected: "Taller than " + neighborLabel,
        observed, passed: visible && bodyHeight > 0 && height >= bodyHeight * 1.5 }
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
