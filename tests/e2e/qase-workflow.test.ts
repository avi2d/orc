import { expect, test } from "bun:test"
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Schema } from "effect"

const stepSchema = Schema.Struct({
  id: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  uses: Schema.optional(Schema.String),
  run: Schema.optional(Schema.String),
  if: Schema.optional(Schema.String),
  env: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  with: Schema.optional(Schema.Struct({
    ref: Schema.optional(Schema.String),
    "persist-credentials": Schema.optional(Schema.Boolean)
  }))
})
const workflowSchema = Schema.Struct({
  on: Schema.Struct({
    workflow_run: Schema.optional(Schema.Struct({
      workflows: Schema.Array(Schema.String),
      types: Schema.Array(Schema.String)
    }))
  }),
  permissions: Schema.Record(Schema.String, Schema.String),
  jobs: Schema.Record(Schema.String, Schema.Struct({
    needs: Schema.optional(Schema.Union([Schema.String, Schema.Array(Schema.String)])),
    steps: Schema.optional(Schema.Array(stepSchema))
  }))
})

const decodeWorkflow = Schema.decodeUnknownSync(workflowSchema)
const workflow = async (name: string) => decodeWorkflow(Bun.YAML.parse(await Bun.file(`.github/workflows/${name}.yml`).text()))

type Step = typeof stepSchema.Type

const stepScript = (steps: ReadonlyArray<Step> | undefined, name: string) => {
  const script = steps?.find(step => step.name === name)?.run
  if (script === undefined) throw new Error(`The workflow must execute its "${name}" step.`)
  return script
}

const runShell = async (script: string, env: Record<string, string | undefined>) => {
  const child = Bun.spawn(["bash", "-e", "-c", script], { env, stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited
  ])
  return { output: stdout + stderr, exitCode }
}

test.each([
  { product: "success", publication: "failure", passes: true },
  { product: "failure", publication: "success", passes: false }
])("the product gate rejects coupling to Qase: %j", async ({ product, publication, passes }) => {
  const ci = await workflow("ci")
  const dependencies = ci.jobs.checks.needs
  if (!Array.isArray(dependencies) || dependencies.length === 0) {
    throw new Error("The product gate must receive its dependency results.")
  }
  const results = Object.fromEntries(dependencies.map(name => [
    name, { result: name === "herdr-app" ? product : name === "qase" ? publication : "success" }
  ]))
  const script = stepScript(ci.jobs.checks.steps, "require every result to be success")
  const { output, exitCode } = await runShell(script, { ...process.env, RESULTS: JSON.stringify(results), SKIPS: "" })
  expect(exitCode === 0, output).toBe(passes)
})

test("retrying publication schedules no product jobs or extra shell commands", async () => {
  const qase = await workflow("qase")
  expect(qase.on.workflow_run).toEqual({ workflows: ["ci"], types: ["completed"] })
  expect(Object.keys(qase.jobs)).toEqual(["publish"])
  expect(qase.jobs.publish.needs).toBeUndefined()
  const steps = qase.jobs.publish.steps ?? []
  expect(steps.filter(step => step.uses !== undefined).map(step => step.uses)).toEqual([
    "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1", "./.github/actions/setup"
  ])
  const commands = steps.filter(step => step.run !== undefined)
  expect(commands).toHaveLength(2)
  expect(commands[0].id).toBe("publish")
  expect(commands[0].run).toBe("bash tests/e2e/herdr-app/run-qase-ci.sh")
  expect(commands[1].name).toBe("report publication on the source commit")
  expect(steps[0].with).toEqual({ "persist-credentials": false })
  expect(qase.permissions).toEqual({ contents: "read", actions: "read", statuses: "write" })
})

test("publication posts only a success status, on the source commit rather than the publisher commit or on failure", async () => {
  const target = "https://app.qase.io/run/ORC/dashboard/92"
  const qase = await workflow("qase")
  const name = "report publication on the source commit"
  const step = qase.jobs.publish.steps?.find(candidate => candidate.name === name)
  expect(step?.if).toBe("${{ success() && steps.publish.outputs.run_url != '' }}")
  expect(step?.env).toEqual({
    GH_TOKEN: "${{ github.token }}",
    SOURCE_COMMIT: "${{ github.event.workflow_run.head_sha }}",
    TARGET_URL: "${{ steps.publish.outputs.run_url }}"
  })
  const directory = await mkdtemp(join(process.cwd(), ".qase-status-test-"))
  try {
    const bin = join(directory, "bin")
    await mkdir(bin)
    await copyFile("tests/fixtures/qase/gh.sh", join(bin, "gh"))
    await chmod(join(bin, "gh"), 0o755)
    const log = join(directory, "calls")
    await writeFile(log, "")
    const { output, exitCode } = await runShell(stepScript(qase.jobs.publish.steps, name), {
      PATH: bin + ":" + process.env["PATH"], GITHUB_REPOSITORY: "example/orc",
      SOURCE_COMMIT: "b".repeat(40), TARGET_URL: target, TEST_QASE_CI_LOG: log
    })
    expect(exitCode, output).toBe(0)
    expect(await readFile(log, "utf8")).toBe(
      `api --method POST repos/example/orc/statuses/${"b".repeat(40)} -f state=success -f context=qase -f target_url=${target} -f description=Qase evidence publication\n`
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
