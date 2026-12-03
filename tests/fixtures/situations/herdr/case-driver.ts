import { copyFile, readFile, rename } from "node:fs/promises"
import { join } from "node:path"
import { Schema } from "effect"
import { decodeCase, decodeReply, type NativeCase, type SavedExchange } from "./case-schema"

type Action = NativeCase["steps"][number]["action"]
type Assertion = NativeCase["steps"][number]["expect"][number]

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

const point = (action: Action): readonly [number, number] => {
  switch (action.kind) {
    case "open-agents": return [192, 44]
    case "select-run": return [140, 211]
    case "open-thread": return [410, 176]
    case "expand-answer": return [433, 236]
  }
}

const matches = (expect: Assertion, read: ReturnType<typeof readImage>, reply: SavedExchange): boolean => {
  switch (expect.kind) {
    case "run-listed": return read("runRow").includes(expect.label)
    case "run-stopped": return read("runId").includes(expect.id) && /^stopped\b/.test(read("status"))
    case "answer-heading": return read("heading") === normalize("You chose: " + reply.answer)
    case "question-hidden": return !read("question").includes(normalize(reply.question)) && !read("detail").includes(normalize(reply.question))
    case "question-inside-answer": return read("question").includes(normalize(reply.question))
    case "no-delivery": return !/\b(deliver\w*|relay\w*|sent)\b/.test(read("detail"))
  }
}

const scratchApp = () => {
  const [casePath, replyPath] = process.argv.slice(2)
  const { SCRATCH_APP_BIN: app, SCRATCH_APP_PID: pid, SCRATCH_APP_OUTPUT: out, SCRATCH_APP_THEME: theme, HERDR_APP_HOME: home } = process.env
  if (!casePath || !replyPath || !app || !pid || !out || !home || (theme !== "graphite" && theme !== "paper")) {
    throw new Error("Run the native driver inside the verified scratch App.")
  }
  return { casePath, replyPath, app, pid, out, home, theme }
}

const settle = async (step: NativeCase["steps"][number], screenshot: string, capture: () => void, reply: SavedExchange) => {
  const deadline = Date.now() + 6_000
  let failed: Assertion | undefined
  do {
    capture()
    const read = readImage(screenshot)
    failed = step.expect.find((assertion) => !matches(assertion, read, reply))
    if (failed === undefined) break
    await Bun.sleep(120)
  } while (Date.now() < deadline)
  return failed
}

const main = async (): Promise<void> => {
  const { casePath, replyPath, app, pid, out, home, theme } = scratchApp()
  const test = decodeCase(await readFile(casePath, "utf8"))
  const reply = decodeReply(await readFile(replyPath, "utf8"))
  const ready = Bun.file(join(home, "fixture-ready"))
  const startingViewReady = () => ready.text().then((value) => value === theme, () => false)
  for (let poll = 0; poll < 100 && !(await startingViewReady()); poll++) await Bun.sleep(100)
  if (!(await startingViewReady())) throw new Error("The scratch App did not confirm its starting view and theme.")
  const windows = command(["xdotool", "search", "--onlyvisible", "--pid", pid]).toString().trim().split("\n")
  if (windows.length !== 1 || !/^[0-9]+$/.test(windows[0])) throw new Error("The scratch App needs one owned window.")
  const window = windows[0]
  const versions = {
    app: process.env["SCRATCH_APP_VERSION"] ?? "",
    core: process.env["SCRATCH_APP_CORE_VERSION"] ?? "",
    bun: Bun.version,
    font: command(["fc-match", "--format", "%{family} %{style}\\n", "sans-serif"]).toString().trim()
  }
  await Bun.write(join(out, "versions.json"), JSON.stringify(versions))
  const screenshot = "/lab/frame.png"
  const capture = () => command([app, "shot", screenshot])

  for (const [index, step] of test.steps.entries()) {
    if (step.action.kind === "select-run" && !readImage(screenshot)("runRow").includes(step.action.label)) {
      throw new Error("The requested run is not in the row the driver can click.")
    }
    const [x, y] = point(step.action)
    command(["xdotool", "mousemove", "--window", window, String(x), String(y), "click", "1"])
    command(["xdotool", "mousemove", "--window", window, "1100", "600"])
    const failed = await settle(step, screenshot, capture, reply)
    if (failed !== undefined) {
      await copyFile(screenshot, join(out, "failure.png"))
      await Bun.write(join(out, "assertion.json"), JSON.stringify({ step: index + 1, assertion: failed.kind }))
      process.exitCode = 1
      return
    }
    if (step.checkpoint !== undefined) {
      appStatus(command([app, "status"]).toString())
      await rename(screenshot, join(out, step.checkpoint + ".png"))
    }
  }
}

if (import.meta.main) await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
