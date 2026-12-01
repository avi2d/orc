import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BunServices } from "@effect/platform-bun"
import { Effect } from "effect"
import { addTask, claimTask, findTask, writeTaken } from "../../../packages/run/src/entities/backlog/index"
import { readRequest } from "../../../packages/run/src/features/queueing-a-task/runner-request"

const at = "2026-01-01T00:00:00Z"
const run = <A, E>(effect: Effect.Effect<A, E, BunServices.BunServices>): Promise<A> =>
  Effect.runPromise(effect.pipe(Effect.provide(BunServices.layer)))

test("a direct-PR run waiting for a reviewer resumes in direct-PR instead of switching to orc delivery", async () => {
  const root = await mkdtemp(join(tmpdir(), "orc-reviewer-wait-"))
  try {
    const task = await run(addTask(root, { title: "Work", project: "demo", kind: "ship", internal: false, machine: null, parent: null, split: null, dependsOn: [], priority: 1, created: at, body: "# Work\n" }))
    await run(claimTask(root, task.spec.id))
    const taken = await run(findTask(root, task.spec.id))
    await run(writeTaken(root, { ...taken, parked: { branch: "orc/demo-1", questions: [], origin: { machine: "node-a", run: "prior", reviewerQuota: "review 1 (other family) has no model left" } } }))
    const request = await run(readRequest({
      ORC_TASK_ID: task.spec.id,
      ORC_TASK_FILE: join(root, "taken", task.spec.id + ".md"),
      ORC_TASK_CHECKOUT: "/a",
      ORC_TASK_PROVIDER: "acme",
      ORC_TASK_DELIVERY: "direct-PR"
    }, Effect.succeed("")))
    expect(request.resumeRun).toBe("prior")
    expect(request.delivery).toBe("direct-PR")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
