import { execFile } from "node:child_process"
import { readFile } from "node:fs/promises"
import { promisify } from "node:util"
import { Effect, Option, Schema } from "effect"

export const BootId = Schema.String.check(Schema.isUUID())
const decodeBootId = Schema.decodeUnknownOption(BootId)
const run = promisify(execFile)

let bootId: string | undefined

const readRaw = process.platform === "linux"
  ? Effect.tryPromise(() => readFile("/proc/sys/kernel/random/boot_id", "utf8"))
  : Effect.tryPromise(() => run("/usr/sbin/sysctl", ["-n", "kern.bootsessionuuid"], { encoding: "utf8", timeout: 1000 })).pipe(
    Effect.map(({ stdout }) => stdout)
  )

export const currentBootId: Effect.Effect<string | undefined> = Effect.suspend(() => {
  if (bootId !== undefined) return Effect.succeed(bootId)
  if (process.platform !== "linux" && process.platform !== "darwin") return Effect.succeed(undefined)
  return Effect.option(readRaw).pipe(Effect.map((value) => {
    bootId = Option.getOrUndefined(value.pipe(Option.flatMap((text) => decodeBootId(text.trim().toLowerCase()))))
    return bootId
  }))
})
