import { writeFileSync } from "node:fs"
import { copyFile } from "node:fs/promises"
import { join } from "node:path"
import { phaseFile, unknownReadsFile } from "../routes"
import { Schema } from "effect"
import type { Stage } from "../manifest"
import { themes } from "./captures"
import { decodeReply, type SavedExchange } from "./case-schema"
import type { Frame, Observation } from "./case-result"
import { command, ocr } from "./case-image"
import { visualInput, visualObservations } from "./case-visual"
import { settle } from "./case-settle"
import { caseRuns, nativeCase } from "./native-cases"
import type { VisualFrame } from "./visual-case"
import { evidenceName, pilotSteps, runId, runLabel } from "./pilot"

const regions = {
  runRow: [51, 199, 290, 224],
  runId: [453, 133, 560, 156],
  status: [398, 106, 720, 129],
  heading: [444, 215, 1040, 247],
  question: [443, 247, 1050, 276],
  detail: [376, 201, 1390, 875]
} as const

const appStatus = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({
  layout: Schema.Literal("orc"), errors: Schema.Tuple([]), overlays: Schema.Array(Schema.Unknown)
})))

const checkStatus = (text: string, dialogOpen: boolean): void => {
  const { overlays } = appStatus(text)
  if (overlays.length !== (dialogOpen ? 1 : 0)) {
    throw new Error("The App shows " + String(overlays.length) + " overlays; this frame expects " + (dialogOpen ? "one dialog." : "none."))
  }
}

const isTheme = Schema.is(Schema.Literals(themes))

const normalize = (value: string): string => value.toLowerCase().replace(/\s+/g, " ").trim()

const readImage = (path: string) => {
  const seen = new Map<keyof typeof regions, string>()
  return (region: keyof typeof regions): string => {
    const prior = seen.get(region)
    if (prior !== undefined) return prior
    const text = normalize(ocr(path, regions[region], region === "detail" ? "11" : "7"))
    seen.set(region, text)
    return text
  }
}

const targets = {
  agentsTab: [192, 44],
  runRow: [140, 211],
  threadTab: [410, 176],
  answerDisclosure: [433, 236]
} as const

type Region = keyof typeof regions
type Step = (typeof pilotSteps)[number][number]
type Check = Step["checks"][number]

type Target = { readonly element: string; readonly region: Region; readonly expected: string }
type Reading = Pick<Observation, "visible" | "passed" | "observed">
type Nonempty<T> = readonly [T, ...T[]]

const observe = (read: ReturnType<typeof readImage>) =>
  ({ element, region, expected }: Target, assess: (value: string) => Reading): Observation => {
    return { element, locator: region + " OCR", bounds: regions[region], expected, ...assess(read(region)) }
  }

const presence = (match: (value: string) => string, expectedVisible = true) => (value: string): Reading => {
  const found = match(value)
  const visible = found !== ""
  return { observed: visible ? found : "Not found", visible, passed: visible === expectedVisible }
}

const phrase = (text: string) => (value: string): string => {
  const expected = normalize(text)
  return value.includes(expected) ? expected : ""
}

const check = (kind: Check, read: ReturnType<typeof readImage>, reply: SavedExchange): Nonempty<Observation> => {
  const capture = observe(read)
  const question = phrase(reply.question)
  const answer = "You chose: " + reply.answer
  switch (kind) {
    case "runListed": return [capture({ element: "Run row", region: "runRow", expected: runLabel },
      presence(phrase(runLabel)))]
    case "runId": return [capture({ element: "Run ID", region: "runId", expected: runId },
      presence(phrase(runId)))]
    case "stopped": return [capture({ element: "Run status", region: "status", expected: "Starts with Stopped" },
      presence((value) => value.match(/^stopped\b/)?.[0] ?? ""))]
    case "answerHeading": return [capture({ element: "Answer heading", region: "heading", expected: answer },
      (value) => ({ observed: value, visible: value !== "", passed: value === normalize(answer) }))]
    case "questionHidden": return [
      capture({ element: "Question under the answer", region: "question", expected: "Hidden" }, presence(question, false)),
      capture({ element: "Question in Thread", region: "detail", expected: "Hidden" }, presence(question, false))
    ]
    case "questionInside": return [capture({ element: "Question under the answer", region: "question", expected: reply.question },
      presence(question, true))]
    case "noDelivery": return [capture({ element: "Delivery claim", region: "detail", expected: "None" },
      presence((value) => value.match(/\b(deliver\w*|relay\w*|sent)\b/)?.[0] ?? "", false))]
  }
}

const outline = `
import json, sys
from PIL import Image, ImageDraw

image = Image.open(sys.argv[1]).convert("RGB")
draw = ImageDraw.Draw(image)
for x1, y1, x2, y2 in json.loads(sys.argv[3]):
    draw.rectangle((x1 - 2, y1 - 2, x2 + 2, y2 + 2), outline="#111827", width=4)
    draw.rectangle((x1, y1, x2, y2), outline="#ffb000", width=2)
image.save(sys.argv[2])
`

const scratchApp = () => {
  const [replyPath, mode] = process.argv.slice(2)
  const { SCRATCH_APP_BIN: app, SCRATCH_APP_PID: pid, SCRATCH_APP_OUTPUT: out, SCRATCH_APP_THEME: theme, HERDR_APP_HOME: home } = process.env
  if (!replyPath || !app || !pid || !out || !home || !isTheme(theme) ||
    (mode !== "case" && mode !== "reject")) {
    throw new Error("Run the native driver inside the verified scratch App.")
  }
  return { replyPath, app, pid, out, home, theme, mode }
}

type Input = (capture: () => void, path: string) => readonly [action: string, locator: string]
type Inspect = (path: string) => Nonempty<Observation>

const record = async (
  input: Input, inspect: Inspect, number: number, frame: number, app: ReturnType<typeof scratchApp>, window: string, minimumMs = 0, withinMs?: number, dialogOpen = false
) => {
  const screenshot = "/lab/frame.png"
  const startedAt = new Date().toISOString()
  const started = performance.now()
  const capture = () => { command([app.app, "shot", screenshot]) }
  const [action, locator] = input(capture, screenshot)
  command(["xdotool", "mousemove", "--window", window, "1300", "600"])
  const checks = await settle(() => {
    capture()
    return inspect(screenshot)
  }, minimumMs, withinMs)
  const evidence = evidenceName(number, frame, app.theme)
  const boxes = [...new Set(checks.map(({ bounds }) => bounds))]
  checkStatus(command([app.app, "status"]).toString(), dialogOpen)
  command(["python3", "-c", outline, screenshot, join(app.out, evidence), JSON.stringify(boxes)])
  const reading = {
    step: number, frame, action, locator, checks,
    startedAt, durationMs: Math.round(performance.now() - started)
  } satisfies Frame
  await Bun.write(join(app.out, evidence.replace(/\.png$/, ".json")), JSON.stringify(reading))
  const failed = checks.filter(({ passed }) => !passed)
  for (const { element, expected, observed } of failed) console.error(`${element}: expected ${expected}; saw ${observed}`)
  return failed.length === 0
}

const runPilot = async (app: ReturnType<typeof scratchApp>, window: string) => {
  const reply = decodeReply(await Bun.file(app.replyPath).text())
  const rejecting = (kind: Check): Check => app.mode === "reject" && kind === "questionHidden" ? "questionInside" : kind
  for (const [index, step] of pilotSteps.entries()) {
    for (const [frame, action] of step.entries()) {
      const input: Input = (_capture, screenshot) => {
        const [x, y] = targets[action.click]
        if (action.click === "runRow" && !readImage(screenshot)("runRow").includes(runLabel)) {
          throw new Error("The requested run is not in the row the driver can click.")
        }
        command(["xdotool", "mousemove", "--window", window, String(x), String(y), "click", "1"])
        return ["click " + action.click, `window point (${x}, ${y})`]
      }
      const inspect: Inspect = (screenshot) => {
        const read = readImage(screenshot)
        const [head, ...tail] = action.checks
        return [...check(rejecting(head), read, reply), ...tail.flatMap(kind => check(rejecting(kind), read, reply))]
      }
      if (!(await record(input, inspect, index + 1, frame + 1, app, window))) return false
    }
  }
  return true
}

const runVisual = async (
  steps: readonly (readonly VisualFrame[])[], offset: number, stage: Stage, app: ReturnType<typeof scratchApp>, window: string
) => {
  for (const [index, step] of steps.entries()) {
    for (const [frame, action] of step.entries()) {
      const advance = () => {
        if (action.phase !== undefined) writeFileSync(join(app.home, phaseFile), String(action.phase))
      }
      const input: Input = (capture, path) => {
        const [description, locator] = visualInput(action.input, path, window, capture, app.home, advance)
        return [offset > 0 && index === 0 && frame === 0 ? "reopen with the " + stage + " fixture, then " + description : description, locator]
      }
      const inspect: Inspect = path => visualObservations(action.checks, path, app.theme)
      const minimumMs = action.checks.some(item => item.kind === "badge" && item.text === null) ? 11_000 : 0
      if (!(await record(input, inspect, offset + index + 1, frame + 1, app, window, minimumMs, action.withinMs, action.dialogOpen === true))) return false
    }
  }
  return true
}

const main = async (): Promise<void> => {
  const app = scratchApp()
  const selected = nativeCase((await Bun.file(join(app.home, "case-id")).text()).trim())
  const ready = Bun.file(join(app.home, "fixture-ready"))
  const startingViewReady = () => ready.text().then((value) => value === app.theme, () => false)
  for (let poll = 0; poll < 100 && !(await startingViewReady()); poll++) await Bun.sleep(100)
  if (!(await startingViewReady())) throw new Error("The scratch App did not confirm its starting view and theme.")
  const windows = command(["xdotool", "search", "--onlyvisible", "--pid", app.pid]).toString().trim().split("\n")
  if (windows.length !== 1 || !/^[0-9]+$/.test(windows[0])) throw new Error("The scratch App needs one owned window.")

  try {
    if (selected.driver === "pilot") {
      if (!(await runPilot(app, windows[0]))) process.exitCode = 1
      return
    }
    const stage = (await Bun.file(join(app.home, "case-stage")).text()).trim()
    const run = selected.runs.find((candidate) => candidate.stage === stage)
    if (run === undefined) throw new Error("No visual run for fixture stage " + stage + ".")
    const offset = caseRuns(selected).find((candidate) => candidate.stage === stage)?.offset ?? 0
    if (!(await runVisual(run.steps, offset, run.stage, app, windows[0]))) process.exitCode = 1
  } finally {
    const unknownReads = join(app.home, unknownReadsFile)
    if (await Bun.file(unknownReads).exists()) await copyFile(unknownReads, join(app.out, unknownReadsFile))
  }
}

if (import.meta.main) await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
