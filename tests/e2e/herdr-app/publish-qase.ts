import { lstat, readFile } from "node:fs/promises"
import { join } from "node:path"
import { Schema } from "effect"
import { decodeCaseResult, ordinal, type Frame, type ThemeResult } from "../../fixtures/situations/herdr/case-result"
import { caseId, caseNumber, evidenceName, pilotSteps, project } from "../../fixtures/situations/herdr/pilot"
import { checkCase, qaseClient, QaseReportError, response } from "./qase"

const hash = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]+$/))
const readRunId = response(Schema.Struct({ id: ordinal }))
const readUploads = response(Schema.Array(Schema.Struct({ filename: Schema.String, hash })))
const readResultHash = response(Schema.Struct({ case_id: Schema.Literal(caseNumber), hash }))
const readPostedResult = response(Schema.Struct({
  case_id: Schema.Literal(caseNumber), status: Schema.String,
  steps: Schema.Array(Schema.Struct({
    status: Schema.Int, comment: Schema.String,
    attachments: Schema.optional(Schema.Array(Schema.Struct({ filename: Schema.String })))
  }))
}))
const readAccepted = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ status: Schema.Literal(true) })))

const expectedFrames = pilotSteps.flatMap((actions, step) => actions.map((_, frame) => ({ step: step + 1, frame: frame + 1 })))

const validTheme = ({ outcome, frames }: ThemeResult): boolean => {
  const failure = frames.findIndex(({ checks }) => checks.some(({ passed }) => !passed))
  if (frames.some(({ step, frame }, index) => {
    const expected = expectedFrames[index]
    return expected === undefined || step !== expected.step || frame !== expected.frame
  })) return false
  if (outcome === "assertion-failed") return failure >= 0 && failure === frames.length - 1
  return failure === -1 && (outcome !== "passed" || frames.length === expectedFrames.length)
}

const describeFrame = ({ action, locator, checks }: Frame): string => [
  "Action: " + action,
  "Locator: " + locator,
  ...checks.map(({ property, locator, observed, passed }) =>
    `${passed ? "Pass" : "Fail"}: ${property} at ${locator}. Observed: ${JSON.stringify(observed)}`)
].join("\n")

const stepEvidence = (number: number, themes: readonly ThemeResult[]) => {
  const readings = themes.map(({ frames, theme, outcome }) => ({ theme, outcome, frames: frames.filter(({ step }) => step === number) }))
  const names = readings.flatMap(({ theme, frames }) => frames.map(({ step, frame }) => evidenceName(step, frame, theme)))
  const comment = readings.map(({ theme, frames, outcome }) => {
    const title = theme === "graphite" ? "Graphite" : "Paper"
    return title + "\n" + (frames.length === 0 ? "Not reached (" + outcome + ")." : frames.map(describeFrame).join("\n\n"))
  }).join("\n\n")
  const failed = readings.some(({ frames }) => frames.some(({ checks }) => checks.some(({ passed }) => !passed)))
  const complete = readings.every(({ frames }) => frames.length === pilotSteps[number - 1]?.length)
  const status = failed ? "failed" : complete ? "passed" : "blocked"
  return { names, comment, status } as const
}

const png = async (path: string) => {
  const info = await lstat(path).catch(() => { throw new QaseReportError("A native screenshot is missing.") })
  if (!info.isFile() || info.size > 8 * 1024 * 1024) throw new QaseReportError("The Qase attachment must be a regular PNG under 8 MiB.")
  const bytes = await readFile(path)
  if (bytes.length < 24 || bytes.readBigUInt64BE() !== 0x89504e470d0a1a0an || bytes.toString("ascii", 12, 16) !== "IHDR") {
    throw new QaseReportError("The Qase attachment is not a PNG.")
  }
  return new Blob([new Uint8Array(bytes)], { type: "image/png" })
}

const summary = async (line: string) => {
  console.log(line)
  const path = process.env["GITHUB_STEP_SUMMARY"]
  if (path !== undefined) await Bun.write(path, (await Bun.file(path).text().catch(() => "")) + line + "\n")
}

const source = () => {
  const [directory, commit] = process.argv.slice(2)
  if (process.env["QASE_TESTOPS_PROJECT"] !== project || !directory || !commit || !/^[0-9a-f]{40}$/.test(commit)) {
    throw new QaseReportError("Qase reporting needs the ORC project, evidence directory, and commit.")
  }
  if (process.env["GITHUB_ACTIONS"] !== "true") return { directory, title: "local proof " + commit.slice(0, 12), description: commit }
  const run = process.env["GITHUB_RUN_ID"]
  const attempt = process.env["GITHUB_RUN_ATTEMPT"]
  const repo = process.env["GITHUB_REPOSITORY"]
  if (!run || !/^[0-9]+$/.test(run) || !attempt || !/^[1-9][0-9]*$/.test(attempt) || !repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    throw new QaseReportError("Qase reporting needs the GitHub run, attempt, and repository.")
  }
  return { directory, title: "GitHub run " + run + ", attempt " + attempt, description: "https://github.com/" + repo + "/actions/runs/" + run }
}

const uploadFiles = async (request: ReturnType<typeof qaseClient>, directory: string, names: readonly string[]) => {
  if (names.length === 0) return new Map<string, string>()
  const form = new FormData()
  for (const name of names) form.append("file[]", await png(join(directory, name)), name)
  const uploads = readUploads(await request("attachment/" + project, form)).result
  const hashes = new Map(uploads.map(({ filename, hash }) => [filename, hash]))
  if (uploads.length !== names.length || names.some((name) => !hashes.has(name))) {
    throw new QaseReportError("Qase did not acknowledge each PNG.")
  }
  return hashes
}

const verifySteps = (recorded: ReturnType<typeof readPostedResult>["result"], steps: readonly ReturnType<typeof stepEvidence>[]) => {
  const status = { passed: 1, failed: 2, blocked: 3 }
  if (recorded.steps.length !== steps.length || steps.some((step, index) => {
    const actual = recorded.steps[index]
    const filenames = actual?.attachments?.map(({ filename }) => filename) ?? []
    return actual?.status !== status[step.status] || actual.comment !== step.comment ||
      filenames.length !== step.names.length || step.names.some((name) => !filenames.includes(name))
  })) throw new QaseReportError("Qase did not return the submitted step comments and screenshots.")
}

const main = async (): Promise<void> => {
  const token = process.env["QASE_TESTOPS_API_TOKEN"]
  if (!token) {
    await summary("Skipped Qase reporting: QASE_TESTOPS_API_TOKEN is not available.")
    return
  }
  const { directory, title, description } = source()
  const manifest = decodeCaseResult(await readFile(join(directory, "result.json"), "utf8"))
  const { themes } = manifest
  if (themes.length !== 2 || new Set(themes.map(({ theme }) => theme)).size !== 2 || !themes.every(validTheme)) {
    throw new QaseReportError("The Qase pilot needs ordered Graphite and Paper evidence for " + caseId + ".")
  }
  const request = qaseClient(token)
  const caseSteps = await checkCase(request)
  const steps = caseSteps.map((_, index) => stepEvidence(index + 1, themes))
  const hashes = await uploadFiles(request, directory, steps.flatMap(({ names }) => names))
  const status = themes.every(({ outcome }) => outcome === "passed") ? "passed" : "failed"
  const runs = "run/" + project
  const results = "result/" + project
  const runId = readRunId(await request(runs, {
    title: caseId + " native Herdr App (" + title + ")", description, cases: [caseNumber], is_autotest: true
  })).result.id
  const runLink = "https://app.qase.io/run/" + project + "/dashboard/" + runId
  const resultHash = readResultHash(await request(results + "/" + runId, {
    case_id: caseNumber, status,
    steps: caseSteps.map(({ action }, index) => {
      const step = steps[index]
      if (step === undefined) throw new QaseReportError("Missing step evidence.")
      return {
        position: index + 1, action, status: step.status, comment: step.comment,
        attachments: step.names.map((name) => hashes.get(name))
      }
    })
  })).result.hash
  const recorded = readPostedResult(await request(results + "/" + resultHash)).result
  if (recorded.status !== status) throw new QaseReportError("Qase did not return the submitted case status.")
  verifySteps(recorded, steps)
  readAccepted(await request(runs + "/" + runId + "/complete", {}))
  await summary("Qase " + caseId + " " + status + ": [run " + runId + "](" + runLink + ")")
}

if (import.meta.main) await main().catch((error: unknown) => {
  if (error instanceof QaseReportError) console.error(error.message)
  console.error("Qase reporting failed. The native result and any captures remain in the evidence directory.")
  process.exitCode = 1
})
