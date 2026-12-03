import { Data, Effect, FileSystem, Path, Schema } from "effect"
import type { PlatformError } from "effect/PlatformError"
import type { ChildProcessSpawner } from "effect/process"
import { capture } from "../../shared/process/index"

export class AppInstallError extends Data.TaggedError("AppInstallError")<{
  readonly detail: string
}> {}

const launchedByNpm = (): boolean =>
  Bun.isStandaloneExecutable
    ? Bun.env.ORC_LAUNCHED_BINARY === process.execPath
    : Bun.env.ORC_LAUNCHED_MAIN === Bun.main

export const bundledAppDir = (): string =>
  (launchedByNpm() ? Bun.env.ORC_BUNDLED_APP_DIR : undefined)
    ?? (Bun.isStandaloneExecutable
      ? process.execPath.replace(/[\\/][^\\/]*$/, "/herdr-app")
      : import.meta.dir + "/../../../dist/herdr-app")

export const herdrAppSourceDir = (): string | null =>
  Bun.isStandaloneExecutable || launchedByNpm() ? null : import.meta.dir + "/../../../../herdr-app"

export const appHomeDir = (home: string): string => home + "/.config/herdr-app"

const KeysFile = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))
const KeysSection = Schema.Record(Schema.String, Schema.Unknown)

type Keys = Readonly<Record<string, Readonly<Record<string, unknown>>>>

interface KeyEntry {
  readonly section: string
  readonly key: string
}

interface SkippedKey extends KeyEntry {
  readonly kept: unknown
}

interface KeyChanges {
  readonly added: ReadonlyArray<KeyEntry>
  readonly updated: ReadonlyArray<KeyEntry>
  readonly removed: ReadonlyArray<KeyEntry>
  readonly skipped: ReadonlyArray<SkippedKey>
}

export interface KeysMerge extends KeyChanges {
  readonly keys: Readonly<Record<string, unknown>>
}

export interface AppInstall extends KeyChanges {
  readonly home: string
  readonly mods: ReadonlyArray<string>
  readonly layouts: ReadonlyArray<string>
}

const isOrcName = (name: string): boolean => name.startsWith("orc")

const sectionOf = (keys: Readonly<Record<string, unknown>>, section: string): Effect.Effect<Readonly<Record<string, unknown>>, AppInstallError> =>
  keys[section] === undefined
    ? Effect.succeed({})
    : Schema.decodeUnknownEffect(KeysSection)(keys[section]).pipe(
      Effect.mapError(() => new AppInstallError({ detail: `keys.json holds ${section} as no object of keys, so fix it by hand first` }))
    )

const orcLayout = "layout:orc"
const previousViewOrders = [
  ["orc-board", "orc-resources", "orc-agents", "orc-inbox", "orc-settings"],
  ["orc-chat", "orc-board", "orc-resources", "orc-agents", "orc-inbox", "orc-settings"]
]

const sameBinding = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right)

const isPreviousOrcBinding = (key: string, binding: unknown): boolean => {
  if (key === "cmd-k") return binding === "orc-drawer.toggle"
  const match = /^(?:cmd|ctrl)-([1-6])$/.exec(key)
  if (match === null) return false
  const index = Number(match[1]) - 1
  return previousViewOrders.some(order => {
    const child = order.at(index)
    return child !== undefined && sameBinding(binding, { command: "layout.select", args: { stack: "orc-views", child } })
  })
}

const removeRetiredBindings = (shipped: Readonly<Record<string, unknown>>, installed: Record<string, unknown>): ReadonlyArray<KeyEntry> => {
  const removed: Array<KeyEntry> = []
  for (const [key, binding] of Object.entries(installed)) {
    if (shipped[key] !== undefined || !isPreviousOrcBinding(key, binding)) continue
    delete installed[key]
    removed.push({ section: orcLayout, key })
  }
  return removed
}

export const mergeKeys = (
  mine: Readonly<Record<string, unknown>>,
  ours: Keys
): Effect.Effect<KeysMerge, AppInstallError> =>
  Effect.gen(function*() {
    const keys: Record<string, unknown> = { ...mine }
    const added: Array<KeyEntry> = []
    const updated: Array<KeyEntry> = []
    const removed: Array<KeyEntry> = []
    const skipped: Array<SkippedKey> = []
    for (const [section, bindings] of Object.entries(ours)) {
      const merged: Record<string, unknown> = { ...(yield* sectionOf(mine, section)) }
      for (const [key, action] of Object.entries(bindings)) {
        const current = merged[key]
        if (current === undefined) {
          merged[key] = action
          added.push({ section, key })
        } else if (!sameBinding(current, action)) {
          if (section === orcLayout && isPreviousOrcBinding(key, current)) {
            merged[key] = action
            updated.push({ section, key })
          } else {
            skipped.push({ section, key, kept: current })
          }
        }
      }
      if (section === orcLayout) removed.push(...removeRetiredBindings(bindings, merged))
      keys[section] = merged
    }
    return { keys, added, updated, removed, skipped }
  })

const fail = (detail: string) => (cause: PlatformError) => new AppInstallError({ detail: `${detail}: ${cause.message}` })

const keepInstallError = (detail: string) => (cause: PlatformError | AppInstallError) =>
  cause instanceof AppInstallError ? cause : fail(detail)(cause)

const readKeysText = (fs: FileSystem.FileSystem, file: string, missingDetail: string): Effect.Effect<Readonly<Record<string, unknown>>, AppInstallError> =>
  fs.readFileString(file).pipe(
    Effect.catchReason("PlatformError", "NotFound", () => Effect.fail(new AppInstallError({ detail: missingDetail }))),
    Effect.mapError(keepInstallError(`cannot read ${file}`)),
    Effect.flatMap((text) => Schema.decodeEffect(KeysFile)(text).pipe(
      Effect.mapError(() => new AppInstallError({ detail: `${file} holds no JSON object, so fix it by hand first` }))
    ))
  )

const readUserKeys = (fs: FileSystem.FileSystem, file: string): Effect.Effect<Readonly<Record<string, unknown>>, AppInstallError> =>
  readKeysText(fs, file, `cannot read ${file}, so run the Herdr App once first`)

const readBundledKeys = (fs: FileSystem.FileSystem, file: string): Effect.Effect<Keys, AppInstallError> =>
  readKeysText(fs, file, `cannot read the built Herdr App keys at ${file}, so run bun run build first`).pipe(
    Effect.flatMap((keys) => Effect.forEach(Object.keys(keys), (section) => sectionOf(keys, section).pipe(Effect.map((bindings) => [section, bindings] as const)))),
    Effect.map((sections) => Object.fromEntries(sections))
  )

const orcEntries = (fs: FileSystem.FileSystem, dir: string): Effect.Effect<ReadonlyArray<string>, AppInstallError> =>
  fs.readDirectory(dir).pipe(
    Effect.mapError(fail(`cannot read the built Herdr App files at ${dir}, so run bun run build first`)),
    Effect.flatMap((names) => {
      const foreign = names.filter((name) => !isOrcName(name))
      return foreign.length === 0
        ? Effect.succeed(names.toSorted())
        : Effect.fail(new AppInstallError({ detail: `${dir} holds ${foreign.join(", ")}, and orc installs only names that start with orc` }))
    })
  )

const replace = (fs: FileSystem.FileSystem, from: string, to: string): Effect.Effect<void, AppInstallError> =>
  fs.remove(to, { recursive: true, force: true }).pipe(
    Effect.andThen(fs.copy(from, to)),
    Effect.mapError(fail(`cannot copy ${from} to ${to}`))
  )

// Rebuilt on every install when the sources are present, so a build left by an older checkout is never copied.
export const readyBundledApp = (source: string | null, bundled: string): Effect.Effect<string, AppInstallError, FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    if (source === null || !(yield* fs.exists(path.join(source, "mods")).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(false))))) {
      return bundled
    }
    const built = yield* capture([process.execPath, path.join(source, "scripts", "build.ts"), bundled], null).pipe(
      Effect.mapError((error) => new AppInstallError({ detail: `cannot build the Herdr App files from ${source}: ${error.detail}` }))
    )
    if (built.exitCode !== 0) {
      return yield* Effect.fail(new AppInstallError({ detail: `cannot build the Herdr App files from ${source}: ${built.stderr.trim()}` }))
    }
    return bundled
  })

export const installApp = (source: string, home: string): Effect.Effect<AppInstall, AppInstallError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const mods = yield* orcEntries(fs, path.join(source, "mods"))
    const layouts = yield* orcEntries(fs, path.join(source, "layouts"))
    const ours = yield* readBundledKeys(fs, path.join(source, "keys.json"))
    const keysFile = path.join(home, "keys.json")
    const merge = yield* mergeKeys(yield* readUserKeys(fs, keysFile), ours)
    for (const dir of ["mods", "layouts"]) {
      yield* fs.makeDirectory(path.join(home, dir), { recursive: true }).pipe(Effect.mapError(fail(`cannot create ${path.join(home, dir)}`)))
    }
    for (const mod of mods) {
      yield* replace(fs, path.join(source, "mods", mod), path.join(home, "mods", mod))
    }
    for (const layout of layouts) {
      yield* replace(fs, path.join(source, "layouts", layout), path.join(home, "layouts", layout))
    }
    const { keys, ...changes } = merge
    if (changes.added.length + changes.updated.length + changes.removed.length > 0) {
      yield* fs.writeFileString(keysFile, JSON.stringify(keys, null, 2) + "\n").pipe(Effect.mapError(fail(`cannot write ${keysFile}`)))
    }
    return { home, mods, layouts, ...changes }
  })

export const formatAppInstall = (install: AppInstall): string => [
  `orc app install: copied the mods ${install.mods.join(", ")} into ${install.home}/mods`,
  `orc app install: copied ${install.layouts.join(", ")} into ${install.home}/layouts`,
  ...install.added.map((entry) => `orc app install: added ${entry.key} to ${entry.section} in keys.json`),
  ...install.updated.map((entry) => `orc app install: updated ${entry.key} in ${entry.section} in keys.json`),
  ...install.removed.map((entry) => `orc app install: removed ${entry.key} from ${entry.section} in keys.json`),
  ...install.skipped.map((entry) => `orc app install: skipped ${entry.key} in ${entry.section}, which keys.json already sets to ${JSON.stringify(entry.kept)}`),
  `orc app install: show it with herdr-app do layout.switch '{"name":"orc"}', and your layout.switch key brings back your own layout`
].join("\n")
