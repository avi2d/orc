import { Effect, FileSystem, Path } from "effect"
import { root, runPlannedStepsAndExit } from "./run-steps"

const inherited = process.env
const home = root + ".orc-home"
// The default pack sits in the person's own home, not in the HOME the tools get.
const secretsPack = inherited["CHECKS_SECRETS_PACK"] ?? (inherited["HOME"] ?? "") + "/.config/checks/secrets-pack.json"
const sharedChecksCache = (inherited["HOME"] ?? "") + "/.cache/avi2dg-checks"
const pinnedTools = ["gitleaks", "osv-scanner"]

// Only version folders are linked: the kit checks a pinned binary's SHA-256 before it runs it, but it rewrites the osv-scanner database, which the sandbox may only read.
const linkPinnedVersions = (fs: FileSystem.FileSystem, path: Path.Path) =>
  Effect.forEach(pinnedTools, (tool) =>
    Effect.gen(function*() {
      const shared = path.join(sharedChecksCache, tool)
      if (!(yield* fs.exists(shared))) return
      const own = path.join(home, ".cache", "avi2dg-checks", tool)
      yield* fs.makeDirectory(own, { recursive: true })
      const versions = (yield* fs.readDirectory(shared)).filter((entry) => /^\d/.test(entry))
      yield* Effect.forEach(versions, (version) =>
        Effect.gen(function*() {
          const link = path.join(own, version)
          if (!(yield* fs.exists(link))) yield* fs.symlink(path.join(shared, version), link)
        }), { discard: true })
    }), { discard: true }).pipe(Effect.orDie)

const nodeExecPath = (node: string | null): Effect.Effect<string> =>
  node === null
    ? Effect.succeed("")
    : Effect.promise(() => new Response(Bun.spawn([node, "-p", "process.execPath"], { stdout: "pipe", stderr: "inherit" }).stdout).text()).pipe(
      Effect.map((text) => text.trim())
    )

const planned = Effect.gen(function*() {
  const path = yield* Path.Path
  const fs = yield* FileSystem.FileSystem
  yield* fs.makeDirectory(home, { recursive: true }).pipe(Effect.orDie)
  yield* linkPinnedVersions(fs, path)
  const runtimeBins = path.dirname(process.execPath) + ":" + path.dirname(yield* nodeExecPath(Bun.which("node")))
  return [{
    command: [],
    env: { ...inherited, CHECKS_SECRETS_PACK: secretsPack, HOME: home, PATH: root + "packages/run/scripts:" + runtimeBins + ":" + (inherited["PATH"] ?? "") }
  }]
})

runPlannedStepsAndExit(planned)
