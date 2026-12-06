import { type ExecResult, exec } from "herdr"
import { type Guard, guardJson } from "./guard"

type ReadResult<A> =
  | { readonly kind: "ok"; readonly value: A }
  | { readonly kind: "failed"; readonly reason: string }

export type Reading<A> = { readonly kind: "reading" } | ReadResult<A>

const firstLine = (text: string): string => text.trim().split("\n")[0] ?? ""

const firstOutputLine = (result: ExecResult): string => firstLine(result.stderr) || firstLine(result.stdout)

export const actionError = (result: ExecResult): string =>
  firstOutputLine(result) || `The command exited with code ${result.code}.`

const exitReason = (line: string, result: ExecResult): string => {
  const said = firstOutputLine(result)
  return said === "" ? `${line} exited ${result.code}` : `${line} exited ${result.code}: ${said}`
}

const execFailure = (command: string, error: unknown): string => {
  const message = firstLine(error instanceof Error ? error.message : typeof error === "string" ? error : "")
  if (message.startsWith(`\`herdr.exec\`: cannot run ${command}: `) && message.endsWith(" (os error 2)")) {
    return `Could not start ${command}. Check that it is on PATH.`
  }
  return message || `Could not run ${command}.`
}

export const readText = (command: string, args: ReadonlyArray<string>): Promise<ReadResult<string>> => {
  const line = [command, ...args].join(" ")
  return exec(command, [...args]).then(
    (result): ReadResult<string> =>
      result.code === 0
        ? { kind: "ok", value: result.stdout }
        : { kind: "failed", reason: exitReason(line, result) },
    (error: unknown): ReadResult<string> => ({ kind: "failed", reason: execFailure(command, error) })
  )
}

const readingOf = <A>(command: string, args: ReadonlyArray<string>, text: string, guard: Guard<A>): Reading<A> => {
  const guarded = guardJson(text, guard)
  return guarded.kind === "ok"
    ? { kind: "ok", value: guarded.value }
    : { kind: "failed", reason: `${[command, ...args].join(" ")} printed a document this view cannot read: ${guarded.reason}` }
}

export const readJson = <A>(command: string, args: ReadonlyArray<string>, guard: Guard<A>): Promise<Reading<A>> =>
  readText(command, args).then((reading): Reading<A> => reading.kind === "ok" ? readingOf(command, args, reading.value, guard) : reading)

// Output identical to the last read gives back the same Reading object, so a caller can skip rebuilding by comparing references.
export const rememberedJson = <A>(command: string, args: ReadonlyArray<string>, guard: Guard<A>): (() => Promise<Reading<A>>) => {
  let last: { readonly text: string; readonly reading: Reading<A> } | null = null
  return () => readText(command, args).then((reading): Reading<A> => {
    if (reading.kind !== "ok") return reading
    if (last?.text === reading.value) return last.reading
    const read = readingOf(command, args, reading.value, guard)
    last = { text: reading.value, reading: read }
    return read
  })
}
