import { type ExecResult, exec } from "herdr"
import { type Guard, guardJson } from "./guard"

export type Reading<A> =
  | { readonly kind: "reading" }
  | { readonly kind: "ok"; readonly value: A }
  | { readonly kind: "failed"; readonly reason: string }

const firstLine = (text: string): string => text.trim().split("\n")[0] ?? ""

const firstOutputLine = (result: ExecResult): string => firstLine(result.stderr) || firstLine(result.stdout)

export const actionError = (result: ExecResult): string =>
  firstOutputLine(result) || `The command exited with code ${result.code}.`

const exitReason = (line: string, result: ExecResult): string => {
  const said = firstOutputLine(result)
  return said === "" ? `${line} exited ${result.code}` : `${line} exited ${result.code}: ${said}`
}

export const readText = (command: string, args: ReadonlyArray<string>): Promise<Reading<string>> => {
  const line = [command, ...args].join(" ")
  return exec(command, [...args]).then(
    (result): Reading<string> =>
      result.code === 0
        ? { kind: "ok", value: result.stdout }
        : { kind: "failed", reason: exitReason(line, result) },
    (): Reading<string> => ({ kind: "failed", reason: `Could not start ${command}. Check that it is on PATH.` })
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
