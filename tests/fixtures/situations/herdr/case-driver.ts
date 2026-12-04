import { join } from "node:path"
import { Schema } from "effect"
import { themes } from "./captures"
import { decodeReply, type SavedExchange } from "./case-schema"
import type { Frame, Observation } from "./case-result"
import { evidenceName, pilotSteps, runId, runLabel } from "./pilot"

const cropForOcr = `
import sys
from PIL import Image, ImageOps, ImageStat

image = Image.open(sys.argv[1])
if image.size != (1400, 900):
    sys.exit("The native case needs a 1400 by 900 frame.")
image = ImageOps.autocontrast(image.convert("L").crop(tuple(map(int, sys.argv[2:]))))
if ImageStat.Stat(image).median[0] < 128:
    image = ImageOps.invert(image)
image = image.resize((image.width * 3, image.height * 3), Image.BICUBIC)
ImageOps.expand(image, border=24, fill=255).save(sys.stdout.buffer, "PNG")
`

const regions = {
  runRow: [51, 199, 290, 224],
  runId: [453, 133, 560, 156],
  status: [398, 106, 720, 129],
  heading: [444, 215, 1040, 247],
  question: [443, 247, 1050, 276],
  detail: [376, 201, 1390, 875]
} as const

const appStatus = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({
  layout: Schema.Literal("orc"), errors: Schema.Tuple([]), overlays: Schema.Tuple([])
})))

const isTheme = Schema.is(Schema.Literals(themes))

const normalize = (value: string): string => value.toLowerCase().replace(/\s+/g, " ").trim()

const command = (args: readonly string[], stdin?: Uint8Array): Buffer => {
  const result = Bun.spawnSync(["timeout", "5s", ...args], { stdin, stdout: "pipe", stderr: "pipe" })
  if (result.exitCode !== 0) throw new Error(args[0] + " failed: " + result.stderr.toString().trim())
  return result.stdout
}

const readImage = (path: string) => {
  const seen = new Map<keyof typeof regions, string>()
  return (region: keyof typeof regions): string => {
    const prior = seen.get(region)
    if (prior !== undefined) return prior
    const png = command(["python3", "-c", cropForOcr, path, ...regions[region].map(String)])
    const text = normalize(command(["tesseract", "stdin", "stdout", "--psm", region === "detail" ? "11" : "7"], png).toString())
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
type Reading = Pick<Observation, "visible" | "passed">
type Nonempty<T> = readonly [T, ...T[]]

const observe = (read: ReturnType<typeof readImage>) =>
  ({ element, region, expected }: Target, assess: (value: string) => Reading): Observation => {
    const observed = read(region)
    return { element, locator: region + " OCR", bounds: regions[region], expected, observed, ...assess(observed) }
  }

const textMatches = (matches: (value: string) => boolean) => (value: string): Reading =>
  ({ visible: value !== "", passed: matches(value) })

const presence = (matches: (value: string) => boolean, expectedVisible: boolean) => (value: string): Reading => {
  const visible = matches(value)
  return { visible, passed: visible === expectedVisible }
}

const check = (kind: Check, read: ReturnType<typeof readImage>, reply: SavedExchange): Nonempty<Observation> => {
  const capture = observe(read)
  const question = (value: string) => value.includes(normalize(reply.question))
  const answer = "You chose: " + reply.answer
  switch (kind) {
    case "runListed": return [capture({ element: "Run row", region: "runRow", expected: runLabel },
      textMatches((value) => value.includes(runLabel)))]
    case "runId": return [capture({ element: "Run ID", region: "runId", expected: runId },
      textMatches((value) => value.includes(runId)))]
    case "stopped": return [capture({ element: "Run status", region: "status", expected: "Starts with Stopped" },
      textMatches((value) => /^stopped\b/.test(value)))]
    case "answerHeading": return [capture({ element: "Answer heading", region: "heading", expected: answer },
      textMatches((value) => value === normalize(answer)))]
    case "questionHidden": return [
      capture({ element: "Question under the answer", region: "question", expected: "Hidden" }, presence(question, false)),
      capture({ element: "Question in Thread", region: "detail", expected: "Hidden" }, presence(question, false))
    ]
    case "questionInside": return [capture({ element: "Question under the answer", region: "question", expected: reply.question },
      presence(question, true))]
    case "noDelivery": return [capture({ element: "Delivery claim", region: "detail", expected: "None" },
      presence((value) => /\b(deliver\w*|relay\w*|sent)\b/.test(value), false))]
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

const settle = async (checks: Nonempty<Check>, screenshot: string, capture: () => void, reply: SavedExchange) => {
  const deadline = Date.now() + 6_000
  const inspect = () => {
    capture()
    const read = readImage(screenshot)
    const [head, ...tail] = checks
    return [...check(head, read, reply), ...tail.flatMap((kind) => check(kind, read, reply))] as const
  }
  let observations = inspect()
  while (observations.some(({ passed }) => !passed) && Date.now() < deadline) {
    await Bun.sleep(120)
    observations = inspect()
  }
  return observations
}

const record = async (step: Step, number: number, frame: number, app: ReturnType<typeof scratchApp>, window: string, reply: SavedExchange) => {
  const [x, y] = targets[step.click]
  const screenshot = "/lab/frame.png"
  if (step.click === "runRow" && !readImage(screenshot)("runRow").includes(runLabel)) {
    throw new Error("The requested run is not in the row the driver can click.")
  }
  const startedAt = new Date().toISOString()
  const started = performance.now()
  command(["xdotool", "mousemove", "--window", window, String(x), String(y), "click", "1"])
  command(["xdotool", "mousemove", "--window", window, "1100", "600"])
  const rejecting = (kind: Check): Check => app.mode === "reject" && kind === "questionHidden" ? "questionInside" : kind
  const [firstKind, ...otherKinds] = step.checks
  const checks = await settle([rejecting(firstKind), ...otherKinds.map(rejecting)], screenshot, () => command([app.app, "shot", screenshot]), reply)
  const evidence = evidenceName(number, frame, app.theme)
  const boxes = [...new Set(checks.map(({ bounds }) => bounds))]
  appStatus(command([app.app, "status"]).toString())
  command(["python3", "-c", outline, screenshot, join(app.out, evidence), JSON.stringify(boxes)])
  const reading = {
    step: number, frame, action: "click " + step.click, locator: `window point (${x}, ${y})`, checks,
    startedAt, durationMs: Math.round(performance.now() - started)
  } satisfies Frame
  await Bun.write(join(app.out, evidence.replace(/\.png$/, ".json")), JSON.stringify(reading))
  return checks.every(({ passed }) => passed)
}

const main = async (): Promise<void> => {
  const app = scratchApp()
  const reply = decodeReply(await Bun.file(app.replyPath).text())
  const ready = Bun.file(join(app.home, "fixture-ready"))
  const startingViewReady = () => ready.text().then((value) => value === app.theme, () => false)
  for (let poll = 0; poll < 100 && !(await startingViewReady()); poll++) await Bun.sleep(100)
  if (!(await startingViewReady())) throw new Error("The scratch App did not confirm its starting view and theme.")
  const windows = command(["xdotool", "search", "--onlyvisible", "--pid", app.pid]).toString().trim().split("\n")
  if (windows.length !== 1 || !/^[0-9]+$/.test(windows[0])) throw new Error("The scratch App needs one owned window.")

  for (const [index, step] of pilotSteps.entries()) {
    for (const [frame, action] of step.entries()) {
      if (!(await record(action, index + 1, frame + 1, app, windows[0], reply))) {
        process.exitCode = 1
        return
      }
    }
  }
}

if (import.meta.main) await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
