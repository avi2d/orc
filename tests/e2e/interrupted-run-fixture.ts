import { rename } from "node:fs/promises"
import { Database } from "bun:sqlite"
import { Schema } from "effect"
import { join } from "node:path"
import { writeScript } from "./no-sandbox-fixture"

export const stubPi = async (fakeBin: string, lines: ReadonlyArray<string>): Promise<void> => {
  const pi = join(fakeBin, "pi")
  await rename(pi, pi + "-fixture")
  await writeScript(pi, ['if [ "$1" != -p ]; then exec "$0-fixture" "$@"; fi', "TRACE='" + join(fakeBin, "trace") + "'", ...lines])
}

export const interceptGit = async (fakeBin: string, lines: ReadonlyArray<string>): Promise<void> => {
  const realGit = Bun.which("git")
  if (realGit === null) throw new Error("git is not on PATH")
  await writeScript(join(fakeBin, "git"), [...lines, "exec '" + realGit.replace(/'/g, "'\\''") + "' \"$@\""])
}

export const RunId = Schema.Struct({ id: Schema.String })
export const Count = Schema.Struct({ count: Schema.Int })

export const stripBoundaries = (env: Record<string, string>): void => {
  const db = new Database(join(env["ORC_HOME"] ?? "", "orc.sqlite"))
  try {
    db.query("DELETE FROM signals WHERE name = ?").run("run-boundary-v1")
  } finally {
    db.close()
  }
}
