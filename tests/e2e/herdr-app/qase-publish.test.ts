import { expect, test } from "bun:test"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { Schema } from "effect"

const root = fileURLToPath(new URL("../../../", import.meta.url))
const commit = "a".repeat(40)
const shots = [
  [1, 1], [2, 1], [3, 1], [3, 2]
] as const
const names = shots.flatMap(([step, frame]) => ["graphite", "paper"].map((theme) => `step-${step}--frame-${frame}--${theme}.png`))
const requests = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.Struct({
  method: Schema.String, path: Schema.String, body: Schema.String
}))))
const runBody = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ title: Schema.String })))
const resultBody = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({
  case_id: Schema.Int, status: Schema.String, time_ms: Schema.Int,
  steps: Schema.Array(Schema.Struct({
    position: Schema.Int, status: Schema.String, comment: Schema.String, attachments: Schema.Array(Schema.String)
  }))
})))

const publish = async (options: {
  attempt?: string; publishAttempt?: string; status?: "passed" | "failed"; scenario?: string; project?: string;
  githubActions?: string; event?: string; ref?: string;
  themes?: readonly string[]; invalidStep?: number; png?: Uint8Array; unknownReads?: readonly string[]
} = {}) => {
  const directory = await mkdtemp(join(root, ".qase-test-"))
  try {
    const status = options.unknownReads === undefined ? options.status ?? "passed" : "failed"
    const ending = options.unknownReads === undefined
      ? { outcome: status === "passed" ? "passed" : "launcher-failed" }
      : { outcome: "unknown-read", unknownReads: options.unknownReads }
    await writeFile(join(directory, "result.json"), JSON.stringify({
      caseId: "ORC-1", durationMs: 12_345,
      themes: (options.themes ?? ["graphite", "paper"]).map((theme) => ({
        theme, ...ending,
        frames: status === "failed" && options.unknownReads === undefined ? [] : shots.map(([step, frame]) => ({
          step: options.invalidStep ?? step, frame, action: "click row", locator: "window point (10, 20)",
          startedAt: "2026-12-04T10:00:00.000Z", durationMs: 250,
          checks: [{
            element: "Run status", locator: "status OCR", bounds: [398, 106, 720, 129],
            observed: "stopped | waiting", expected: "Starts with Stopped", visible: true, passed: true
          }]
        }))
      }))
    }))
    for (const name of names) await writeFile(join(directory, name), options.png ??
      Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=", "base64"))
    const log = join(directory, "requests.jsonl")
    const output = join(directory, "github-output")
    await writeFile(log, "")
    await writeFile(output, "")
    const child = Bun.spawn([
      process.execPath, "--no-env-file", "--preload", join(root, "tests/fixtures/qase/preload.ts"),
      join(root, "tests/e2e/herdr-app/publish-qase.ts"), directory, commit
    ], {
      cwd: root, stdout: "pipe", stderr: "pipe",
      env: {
        PATH: process.env["PATH"], QASE_TESTOPS_API_TOKEN: "test-token-sentinel",
        QASE_TESTOPS_PROJECT: options.project ?? "ORC", GITHUB_ACTIONS: options.githubActions ?? "true",
        GITHUB_EVENT_NAME: options.event ?? "push", GITHUB_REF: options.ref ?? "refs/heads/main",
        GITHUB_RUN_ID: "123", GITHUB_RUN_ATTEMPT: options.attempt ?? "2",
        QASE_PUBLISH_ATTEMPT: options.publishAttempt ?? "1",
        GITHUB_REPOSITORY: "example/orc", GITHUB_OUTPUT: output, TEST_QASE_LOG: log, TEST_QASE_STATUS: status,
        TEST_QASE_SCENARIO: options.scenario
      }
    })
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited
    ])
    const lines = (await readFile(log, "utf8")).trim().split("\n").filter(Boolean)
    return { stdout, stderr, exitCode, calls: requests("[" + lines.join(",") + "]"), output: await readFile(output, "utf8") }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

test("a passing rerun creates its own result instead of reusing the previous failed attempt", async () => {
  const first = await publish({ attempt: "1", status: "failed" })
  const second = await publish({ attempt: "2" })
  for (const [published, attempt, status] of [[first, "1", "failed"], [second, "2", "passed"]] as const) {
    expect(published.exitCode, published.stderr).toBe(0)
    expect(published.calls.map(({ method, path }) => method + " " + path)).toEqual([
      "GET case/ORC/1", ...(status === "passed" ? ["POST attachment/ORC"] : []), "POST run/ORC",
      "POST result/ORC/92", "GET result/ORC/new-result", "POST run/ORC/92/complete",
      ...(status === "passed" ? ["PATCH case/ORC/1", "GET case/ORC/1"] : [])
    ])
    expect(runBody(published.calls.find(({ path }) => path === "run/ORC")?.body ?? "").title)
      .toContain("GitHub run 123, attempt " + attempt)
    const result = resultBody(published.calls.find(({ path }) => path === "result/ORC/92")?.body ?? "")
    expect([result.case_id, result.status]).toEqual([1, status])
    expect(result.steps.map(({ position }) => position)).toEqual([1, 2, 3])
    expect(result.steps.map(({ attachments }) => attachments.length)).toEqual(status === "passed" ? [2, 2, 4] : [0, 0, 0])
    expect(result.steps.every(({ comment }) => comment.includes("Graphite") && comment.includes("Paper"))).toBe(true)
    if (status === "passed") expect(result.steps.map(({ comment }) => comment.split("\n")[0]))
      .toEqual(["**✅ 2 of 2 checks passed**", "**✅ 2 of 2 checks passed**", "**✅ 4 of 4 checks passed**"])
  }
})

test("retrying the publisher does not reuse the title for the same CI attempt", async () => {
  const first = await publish({ attempt: "2", publishAttempt: "1" })
  const second = await publish({ attempt: "2", publishAttempt: "2" })
  for (const [published, title] of [
    [first, "ORC-1 native Herdr App (GitHub run 123, attempt 2, publication attempt 1)"],
    [second, "ORC-1 native Herdr App (GitHub run 123, attempt 2, publication attempt 2)"]
  ] as const) {
    expect(published.exitCode, published.stderr).toBe(0)
    expect(runBody(published.calls.find(({ path }) => path === "run/ORC")?.body ?? "").title).toBe(title)
    expect(published.calls.filter(({ path }) => path === "run/ORC")).toHaveLength(1)
    expect(published.calls.some(({ path }) => path.endsWith("/complete"))).toBe(true)
  }
})

test("a completed report exposes its Qase link rather than an Actions link as the status target", async () => {
  const published = await publish()
  expect(published.exitCode, published.stderr).toBe(0)
  expect(published.output).toBe("run_url=https://app.qase.io/run/ORC/dashboard/92\n")
})

test("a failed completion exposes no successful publication link", async () => {
  const published = await publish({ scenario: "failed-completion" })
  expect(published.exitCode).toBe(1)
  expect(published.output).toBe("")
})

test("marks a verified main-push pass only after completing its report, without patching other fields", async () => {
  const published = await publish()
  expect(published.exitCode, published.stderr).toBe(0)
  expect(published.calls.filter(({ method }) => method === "PATCH")).toEqual([
    { method: "PATCH", path: "case/ORC/1", body: '{"automation":2}' }
  ])
  const paths = published.calls.map(({ method, path }) => method + " " + path)
  expect(paths.indexOf("PATCH case/ORC/1")).toBeGreaterThan(paths.indexOf("POST run/ORC/92/complete"))
})

test.each([
  { event: "pull_request", ref: "refs/pull/7/merge" },
  { event: "pull_request_target" },
  { event: "workflow_dispatch" },
  { ref: "refs/heads/feature" },
  { ref: "refs/tags/v1.0.0" },
  { event: "" },
  { ref: "" },
  { githubActions: "false" }
])("publishes without changing case metadata outside a main push: %j", async (options) => {
  const published = await publish(options)
  expect(published.exitCode, published.stderr).toBe(0)
  expect(published.calls.some(({ path }) => path.endsWith("/complete"))).toBe(true)
  expect(published.calls.some(({ method }) => method === "PATCH")).toBe(false)
})

test("does not patch cases already marked automated", async () => {
  const published = await publish({ scenario: "already-automated" })
  expect(published.exitCode, published.stderr).toBe(0)
  expect(published.calls.some(({ method }) => method === "PATCH")).toBe(false)
})

test.each(["dropped-automation", "failed-automation", "invalid-automation-response"])(
  "keeps the report completed and warns instead of failing when an automation mark fails: %s", async (scenario) => {
    const published = await publish({ scenario })
    expect(published.exitCode, published.stderr).toBe(0)
    expect(published.stderr).toContain("Warning: Qase run 92 is complete, but ORC-1 could not be marked automated.")
    expect(published.stderr).not.toContain("private-response-sentinel")
    expect(published.stderr).not.toContain("test-token-sentinel")
    const paths = published.calls.map(({ method, path }) => method + " " + path)
    expect(paths.indexOf("POST run/ORC/92/complete")).toBeGreaterThan(-1)
    expect(paths.indexOf("PATCH case/ORC/1")).toBeGreaterThan(paths.indexOf("POST run/ORC/92/complete"))
  }
)

test.each(["wrong-result", "wrong-duration", "failed-completion"])(
  "does not mark a case when its report cannot be verified or completed: %s", async (scenario) => {
    const published = await publish({ scenario })
    expect(published.exitCode).toBe(1)
    expect(published.calls.some(({ method }) => method === "PATCH")).toBe(false)
  }
)

test("posts the case wall time in milliseconds instead of summing frame times", async () => {
  const published = await publish()
  expect(published.exitCode, published.stderr).toBe(0)
  const result = resultBody(published.calls.find(({ path }) => path === "result/ORC/92")?.body ?? "")
  expect(result.time_ms).toBe(12_345)
})

test("does not complete a Qase run when Qase drops the recorded case duration", async () => {
  const published = await publish({ scenario: "wrong-duration" })
  expect(published.exitCode).toBe(1)
  expect(published.stderr).toContain("Qase did not return the submitted case duration.")
  expect(published.calls.some(({ path }) => path.endsWith("/complete"))).toBe(false)
})

test("an unknown App read fails the last Qase step and names the read, not three passed steps", async () => {
  const route = JSON.stringify(["orc", "backlog", "--json"])
  const published = await publish({ unknownReads: [route] })
  expect(published.exitCode, published.stderr).toBe(0)
  const result = resultBody(published.calls.find(({ path }) => path === "result/ORC/92")?.body ?? "")
  expect(result.status).toBe("failed")
  expect(result.steps.map(({ status }) => status)).toEqual(["passed", "passed", "failed"])
  expect(result.steps[2]?.comment.split("\n")[0]).toBe("**❌ 4 of 4 checks passed; unknown App reads**")
  expect(result.steps[2]?.comment).toContain("Outcome: `unknown-read`. The App made reads the fixture holds no reply for: `" + route + "`.")
  expect(result.steps[0]?.comment).not.toContain("unknown-read")
})

test("escapes OCR pipes so they do not add a column to the Qase step comment", async () => {
  const published = await publish()
  expect(published.exitCode, published.stderr).toBe(0)
  const result = resultBody(published.calls.find(({ path }) => path === "result/ORC/92")?.body ?? "")
  expect(result.steps[0]?.comment).toContain("| Run status | Yes | Starts with Stopped | stopped \\| waiting | status OCR | (398, 106); 322 × 23 px | ✅ |")
  expect(result.steps[0]?.comment).toContain("Start: `2026-12-04T10:00:00.000Z`. Duration: 250 ms.")
})

test.each([
  [{ project: "OTHER" }, "Qase reporting needs"],
  [{ attempt: "" }, "Qase reporting needs"],
  [{ publishAttempt: "" }, "Qase reporting needs"],
  [{ publishAttempt: "0" }, "Qase reporting needs"],
  [{ publishAttempt: "bad" }, "Qase reporting needs"],
  [{ themes: ["graphite"] }, "The Qase runner needs"],
  [{ invalidStep: 9 }, "The Qase runner needs ordered Graphite and Paper evidence"],
  [{ png: new Uint8Array(24) }, "The Qase attachment is not a PNG."],
  [{ scenario: "missing-upload" }, "Qase did not acknowledge each PNG."],
  [{ scenario: "wrong-result" }, "Qase did not return the submitted step comments and screenshots."],
  [{ scenario: "http-error" }, "Qase returned HTTP 403 for case."]
] as const)("reports safe validation failures instead of hiding them: %j", async (options, message) => {
  const published = await publish(options)
  expect(published.exitCode).toBe(1)
  expect(published.stderr).toContain(message)
  expect(published.stderr).not.toContain("test-token-sentinel")
  expect(published.stderr).not.toContain("private-response-sentinel")
})

test("retries the attachment upload once when the first one gets no response", async () => {
  const published = await publish({ scenario: "attachment-dropped-once" })
  expect(published.exitCode, published.stderr).toBe(0)
  const paths = published.calls.map(({ method, path }) => method + " " + path)
  expect(paths.filter((path) => path === "POST attachment/ORC")).toHaveLength(2)
  expect(paths.filter((path) => path === "POST result/ORC/92")).toHaveLength(1)
})

test("retries a result post once after HTTP 429 instead of failing the run", async () => {
  const published = await publish({ scenario: "rate-limited-once" })
  expect(published.exitCode, published.stderr).toBe(0)
  const paths = published.calls.map(({ method, path }) => method + " " + path)
  expect(paths.filter((path) => path === "POST result/ORC/92")).toHaveLength(2)
  expect(paths).toContain("POST run/ORC/92/complete")
})

test("stops after three retries of HTTP 429 and never completes the run", async () => {
  const published = await publish({ scenario: "rate-limited-always" })
  expect(published.exitCode).toBe(1)
  expect(published.stderr).toContain("Qase returned HTTP 429 for result.")
  expect(published.stderr).not.toContain("private-response-sentinel")
  expect(published.calls.filter(({ path }) => path === "result/ORC/92")).toHaveLength(4)
  expect(published.calls.some(({ path }) => path.endsWith("/complete"))).toBe(false)
})

test("recovers when two attachment requests time out instead of abandoning the upload", async () => {
  const published = await publish({ scenario: "attachment-slow-twice" })
  expect(published.exitCode, published.stderr).toBe(0)
  expect(published.calls.filter(({ path }) => path === "attachment/ORC")).toHaveLength(3)
  expect(published.calls.some(({ path }) => path.endsWith("/complete"))).toBe(true)
}, 15_000)

test("reports every exhausted attachment timeout instead of only the last failure", async () => {
  const published = await publish({ scenario: "attachment-slow-always" })
  expect(published.exitCode).toBe(1)
  const attempts = published.calls.filter(({ path }) => path === "attachment/ORC").length
  expect(attempts).toBeGreaterThan(1)
  expect(published.stderr).toContain("Qase request failed for attachment (" +
    Array.from({ length: attempts }, () => "TimeoutError: The operation timed out.").join("; then ") + ").")
  expect(published.stderr).not.toContain("test-token-sentinel")
  expect(published.calls.some(({ path }) => path.endsWith("/complete"))).toBe(false)
}, 15_000)

test("a stalled upload hits the publish deadline with its case instead of waiting for CI cancellation", async () => {
  const published = await publish({ scenario: "publish-deadline" })
  expect(published.exitCode).toBe(1)
  expect(published.stderr).toContain("Qase publishing deadline exceeded while uploading batch: ORC-1.")
  const deadline = published.calls.find(({ method, path }) => method === "CLOCK" && path === "setTimeout")
  expect(Number(deadline?.body)).toBeGreaterThan(0)
  expect(Number(deadline?.body)).toBeLessThan(30 * 60_000)
  expect(published.calls.some(({ path }) => path === "attachment/ORC")).toBe(true)
  expect(published.calls.some(({ path }) => path === "run/ORC")).toBe(false)
})

test.each([
  ["missing-case", "Qase returned HTTP 404 for case."],
  ["short-case", "ORC-1 has 2 top-level steps in Qase"]
] as const)("rejects a missing or mismatched case before writing to Qase: %s", async (scenario, message) => {
  const published = await publish({ scenario })
  expect(published.exitCode).toBe(1)
  expect(published.stderr).toContain(message)
  expect(published.calls.map(({ method, path }) => method + " " + path)).toEqual(["GET case/ORC/1"])
})

test("does not print response bodies when schema decoding fails", async () => {
  const published = await publish({ scenario: "invalid-response" })
  expect(published.exitCode).toBe(1)
  expect(published.stderr).toContain("Qase reporting failed.")
  expect(published.stderr).not.toContain("private-response-sentinel")
  expect(published.stderr).not.toContain("test-token-sentinel")
})
