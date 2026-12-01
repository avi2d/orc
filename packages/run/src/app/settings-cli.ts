import { Console, Effect, FileSystem, Option, Path } from "effect"
import { parseDispatchConfig, parseOrcConfig, parseProjects } from "../shared/config/index"
import { parseBeatWaits } from "../widgets/beat/index"
import { dispatchSettings, orcSettings, projectSettings, waitSettings } from "./settings-projection"

const editableFiles = ["config.json", "backlog/dispatch.json", "backlog/projects.json"] as const
type EditableFile = typeof editableFiles[number]

export type SettingsArgs =
  | { readonly kind: "ReadSettings" }
  | { readonly kind: "ValidateSettings"; readonly file: EditableFile }

export const parseSettingsArgs = (words: ReadonlyArray<string>): SettingsArgs | { readonly kind: "UsageError"; readonly detail: string } => {
  if (words.length === 1 && words[0] === "--json") return { kind: "ReadSettings" }
  if (words.length === 2 && words[0] === "validate") {
    const file = editableFiles.find((candidate) => candidate === words[1])
    if (file !== undefined) return { kind: "ValidateSettings", file }
  }
  return { kind: "UsageError", detail: "orc app settings takes --json, or validate with config.json, backlog/dispatch.json or backlog/projects.json through stdin" }
}

type FileProblem = "missing" | "unreadable" | "invalid"
type ReadText = { readonly status: "read"; readonly text: string } | { readonly status: Exclude<FileProblem, "invalid"> }
type SettingsReading<A> =
  | { readonly status: "read"; readonly path: string; readonly value: A }
  | { readonly status: FileProblem; readonly path: string }

const readText = (file: string): Effect.Effect<ReadText, never, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const info = yield* fs.lstat(file)
    if (info.type !== "File") return { status: "unreadable" } as const
    const text = yield* fs.readFileString(file)
    return { status: "read", text } as const
  }).pipe(
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed({ status: "missing" } as const)),
    Effect.catchTag("PlatformError", () => Effect.succeed({ status: "unreadable" } as const))
  )

const readSettingsFile = <A, E, R>(path: string, parse: (text: string) => Effect.Effect<A, E, R>): Effect.Effect<SettingsReading<A>, never, FileSystem.FileSystem | R> =>
  Effect.gen(function*() {
    const input = yield* readText(path)
    if (input.status !== "read") return { status: input.status, path } as const
    return yield* parse(input.text).pipe(
      Effect.map((value) => ({ status: "read", path, value }) as const),
      Effect.catch(() => Effect.succeed({ status: "invalid", path } as const))
    )
  })

const parsedDispatch = (home: string) => {
  const path = home + "/backlog/dispatch.json"
  return readSettingsFile(path, (text) => parseDispatchConfig(path, text))
}

const settingsSchema = "orc.app.settings.v1"
const validationSchema = "orc.app.settings.validation.v1"

const readSettings = (home: string) =>
  Effect.gen(function*() {
    const configPath = home + "/config.json"
    const projectsPath = home + "/backlog/projects.json"
    const waitsPath = home + "/backlog/waits.json"
    const config = yield* readSettingsFile(configPath, (text) => parseOrcConfig(configPath, text).pipe(Effect.map(orcSettings)))
    const dispatch = yield* parsedDispatch(home)
    const projects = dispatch.status === "read"
      ? yield* readSettingsFile(projectsPath, (text) => parseProjects(projectsPath, text, dispatch.value.machines).pipe(Effect.map(projectSettings)))
      : yield* readText(projectsPath).pipe(Effect.map((input) => input.status === "read"
        ? { status: "blocked" as const, path: projectsPath, dependency: "backlog/dispatch.json" as const }
        : { status: input.status, path: projectsPath }))
    const waits = yield* readSettingsFile(waitsPath, (text) => parseBeatWaits(waitsPath, text).pipe(Effect.map(waitSettings)))
    const path = yield* Path.Path
    return {
      schema: settingsSchema,
      home,
      config,
      dispatch: dispatch.status === "read" ? { ...dispatch, value: dispatchSettings(dispatch.value) } : dispatch,
      projects,
      waits,
      relatedFiles: {
        ownerRules: path.join(home, "orchestrator.md"),
        personalAgentOverrides: path.join(home, "agents"),
        checkoutAgentOverrides: ".orc/agents"
      }
    }
  })

type Validation =
  | { readonly status: "valid" }
  | { readonly status: "invalid" | "unreadable" }
  | { readonly status: "blocked"; readonly dependency: EditableFile; readonly reason: FileProblem }

const verdict = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<Validation, never, R> =>
  effect.pipe(Effect.as({ status: "valid" } as const), Effect.catch(() => Effect.succeed({ status: "invalid" } as const)))

const validateSettings = (home: string, file: EditableFile, candidate: string): Effect.Effect<Validation, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function*() {
    const path = home + "/" + file
    switch (file) {
      case "config.json": {
        return yield* verdict(parseOrcConfig(path, candidate))
      }
      case "backlog/dispatch.json": {
        const dispatch = yield* Effect.option(parseDispatchConfig(path, candidate))
        if (Option.isNone(dispatch)) return { status: "invalid" }
        const projectsPath = home + "/backlog/projects.json"
        const projects = yield* readSettingsFile(projectsPath, (text) => parseProjects(projectsPath, text, dispatch.value.machines))
        if (projects.status === "missing" || projects.status === "read") return { status: "valid" }
        return { status: "blocked", dependency: "backlog/projects.json", reason: projects.status }
      }
      case "backlog/projects.json": {
        const dispatch = yield* parsedDispatch(home)
        if (dispatch.status !== "read") return { status: "blocked", dependency: "backlog/dispatch.json", reason: dispatch.status }
        return yield* verdict(parseProjects(path, candidate, dispatch.value.machines))
      }
    }
  })

export const runSettingsCli = <E, R>(args: SettingsArgs, orcHome: string, stdin: Effect.Effect<string, E, R>) =>
  Effect.gen(function*() {
    const path = yield* Path.Path
    const home = path.resolve(orcHome)
    if (args.kind === "ReadSettings") {
      yield* Console.log(JSON.stringify(yield* readSettings(home)))
      return
    }
    const file = args.file
    const validation = yield* stdin.pipe(
      Effect.flatMap((text) => validateSettings(home, file, text)),
      Effect.catch(() => Effect.succeed({ status: "unreadable" } as const))
    )
    yield* Console.log(JSON.stringify({ schema: validationSchema, file, ...validation }))
  })
