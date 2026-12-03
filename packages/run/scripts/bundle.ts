import { BunServices } from "@effect/platform-bun"
import { Effect, FileSystem } from "effect"

const run = Bun.fileURLToPath(new URL("..", import.meta.url))
const dist = run + "dist"

await Effect.runPromise(Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  yield* Effect.acquireUseRelease(
    fs.makeTempDirectory({ directory: run, prefix: ".bundle-" }),
    (outdir) => Effect.gen(function*() {
      const placement = { outdir, naming: { asset: "[name].[ext]" } }
      const results = yield* Effect.promise(() => Promise.all([
        Bun.build({ entrypoints: [run + "src/bin.ts"], ...placement, target: "bun" }),
        Bun.build({ entrypoints: [run + "src/entities/heavy-queue/heavy-standin-main.ts"], ...placement, target: "bun", naming: "[name].ts" }),
        Bun.build({ entrypoints: [run + "src/features/chat/chat-tools.ts"], ...placement, target: "node", format: "esm", naming: "[name].ts" })
      ]))

      const failures = results.filter((built) => !built.success)
      for (const result of failures) {
        for (const log of result.logs) process.stderr.write(log.message + "\n")
      }
      if (failures.length > 0) {
        process.exitCode = 1
      } else {
        yield* fs.makeDirectory(dist, { recursive: true })
        for (const file of yield* fs.readDirectory(outdir)) yield* fs.rename(outdir + "/" + file, dist + "/" + file)
      }
    }),
    (outdir) => fs.remove(outdir, { recursive: true, force: true }).pipe(Effect.orDie)
  )
}).pipe(Effect.provide(BunServices.layer)))
