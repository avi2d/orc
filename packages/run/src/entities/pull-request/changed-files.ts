import { Effect, Schema } from "effect"
import type { ChildProcessSpawner } from "effect/process"
import { BacklogError } from "../backlog/index"
import type { RunnerError } from "../../shared/process/index"
import { gh, prPattern } from "./pr-view"

const FileWithPatch = Schema.Struct({
  status: Schema.NonEmptyString,
  path: Schema.NonEmptyString,
  previous: Schema.optional(Schema.NullOr(Schema.NonEmptyString)),
  patch: Schema.optional(Schema.NullOr(Schema.String))
})
const RawFile = Schema.fromJsonString(FileWithPatch)

export const ChangedFile = Schema.Struct({
  status: Schema.NonEmptyString,
  path: Schema.NonEmptyString,
  previous: Schema.optionalKey(Schema.NonEmptyString),
  version: Schema.Boolean
})
export type ChangedFile = typeof ChangedFile.Type

const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1)

const secretName = /^(\.env(\..*)?|\.envrc|.*\.env|id_rsa|id_ed25519|\.npmrc|\.netrc|credentials\.json|.*secret.*|.*\.(pem|key|p12|pfx|jks|keystore))$/i

const versionedName = /^(package\.json|Cargo\.toml|pyproject\.toml|setup\.cfg|.*\.gemspec)$/

const pathsOf = (file: ChangedFile): ReadonlyArray<string> =>
  file.previous === undefined || file.previous === file.path ? [file.path] : [file.path, file.previous]

const displayOf = (file: ChangedFile): string =>
  file.previous === undefined || file.previous === file.path ? file.path : file.previous + "->" + file.path

const isRelease = (file: ChangedFile): boolean =>
  pathsOf(file).some((path) => baseName(path) === "CHANGELOG.md") || (file.version && pathsOf(file).some((path) => versionedName.test(baseName(path))))

const waits = (what: string, files: ReadonlyArray<ChangedFile>): ReadonlyArray<string> =>
  files.length === 0 ? [] : [what + " " + files.map(displayOf).join(", ") + ", which waits for the owner's merge word"]

export const ownerWordChanges = (files: ReadonlyArray<ChangedFile>): ReadonlyArray<string> => [
  ...waits("is a release, as it changes", files.filter(isRelease)),
  ...waits("deletes", files.filter((file) => file.status === "removed")),
  ...waits("changes the workflow file", files.filter((file) => pathsOf(file).some((path) => path.startsWith(".github/workflows/")))),
  ...waits("changes the secret file", files.filter((file) => pathsOf(file).some((path) => secretName.test(baseName(path)))))
]

const versionPattern = /(^|\n)[-+]\s*("version"\s*:|([\w.]+\.)?version\s*=)/

export const changedFile = (raw: typeof FileWithPatch.Type): ChangedFile => ({
  status: raw.status,
  path: raw.path,
  ...(raw.previous === undefined || raw.previous === null ? {} : { previous: raw.previous }),
  version: raw.patch === undefined || raw.patch === null || versionPattern.test(raw.patch)
})

const filesQuery = String.raw`.[] | {status, path: .filename, previous: .previous_filename, patch: (.patch // null)}`

export const readChangedFiles = (url: string): Effect.Effect<ReadonlyArray<ChangedFile>, BacklogError | RunnerError, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function*() {
    const [, host = "", owner = "", repo = ""] = prPattern.exec(url) ?? []
    const number = url.slice(url.lastIndexOf("/") + 1)
    const listed = yield* gh(["api", "--hostname", host, "--paginate", "repos/" + owner + "/" + repo + "/pulls/" + number + "/files", "--jq", filesQuery])
    if (listed.exitCode !== 0) {
      return yield* new BacklogError({ detail: "cannot read the files of " + url + ": " + listed.said })
    }
    const lines = listed.stdout.split("\n").filter((line) => line.trim() !== "")
    if (lines.length === 0 || lines.length >= 3000) {
      return yield* new BacklogError({ detail: "cannot read the complete files of " + url })
    }
    return yield* Effect.forEach(lines, (line) => Schema.decodeEffect(RawFile)(line).pipe(
      Effect.map(changedFile)
    )).pipe(
      Effect.mapError((error) => new BacklogError({ detail: "cannot read the files of " + url + ": gh printed no file list orc reads: " + error.message }))
    )
  })
