import { mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises"

const run = Bun.fileURLToPath(new URL("..", import.meta.url))
const dist = run + "dist"
const outdir = await mkdtemp(run + ".bundle-")
const placement = { outdir, naming: { asset: "[name].[ext]" } }

try {
  const results = await Promise.all([
    Bun.build({ entrypoints: [run + "src/bin.ts"], ...placement, target: "bun" }),
    Bun.build({ entrypoints: [run + "src/entities/heavy-queue/heavy-standin-main.ts"], ...placement, target: "bun", naming: "[name].ts" }),
    Bun.build({ entrypoints: [run + "src/features/chat/chat-tools.ts"], ...placement, target: "node", format: "esm", naming: "[name].ts" })
  ])

  const failures = results.filter((built) => !built.success)
  for (const result of failures) {
    for (const log of result.logs) process.stderr.write(log.message + "\n")
  }
  if (failures.length > 0) {
    process.exitCode = 1
  } else {
    await mkdir(dist, { recursive: true })
    for (const file of await readdir(outdir)) await rename(outdir + "/" + file, dist + "/" + file)
  }
} finally {
  await rm(outdir, { recursive: true, force: true })
}
