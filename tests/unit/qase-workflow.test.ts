import { expect, test } from "bun:test"
import { Schema } from "effect"

const workflowSchema = Schema.Struct({
  on: Schema.Struct({
    workflow_run: Schema.optional(Schema.Struct({
      workflows: Schema.Array(Schema.String),
      types: Schema.Array(Schema.String)
    }))
  }),
  jobs: Schema.Record(Schema.String, Schema.Struct({
    needs: Schema.optional(Schema.Union([Schema.String, Schema.Array(Schema.String)])),
    steps: Schema.optional(Schema.Array(Schema.Struct({ run: Schema.optional(Schema.String) })))
  }))
})

const decodeWorkflow = Schema.decodeUnknownSync(workflowSchema)
const workflow = async (name: string) => decodeWorkflow(Bun.YAML.parse(await Bun.file(`.github/workflows/${name}.yml`).text()))

test("a Qase failure cannot turn the product gate red", async () => {
  const ci = await workflow("ci")
  expect(ci.jobs.checks.needs).not.toContain("qase")
  expect(ci.jobs.qase).toBeUndefined()
})

test("successful publication cannot hide a failed Herdr App check", async () => {
  const ci = await workflow("ci")
  expect(ci.jobs.checks.needs).toContain("herdr-app")
})

test("retrying Qase publication does not rerun the product check", async () => {
  const qase = await workflow("qase")
  expect(qase.on.workflow_run).toEqual({ workflows: ["ci"], types: ["completed"] })
  expect(Object.keys(qase.jobs)).toEqual(["publish"])
  const commands = qase.jobs.publish.steps?.map(step => step.run ?? "").join("\n") ?? ""
  expect(commands).toContain("run-qase-ci.sh")
  expect(commands).not.toContain("run-ci.sh")
  expect(commands).not.toContain("start-fleet.sh")
})
