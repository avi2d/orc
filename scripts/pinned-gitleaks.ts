import { Effect, FileSystem, Path, Schema } from "effect"
import { command } from "./check-git"

const version = "8.30.1"
const builds: ReadonlyMap<string, readonly [string, string]> = new Map([
  ["linux-x64", ["linux_x64", "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb"]],
  ["linux-arm64", ["linux_arm64", "e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080"]],
  ["darwin-x64", ["darwin_x64", "dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709"]],
  ["darwin-arm64", ["darwin_arm64", "b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5"]],
] as const)

class ScannerUnavailable extends Schema.TaggedError<ScannerUnavailable>()("ScannerUnavailable", {
  message: Schema.String
}) {}

const digest = (bytes: ArrayBuffer): string => new Bun.CryptoHasher("sha256").update(bytes).digest("hex")

function download(asset: string) {
  const url = `https://github.com/gitleaks/gitleaks/releases/download/v${version}/${asset}`
  const unavailable = new ScannerUnavailable({ message: "Cannot download the pinned Gitleaks archive" })
  return Effect.tryPromise({
    try: () => fetch(url, { signal: AbortSignal.timeout(30_000) }),
    catch: () => unavailable
  }).pipe(Effect.flatMap((response) => response.ok
    ? Effect.tryPromise({ try: () => response.arrayBuffer(), catch: () => unavailable })
    : Effect.fail(unavailable)))
}

export const pinnedGitleaks = Effect.fnUntraced(function*(scratch: string) {
  const platform = process.platform + "-" + process.arch
  const build = builds.get(platform)
  if (build === undefined) return yield* new ScannerUnavailable({ message: "No pinned Gitleaks archive for " + platform })
  const [target, expected] = build
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const name = `gitleaks_${version}_${target}.tar.gz`
  const bytes = yield* download(name)
  if (digest(bytes) !== expected) return yield* new ScannerUnavailable({ message: "The Gitleaks archive checksum does not match" })
  const archive = path.join(scratch, name)
  yield* fs.writeFile(archive, new Uint8Array(bytes))
  yield* command("tar", ["-xzf", archive, "-C", scratch, "gitleaks"], scratch)
  return path.join(scratch, "gitleaks")
})
