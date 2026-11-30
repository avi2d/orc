import { mkdir, rm } from "node:fs/promises"
import { parseReport } from "@avi2dg/checks/testing/test-report.ts"
import { Effect } from "effect"

const reportPath = "artifacts/sandbox-live.xml"
await mkdir("artifacts", { recursive: true })
await rm(reportPath, { force: true })

const runner = Bun.spawn([process.execPath, "run", "test:live", "--junit=" + reportPath], {
  stdin: "ignore",
  stdout: "inherit",
  stderr: "inherit"
})
const exitCode = await runner.exited
if (exitCode !== 0) {
  process.exit(exitCode)
}

const { results } = await Effect.runPromise(parseReport(await Bun.file(reportPath).text()))
if (results.length === 0) {
  console.error("The live tier ran no tests.")
  process.exit(1)
}
