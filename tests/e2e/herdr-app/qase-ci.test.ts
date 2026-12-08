import { expect, test } from "bun:test"
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../../../", import.meta.url))
const sourceCommit = "b".repeat(40)

const run = async (scenario: string, commit = sourceCommit, token = "test-token-sentinel") => {
  const directory = await mkdtemp(join(root, ".qase-ci-test-"))
  try {
    const bin = join(directory, "bin")
    await mkdir(bin)
    for (const name of ["gh", "bun"]) {
      await copyFile(join(root, "tests/fixtures/qase", name + ".sh"), join(bin, name))
      await chmod(join(bin, name), 0o755)
    }
    const log = join(directory, "calls")
    await writeFile(log, "")
    const child = Bun.spawn(["bash", "tests/e2e/herdr-app/run-qase-ci.sh"], {
      cwd: root, stdout: "pipe", stderr: "pipe",
      env: {
        PATH: bin + ":" + process.env["PATH"], RUNNER_TEMP: directory,
        QASE_TESTOPS_API_TOKEN: token, GITHUB_REPOSITORY: "example/orc", GITHUB_RUN_ATTEMPT: "3",
        SOURCE_RUN_ID: "123", SOURCE_RUN_ATTEMPT: "2", SOURCE_EVENT: "pull_request",
        SOURCE_BRANCH: "feature", QASE_SOURCE_COMMIT: commit,
        TEST_QASE_CI_SCENARIO: scenario, TEST_QASE_CI_LOG: log
      }
    })
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited
    ])
    return { stdout, stderr, exitCode, calls: await readFile(log, "utf8") }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

test("refuses an absent Herdr job instead of publishing unverified earlier evidence", async () => {
  const result = await run("missing-job")
  expect(result.exitCode).toBe(1)
  expect(result.stdout).not.toContain("published evidence")
})

test.each(["missing-artifact", "earlier-skipped"])(
  "%s fails instead of hiding absent current evidence behind an earlier attempt", async (scenario) => {
    const result = await run(scenario)
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain("Herdr App ran without evidence.")
    expect(result.stdout).not.toContain("published evidence")
    expect(result.calls).not.toContain("/attempts/1/")
  }
)

test.each(["copied-success", "copied-failure", "skipped"])(
  "%s creates no second Qase run when Herdr App did not run in the source attempt", async (scenario) => {
    const result = await run(scenario)
    expect(result.exitCode, result.stderr).toBe(0)
    expect(result.stdout).not.toContain("published evidence")
    expect(result.calls).not.toContain("artifacts?")
    expect(result.calls).not.toContain("run download")
    expect(result.calls).not.toContain("/attempts/1/")
  }
)

test.each(["available", "failed-job", "cancelled-job", "timed-out-job"])(
  "%s publishes current evidence rather than substituting an earlier attempt", async (scenario) => {
    const result = await run(scenario)
    expect(result.exitCode, result.stderr).toBe(0)
    expect(result.stdout).toContain("published evidence from artifacts-202")
    expect(result.stdout).toContain(`commit=${sourceCommit} run=123 attempt=2 event=pull_request ref=refs/heads/feature`)
    expect(result.stdout).toContain("publication_attempt=3")
    expect(result.calls).not.toContain("/attempts/1/")
  }
)

test.each(["query-error", "download-error", "diagnostics-only", "attempt-query-error", "invalid-attempt-start"])(
  "%s stops publication instead of hiding the failure behind stale evidence", async (scenario) => {
    const result = await run(scenario)
    expect(result.exitCode).toBe(1)
    expect(result.stdout).not.toContain("published evidence")
    expect(result.calls).not.toContain("/attempts/1/")
  }
)

test("multiple Herdr jobs fail instead of silently selecting an earlier attempt", async () => {
  const result = await run("ambiguous-job")
  expect(result.exitCode).toBe(1)
  expect(result.stderr).toContain("No unique Herdr App job")
  expect(result.stdout).not.toContain("published evidence")
})

test.each(["", "bad-commit", "a".repeat(39), "a".repeat(41)])(
  "invalid source commit %j fails before downloading or publishing evidence", async (commit) => {
    const result = await run("available", commit)
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain("Qase CI reporting needs the source commit.")
    expect(result.calls).toBe("")
    expect(result.stdout).not.toContain("published evidence")
  }
)

test("a missing Qase token skips publication without reading GitHub evidence", async () => {
  const result = await run("available", sourceCommit, "")
  expect(result.exitCode, result.stderr).toBe(0)
  expect(result.stdout).toContain("publication skipped without token")
  expect(result.calls).toBe("")
})
