import { BunServices } from "@effect/platform-bun"
import { Console, Effect } from "effect"
import { runReviewAgent } from "../../src/entities/review-agent/index"

const [, , copy, scratchParent, nono, pi, rg, fd] = process.argv
if (copy === undefined || scratchParent === undefined || nono === undefined || pi === undefined || rg === undefined || fd === undefined) {
  process.exit(2)
}

const launch = runReviewAgent({ nono, pi, rg, fd, runtimeReadDirs: [] }, {
  copy,
  scratchParent,
  model: "fixture/scripted",
  prompt: "Read the fixture and return its text.",
  timeout: "15 seconds"
})

await Effect.runPromise(launch.pipe(
  Effect.flatMap((reply) => Console.log(JSON.stringify(reply))),
  Effect.provide(BunServices.layer)
))
