import { Console, Effect, FileSystem, Option, Path, Result, Schema } from "effect"
import { BacklogError, backlogPaths, parseTaskFile, type TaskFileError } from "../entities/backlog/index"
import { parseDispatchConfig, parseOrcConfig, parseProjects, type ConfigError } from "../shared/config/index"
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
    const info = yield* fs.stat(file)
    if (info.type !== "File") return { status: "unreadable" } as const
    const text = yield* fs.readFileString(file)
    return { status: "read", text } as const
  }).pipe(
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed({ status: "missing" } as const)),
    Effect.catchTag("PlatformError", () => Effect.succeed({ status: "unreadable" } as const))
  )

type ParseError = ConfigError | BacklogError | TaskFileError | Schema.SchemaError

const readSettingsFile = <A, R>(path: string, parse: (text: string) => Effect.Effect<A, ParseError, R>): Effect.Effect<SettingsReading<A>, never, FileSystem.FileSystem | R> =>
  Effect.gen(function*() {
    const input = yield* readText(path)
    if (input.status !== "read") return { status: input.status, path } as const
    return yield* parse(input.text).pipe(
      Effect.map((value) => ({ status: "read", path, value }) as const),
      Effect.catchTags({
        ConfigError: () => Effect.succeed({ status: "invalid", path } as const),
        BacklogError: () => Effect.succeed({ status: "invalid", path } as const),
        TaskFileError: () => Effect.succeed({ status: "invalid", path } as const),
        SchemaError: () => Effect.succeed({ status: "invalid", path } as const)
      })
    )
  })

const parsedDispatch = (home: string) => {
  const path = home + "/backlog/dispatch.json"
  return readSettingsFile(path, (text) => parseDispatchConfig(path, text))
}

const decodeSource = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))

const settingsSchema = "orc.app.settings.v1"
const validationSchema = "orc.app.settings.validation.v1"

const readWaitTaskTitle = Effect.fnUntraced(function*(backlog: string, task: string) {
  const paths = backlogPaths(backlog)
  for (const folder of ["closed", "taken", "new"] as const) {
    const file = paths.folder(folder) + "/" + task + ".md"
    const reading = yield* readSettingsFile(file, (text) => parseTaskFile(file, folder, text))
    if (reading.status === "read") return reading.value.spec.title.trim() || null
  }
  return null
})

const readSettingsWaits = Effect.fnUntraced(function*(backlog: string) {
  const path = backlog + "/waits.json"
  const reading = yield* readSettingsFile(path, (text) => parseBeatWaits(path, text).pipe(Effect.map(waitSettings)))
  if (reading.status !== "read") return reading
  const waits = yield* Effect.forEach(reading.value.waits, (entry) =>
    readWaitTaskTitle(backlog, entry.task).pipe(Effect.map((title) => ({ ...entry, title }))), { concurrency: 8 })
  return { ...reading, value: { at: reading.value.at, waits } }
})

const readSettings = (home: string) =>
  Effect.gen(function*() {
    const configPath = home + "/config.json"
    const projectsPath = home + "/backlog/projects.json"
    const config = yield* readSettingsFile(configPath, (text) => Effect.gen(function*() {
      const value = yield* parseOrcConfig(configPath, text)
      const source = yield* decodeSource(text)
      return orcSettings(value, source)
    }))
    const dispatchPath = home + "/backlog/dispatch.json"
    const dispatch = yield* readSettingsFile(dispatchPath, (text) => Effect.gen(function*() {
      const value = yield* parseDispatchConfig(dispatchPath, text)
      const source = yield* decodeSource(text)
      return { machines: value.machines, settings: dispatchSettings(value, source) }
    }))
    const projects = dispatch.status === "read"
      ? yield* readSettingsFile(projectsPath, (text) => parseProjects(projectsPath, text, dispatch.value.machines).pipe(Effect.map(projectSettings)))
      : yield* readText(projectsPath).pipe(Effect.map((input) => input.status === "read"
        ? { status: "blocked" as const, path: projectsPath, dependency: "backlog/dispatch.json" as const }
        : { status: input.status, path: projectsPath }))
    const waits = yield* readSettingsWaits(home + "/backlog")
    const path = yield* Path.Path
    return {
      schema: settingsSchema,
      home,
      config,
      dispatch: dispatch.status === "read" ? { ...dispatch, value: dispatch.value.settings } : dispatch,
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
  | { readonly status: "invalid"; readonly breaks?: "backlog/projects.json" }
  | { readonly status: "unreadable" }
  | { readonly status: "blocked"; readonly dependency: EditableFile; readonly reason: FileProblem }

const verdict = <A, R>(effect: Effect.Effect<A, ConfigError, R>): Effect.Effect<Validation, never, R> =>
  effect.pipe(Effect.as({ status: "valid" } as const), Effect.catchTag("ConfigError", () => Effect.succeed({ status: "invalid" } as const)))

const validateDispatch = (home: string, candidate: string): Effect.Effect<Validation, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function*() {
    const dispatch = yield* Effect.option(parseDispatchConfig(home + "/backlog/dispatch.json", candidate))
    if (Option.isNone(dispatch)) return { status: "invalid" }
    const projectsPath = home + "/backlog/projects.json"
    const projects = yield* readText(projectsPath)
    if (projects.status === "missing") return { status: "valid" }
    if (projects.status !== "read") return { status: "blocked", dependency: "backlog/projects.json", reason: projects.status }
    const current = yield* parsedDispatch(home)
    if (current.status === "read") {
      const baseline = yield* Effect.option(parseProjects(projectsPath, projects.text, current.value.machines))
      if (Option.isNone(baseline)) return { status: "blocked", dependency: "backlog/projects.json", reason: "invalid" }
    }
    const proposed = yield* Effect.option(parseProjects(projectsPath, projects.text, dispatch.value.machines))
    if (Option.isSome(proposed)) return { status: "valid" }
    return current.status === "read"
      ? { status: "invalid", breaks: "backlog/projects.json" }
      : { status: "blocked", dependency: "backlog/dispatch.json", reason: current.status }
  })

const validateSettings = (home: string, file: EditableFile, candidate: string): Effect.Effect<Validation, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function*() {
    const path = home + "/" + file
    switch (file) {
      case "config.json": {
        return yield* verdict(parseOrcConfig(path, candidate))
      }
      case "backlog/dispatch.json": {
        return yield* validateDispatch(home, candidate)
      }
      case "backlog/projects.json": {
        const dispatch = yield* parsedDispatch(home)
        if (dispatch.status !== "read") return { status: "blocked", dependency: "backlog/dispatch.json", reason: dispatch.status }
        return yield* verdict(parseProjects(path, candidate, dispatch.value.machines))
      }
    }
  })

export const runSettingsCli = <R>(args: SettingsArgs, orcHome: string, stdin: Effect.Effect<string, "stdin unreadable", R>): Effect.Effect<void, never, R | FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function*() {
    const path = yield* Path.Path
    const home = path.resolve(orcHome)
    if (args.kind === "ReadSettings") {
      yield* Console.log(JSON.stringify(yield* readSettings(home)))
      return
    }
    const file = args.file
    const input = yield* Effect.result(stdin)
    const validation: Validation = Result.isFailure(input)
      ? { status: "unreadable" }
      : yield* validateSettings(home, file, input.success)
    yield* Console.log(JSON.stringify({ schema: validationSchema, file, ...validation }))
  })
