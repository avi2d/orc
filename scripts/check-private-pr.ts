import { Config, Console, Effect, FileSystem, Path, Schema } from "effect"
import { command } from "./check-git"
import { root } from "./run-steps"
import { finishScan, scan, withScanner } from "./scan-private-text"

const json = <S extends Schema.Decoder<unknown>>(schema: S) => Schema.decodeUnknownEffect(Schema.fromJsonString(schema))
const pull = json(Schema.Struct({ title: Schema.String, body: Schema.NullOr(Schema.String), html_url: Schema.String }))
const pages = json(Schema.Array(Schema.Array(Schema.Struct({
  id: Schema.Int,
  body: Schema.NullOr(Schema.String),
  html_url: Schema.String
}))))

const kinds = [
  ["comment", "issues", "comments"],
  ["review", "pulls", "reviews"],
  ["review-comment", "pulls", "comments"]
] as const

const program = Effect.gen(function*() {
  const number = yield* Config.schema(Schema.String.check(Schema.isPattern(/^[1-9][0-9]*$/)), "NUMBER")
  const repo = yield* Config.schema(Schema.String.check(Schema.isPattern(/^[\w.-]+\/[\w.-]+$/)), "GITHUB_REPOSITORY")
  const prefix = "repos/" + repo + "/"
  const scanner = yield* withScanner
  const pr = yield* command("gh", ["api", prefix + "pulls/" + number], root).pipe(Effect.flatMap(pull))
  const texts = new Map([
    ["title", { text: pr.title, url: pr.html_url + " (title)" }],
    ["body", { text: pr.body ?? "", url: pr.html_url + " (body)" }]
  ])
  for (const [kind, parent, list] of kinds) {
    const found = yield* command("gh", ["api", "--paginate", "--slurp", prefix + parent + "/" + number + "/" + list], root)
      .pipe(Effect.flatMap(pages))
    for (const { id, body, html_url } of found.flat()) texts.set(kind + "-" + id, { text: body ?? "", url: html_url })
  }
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const dir = path.join(scanner.scratch, "text")
  yield* fs.makeDirectory(dir)
  yield* Effect.forEach(texts, ([file, { text }]) => fs.writeFileString(path.join(dir, file), text))
  const findings = yield* scan(scanner, { kind: "dir", dir })
  for (const hit of findings) {
    const file = path.basename(hit.File)
    yield* Console.error(`${texts.get(file)?.url ?? file}:${hit.StartLine} ${hit.RuleID}`)
  }
  if (findings.length !== 0) return false
  yield* Console.log("Private scan passed for the pull request title, description, comments, and reviews")
  return true
}).pipe(
  Effect.catchTag("SchemaError", () => Effect.fail(new InvalidResponse({ message: "GitHub returned invalid pull request text" }))),
  Effect.scoped
)

class InvalidResponse extends Schema.TaggedError<InvalidResponse>()("InvalidResponse", {
  message: Schema.String
}) {}

if (import.meta.main) finishScan("private pull request text", program)
