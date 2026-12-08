import { appendFile, lstat, readFile } from "node:fs/promises"
import { join } from "node:path"
import { Schema } from "effect"
import { decodeCaseResult, duration, ordinal, type ThemeResult } from "../../fixtures/situations/herdr/case-result"
import { caseSteps, nativeCase, nativeCaseIds } from "../../fixtures/situations/herdr/native-cases"
import { evidenceName, project } from "../../fixtures/situations/herdr/pilot"
import { checkCase, markCaseAutomated, qaseClient, QaseReportError, response } from "./qase"
import { stepComment, type ThemeStep } from "./qase-comment"

const fileHash = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]+$/))
const readRunId = response(Schema.Struct({ id: ordinal }))
const readUploads = response(Schema.Array(Schema.Struct({ filename: Schema.String, hash: fileHash })))
const readResultHash = response(Schema.Struct({ case_id: ordinal, hash: fileHash }))
const readPostedResult = response(Schema.Struct({
  case_id: ordinal, status: Schema.String, time_spent_ms: duration,
  steps: Schema.Array(Schema.Struct({
    status: Schema.Int, comment: Schema.String,
    attachments: Schema.optional(Schema.Array(Schema.Struct({ filename: Schema.String })))
  }))
}))
const readAccepted = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ status: Schema.Literal(true) })))

const validTheme = (plan: readonly (readonly unknown[])[], { outcome, frames }: ThemeResult): boolean => {
  const expectedFrames = plan.flatMap((actions, step) => actions.map((_, frame) => ({ step: step + 1, frame: frame + 1 })))
  const failure = frames.findIndex(({ checks }) => checks.some(({ passed }) => !passed))
  if (frames.length > expectedFrames.length ||
    frames.some(({ step, frame }, index) => step !== expectedFrames[index].step || frame !== expectedFrames[index].frame)) return false
  if (outcome === "assertion-failed") return failure >= 0 && failure === frames.length - 1
  return failure === -1 && (outcome !== "passed" || frames.length === expectedFrames.length)
}

const stepEvidence = (number: number, framesPerTheme: number, themes: readonly ThemeResult[], last: boolean) => {
  const readings = themes.map((reading): ThemeStep => ({
    theme: reading.theme, outcome: reading.outcome, frames: reading.frames.filter(({ step }) => step === number),
    unknownReads: last && reading.outcome === "unknown-read" ? reading.unknownReads : []
  }))
  const names = readings.flatMap(({ theme, frames }) => frames.map(({ step, frame }) => evidenceName(step, frame, theme)))
  const failed = readings.some(({ frames, unknownReads }) =>
    unknownReads.length > 0 || frames.some(({ checks }) => checks.some(({ passed }) => !passed)))
  const complete = readings.every(({ frames }) => frames.length === framesPerTheme)
  const status = failed ? "failed" : complete ? "passed" : "blocked"
  return { names, comment: stepComment(readings, status), status } as const
}

const readManifest = async (directory: string) => {
  const contents = await readFile(join(directory, "result.json"), "utf8").catch(() => {
    throw new QaseReportError("Cannot read the native result.json. Nothing was published to Qase.")
  })
  try {
    return decodeCaseResult(contents)
  } catch {
    throw new QaseReportError("The native result.json is invalid. Nothing was published to Qase.")
  }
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
  const args: readonly (string | undefined)[] = process.argv.slice(2)
  const [directory, commit, mode] = args
  const group = mode === "--all"
  if (mode !== undefined && !group) throw new QaseReportError("Unexpected Qase reporting mode.")
  if (process.env["QASE_TESTOPS_PROJECT"] !== project || !directory || !commit || !/^[0-9a-f]{40}$/.test(commit)) {
    throw new QaseReportError("Qase reporting needs the ORC project, evidence directory, and commit.")
  }
  if (process.env["GITHUB_ACTIONS"] !== "true") return { directory, group, title: "local proof " + commit.slice(0, 12), description: commit }
  const run = process.env["GITHUB_RUN_ID"]
  const attempt = process.env["GITHUB_RUN_ATTEMPT"]
  const publishAttempt = process.env["QASE_PUBLISH_ATTEMPT"]
  const repo = process.env["GITHUB_REPOSITORY"]
  if (!run || !/^[0-9]+$/.test(run) || !attempt || !/^[1-9][0-9]*$/.test(attempt) ||
    !publishAttempt || !/^[1-9][0-9]*$/.test(publishAttempt) || !repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    throw new QaseReportError("Qase reporting needs the GitHub run, source attempt, publication attempt, and repository.")
  }
  return {
    directory, group, title: "GitHub run " + run + ", attempt " + attempt + ", publication attempt " + publishAttempt,
    description: "https://github.com/" + repo + "/actions/runs/" + run
  }
}

const uploadFiles = async (request: ReturnType<typeof qaseClient>, directory: string, names: readonly string[]) => {
  if (names.length === 0) return new Map<string, string>()
  const form = new FormData()
  for (const name of names) form.append("file[]", await png(join(directory, name)), name)
  const uploads = readUploads(await request("attachment/" + project, { method: "POST", body: form })).result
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
    const filenames = actual.attachments?.map(({ filename }) => filename) ?? []
    return actual.status !== status[step.status] || actual.comment !== step.comment ||
      filenames.length !== step.names.length || step.names.some((name) => !filenames.includes(name))
  })) throw new QaseReportError("Qase did not return the submitted step comments and screenshots.")
}

const prepare = async (request: ReturnType<typeof qaseClient>, directory: string, requestedId?: string) => {
  const { caseId, durationMs, themes } = await readManifest(directory)
  if (requestedId !== undefined && caseId !== requestedId) throw new QaseReportError("Evidence is in the wrong case directory.")
  const plan = caseSteps(nativeCase(caseId))
  if (themes.length !== 2 || new Set(themes.map(({ theme }) => theme)).size !== 2 || !themes.every(theme => validTheme(plan, theme))) {
    throw new QaseReportError("The Qase runner needs ordered Graphite and Paper evidence for " + caseId + ".")
  }
  const number = Number(caseId.slice(project.length + 1))
  const catalogCase = await checkCase(request, number, plan.length)
  const steps = plan.map((frames, index) => stepEvidence(index + 1, frames.length, themes, index === plan.length - 1))
  const status = themes.every(({ outcome }) => outcome === "passed") ? "passed" : "failed"
  return { caseId, directory, durationMs, catalogCase, steps, status } as const
}

const postCase = async (request: ReturnType<typeof qaseClient>, runId: number, reading: Awaited<ReturnType<typeof prepare>>,
  hashes: ReadonlyMap<string, string>) => {
  const { durationMs, steps, status, catalogCase } = reading
  const { id: number, steps: catalogSteps } = catalogCase
  const results = "result/" + project
  const accepted = readResultHash(await request(results + "/" + runId, {
    method: "POST",
    body: {
      case_id: number, status, time_ms: durationMs,
      steps: steps.map((step, index) => ({
        position: index + 1, action: catalogSteps[index].action, status: step.status, comment: step.comment,
        attachments: step.names.map((name) => hashes.get(name))
      }))
    }
  })).result
  const recorded = readPostedResult(await request(results + "/" + accepted.hash)).result
  if (accepted.case_id !== number || recorded.case_id !== number || recorded.status !== status) {
    throw new QaseReportError("Qase did not return the submitted case and status.")
  }
  if (recorded.time_spent_ms !== durationMs) throw new QaseReportError("Qase did not return the submitted case duration.")
  verifySteps(recorded, steps)
}

const inBatches = async <A, B>(
  items: readonly A[], work: (item: A) => Promise<B>, reportBatch: (batch: readonly A[]) => void
): Promise<B[]> => {
  const results: B[] = []
  const concurrency = 4
  for (let offset = 0; offset < items.length; offset += concurrency) {
    const entries = items.slice(offset, offset + concurrency)
    reportBatch(entries)
    const batch = await Promise.allSettled(entries.map(work))
    for (const result of batch) {
      if (result.status === "rejected") {
        throw result.reason instanceof Error ? result.reason : new Error(String(result.reason))
      }
      results.push(result.value)
    }
  }
  return results
}

const main = async (): Promise<void> => {
  const token = process.env["QASE_TESTOPS_API_TOKEN"]
  if (!token) {
    await summary("Skipped Qase reporting: QASE_TESTOPS_API_TOKEN is not available.")
    return
  }
  const started = performance.now()
  let progress = "reading publish arguments"
  const deadline = setTimeout(() => {
    console.error("Qase publishing deadline exceeded while " + progress + ".")
    console.error("Qase reporting failed.")
    process.exit(1)
  }, 20 * 60_000)
  try {
    const { directory, group, title, description } = source()
    progress = "preparing evidence from " + directory
    const request = qaseClient(token)
    const cases = group
      ? await inBatches(nativeCaseIds, (id) => prepare(request, join(directory, id), id),
        (batch) => { progress = "preparing batch: " + batch.join(", ") })
      : [await prepare(request, directory)]
    const uploading = performance.now()
    const receipts = await inBatches(cases, async (reading) => {
      const hashes = await uploadFiles(request, reading.directory, reading.steps.flatMap(({ names }) => names))
      return { reading, hashes }
    }, (batch) => { progress = "uploading batch: " + batch.map(({ caseId }) => caseId).join(", ") })
    progress = "writing upload summary"
    await summary(`Qase attachment upload: ${Math.round(performance.now() - uploading)} ms`)
    const runs = "run/" + project
    const label = group ? "Orc native Herdr App" : cases[0].caseId + " native Herdr App"
    progress = "creating run for " + cases.map(({ caseId }) => caseId).join(", ")
    const runId = readRunId(await request(runs, {
      method: "POST",
      body: { title: label + " (" + title + ")", description, cases: cases.map(({ catalogCase }) => catalogCase.id), is_autotest: true }
    })).result.id
    const runLink = "https://app.qase.io/run/" + project + "/dashboard/" + runId
    await inBatches(receipts, ({ reading, hashes }) => postCase(request, runId, reading, hashes),
      (batch) => { progress = "posting batch: " + batch.map(({ reading }) => reading.caseId).join(", ") })
    progress = "completing run " + runId
    readAccepted(await request(runs + "/" + runId + "/complete", { method: "POST", body: {} }))
    if (process.env["GITHUB_ACTIONS"] === "true" && process.env["GITHUB_EVENT_NAME"] === "push" && process.env["GITHUB_REF"] === "refs/heads/main") {
      await inBatches(cases.filter(({ status }) => status === "passed"), async ({ caseId, catalogCase }) => {
        try {
          await markCaseAutomated(request, catalogCase)
        } catch {
          console.warn(`Warning: Qase run ${runId} is complete, but ${caseId} could not be marked automated.`)
        }
      }, (batch) => { progress = "marking automated batch: " + batch.map(({ caseId }) => caseId).join(", ") })
    }
    progress = "writing run " + runId + " summary"
    await summary("Qase [run " + runId + "](" + runLink + "): " +
      cases.map(({ caseId, durationMs, status }) => `${caseId} ${status} (${durationMs} ms)`).join(", "))
    await summary(`Qase publishing: ${Math.round(performance.now() - started)} ms`)
    const output = process.env["GITHUB_OUTPUT"]
    if (output !== undefined) await appendFile(output, "run_url=" + runLink + "\n")
  } finally {
    clearTimeout(deadline)
  }
}

if (import.meta.main) await main().catch((error: unknown) => {
  if (error instanceof QaseReportError) console.error(error.message)
  console.error("Qase reporting failed.")
  process.exitCode = 1
})
