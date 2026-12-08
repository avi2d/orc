import { BunRuntime } from "@effect/platform-bun"
import { Config, Console, Effect, Schema } from "effect"

const Results = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Struct({
  result: Schema.Literals(["success", "skipped", "failure", "cancelled"])
})))

const program = Effect.gen(function*() {
  const results = yield* Config.schema(Results, "RESULTS")
  const skips = yield* Config.String("SKIPS").pipe(Config.withDefault(""))
  const expectedSkips = new Set(skips.split(/\s+/).filter(Boolean))
  const jobs = Object.entries(results)
  if (jobs.length === 0) {
    yield* Console.error("No CI job results to check")
    return false
  }
  const unexpected = jobs.filter(([name, { result }]) => result !== "success" && !(result === "skipped" && expectedSkips.has(name)))
  for (const [name, { result }] of unexpected) yield* Console.error(name + ": " + result)
  if (unexpected.length !== 0) return false
  yield* Console.log(jobs.map(([name, { result }]) => name + "=" + result).join(" "))
  return true
})

BunRuntime.runMain(program.pipe(Effect.tap((passed) => Effect.sync(() => {
  if (!passed) process.exitCode = 1
}))))
