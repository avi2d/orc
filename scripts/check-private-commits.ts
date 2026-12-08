import { Console, Effect, FileSystem, Path, Schema } from "effect"
import { git } from "./check-git"
import { checkBase, commitOf } from "./check-scope"
import { finishScan, scan, withScanner } from "./scan-private-text"

class RangeUnreadable extends Schema.TaggedError<RangeUnreadable>()("RangeUnreadable", {
  message: Schema.String
}) {}

const sha = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/

const checkedRange = Effect.gen(function*() {
  const { base, head } = yield* checkBase
  const tip = yield* commitOf(head)
  const from = yield* commitOf(base)
  const common = (yield* git(["merge-base", "--all", from, tip])).trim()
  if (!sha.test(common)) return yield* new RangeUnreadable({ message: "The change has no unique merge base" })
  const range = common === tip ? ["--no-walk", tip] : [common + ".." + tip]
  const octopus = yield* git(["rev-list", "--min-parents=3", ...range])
  if (octopus.trim() !== "") return yield* new RangeUnreadable({ message: "Git cannot show a resolution diff for an octopus merge" })
  return range
})

const saveMessages = Effect.fnUntraced(function*(dir: string, range: ReadonlyArray<string>) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  yield* fs.makeDirectory(dir)
  const log = yield* git(["log", "--no-show-signature", "-z", "--format=%H%n%B", ...range])
  for (const record of log.split("\0").filter(Boolean)) {
    const end = record.indexOf("\n")
    const id = record.slice(0, end)
    if (!sha.test(id)) return yield* new RangeUnreadable({ message: "Git did not return a commit ID for a message" })
    yield* fs.writeFileString(path.join(dir, id), record.slice(end + 1))
  }
})

const program = Effect.gen(function*() {
  const range = yield* checkedRange
  const scanner = yield* withScanner
  const gitDir = (yield* git(["rev-parse", "--absolute-git-dir"])).trim()
  const path = yield* Path.Path
  const dir = path.join(scanner.scratch, "messages")
  yield* saveMessages(dir, range)
  const [patches, messages] = yield* Effect.all([
    scan(scanner, { kind: "git", gitDir, logOptions: ["--remerge-diff", ...range].join(" ") }),
    scan(scanner, { kind: "dir", dir })
  ], { concurrency: "unbounded" })
  for (const hit of patches) yield* Console.error(`${hit.File}:${hit.StartLine} ${hit.RuleID} in ${hit.Commit.slice(0, 12)}`)
  for (const hit of messages) yield* Console.error(`Commit ${path.basename(hit.File).slice(0, 12)} message:${hit.StartLine} ${hit.RuleID}`)
  if (patches.length + messages.length !== 0) return false
  yield* Console.log("Private scan passed for commit patches and messages")
  return true
}).pipe(Effect.scoped)

if (import.meta.main) finishScan("private commits", program)
