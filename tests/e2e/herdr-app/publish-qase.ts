import { lstat, readFile } from "node:fs/promises"
import { join } from "node:path"
import { Schema } from "effect"
import { decodeCaseResult, evidenceName, type CaseResult } from "../../fixtures/situations/herdr/case-result"

const positiveId = Schema.Int.check(Schema.isGreaterThan(0))
const hash = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]+$/))
const accepted = Schema.Struct({ status: Schema.Literal(true) })
const response = <S extends Schema.ConstraintDecoder<unknown>>(result: S) =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ status: Schema.Literal(true), result })))

const readProject = response(Schema.Struct({ code: Schema.Literal("ORC") }))
const readCase = response(Schema.Struct({ id: Schema.Literal(1), suite_id: Schema.Literal(3) }))
const readRunId = response(Schema.Struct({ id: positiveId }))
const attachment = Schema.Struct({ filename: Schema.String, hash })
const readUploads = response(Schema.Array(attachment))
const readResultHash = response(Schema.Struct({ case_id: Schema.Literal(1), hash }))
const postedResult = Schema.Struct({
  case_id: positiveId, status: Schema.String, attachments: Schema.optional(Schema.Array(Schema.Struct({ filename: Schema.String })))
})
const readPostedResult = response(postedResult)
const readAccepted = Schema.decodeUnknownSync(Schema.fromJsonString(accepted))

class QaseReportError extends Error {}

const qaseClient = (token: string) => async (path: string, body?: FormData | object): Promise<string> => {
  const headers = new Headers({ Token: token, Accept: "application/json" })
  if (body !== undefined && !(body instanceof FormData)) headers.set("Content-Type", "application/json")
  const res = await fetch("https://api.qase.io/v1/" + path, {
    headers, redirect: "error", signal: AbortSignal.timeout(20_000),
    ...(body === undefined ? {} : { method: "POST", body: body instanceof FormData ? body : JSON.stringify(body) })
  }).catch(() => { throw new QaseReportError("Qase request failed for " + path.split("/")[0] + ".") })
  if (!res.ok) throw new QaseReportError("Qase returned HTTP " + res.status + " for " + path.split("/")[0] + ".")
  return res.text()
}

const pilotEvidence = (manifest: CaseResult): readonly string[] => {
  if (manifest.caseId !== "AGT-002" || manifest.qaseId !== 1 ||
    manifest.themes.length !== 2 || new Set(manifest.themes.map(({ theme }) => theme)).size !== 2) {
    throw new QaseReportError("The Qase pilot needs the ORC-1 result for Graphite and Paper.")
  }
  return manifest.themes.flatMap(({ theme, captures, result }) => {
    if (captures.length > 1 || captures.some((name) => name !== (result.outcome === "assertion-failed" ? "failure" : "thread")) ||
      (result.outcome === "passed" && captures[0] !== "thread")) {
      throw new QaseReportError("The Qase pilot result names unexpected evidence.")
    }
    return captures.map((checkpoint) => evidenceName(checkpoint, theme))
  })
}

const png = async (path: string) => {
  const info = await lstat(path)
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

const main = async (): Promise<void> => {
  const token = process.env["QASE_TESTOPS_API_TOKEN"]
  if (!token) {
    await summary("Skipped Qase reporting: QASE_TESTOPS_API_TOKEN is not available.")
    return
  }
  const [directory, commit] = process.argv.slice(2)
  const project = process.env["QASE_TESTOPS_PROJECT"]
  const githubRun = process.env["GITHUB_RUN_ID"]
  const githubAttempt = process.env["GITHUB_RUN_ATTEMPT"]
  const repo = process.env["GITHUB_REPOSITORY"]
  if (project !== "ORC" || !directory || !commit || !/^[0-9a-f]{40}$/.test(commit) ||
    !githubRun || !/^[0-9]+$/.test(githubRun) || !githubAttempt || !/^[1-9][0-9]*$/.test(githubAttempt) ||
    !repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    throw new QaseReportError("Qase reporting needs the ORC project, the evidence directory, and a GitHub run, attempt, and commit.")
  }
  const manifest = decodeCaseResult(await readFile(join(directory, "result.json"), "utf8"))
  const names = pilotEvidence(manifest)
  const form = new FormData()
  for (const name of names) form.append("file[]", await png(join(directory, name)), name)
  const status = manifest.themes.every(({ result }) => result.outcome === "passed") ? "passed" : "failed"
  const actions = "https://github.com/" + repo + "/actions/runs/" + githubRun
  const title = "ORC-1 native Herdr App (" + commit.slice(0, 12) + ", GitHub run " + githubRun + ", attempt " + githubAttempt + ")"
  const comment = [commit, actions, ...manifest.themes.map(({ theme, result }) => theme + ": " + result.outcome)].join("\n")
  const request = qaseClient(token)
  readProject(await request("project/" + project))
  readCase(await request("case/" + project + "/1"))

  const runs = "run/" + project
  const results = "result/" + project
  const runId = readRunId(await request(runs, { title, description: actions, cases: [1], is_autotest: true })).result.id
  const runLink = "https://app.qase.io/run/" + project + "/dashboard/" + runId
  const uploads = names.length === 0 ? [] : readUploads(await request("attachment/" + project, form)).result
  if (uploads.length !== names.length || names.some((name) => !uploads.some((upload) => upload.filename === name))) {
    throw new QaseReportError("Qase did not acknowledge each PNG.")
  }
  const resultHash = readResultHash(await request(results + "/" + runId, {
    case_id: 1, status, comment, attachments: uploads.map((upload) => upload.hash)
  })).result.hash
  const recorded = readPostedResult(await request(results + "/" + resultHash)).result
  const filenames = recorded.attachments?.map(({ filename }) => filename) ?? []
  if (recorded.case_id !== 1 || recorded.status !== status || filenames.length !== names.length ||
    names.some((name) => !filenames.includes(name))) {
    throw new QaseReportError("Qase did not return the ORC-1 result with the submitted screenshots.")
  }
  readAccepted(await request(runs + "/" + runId + "/complete", {}))
  await summary("Qase ORC-1 " + status + ": [run " + runId + "](" + runLink + ")")
}

if (import.meta.main) await main().catch((error: unknown) => {
  if (error instanceof QaseReportError) console.error(error.message)
  console.error("Qase reporting failed. The native test result and any captures remain in the Actions artifact.")
  process.exitCode = 1
})
