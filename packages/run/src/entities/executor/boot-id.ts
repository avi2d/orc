import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { Effect, Option, Schema } from "effect"

export const BootId = Schema.String.check(Schema.isUUID())
const decodeBootId = Schema.decodeUnknownOption(BootId)

let bootId: string | undefined

export const currentBootId = (): string | undefined => {
  if (bootId !== undefined) return bootId
  if (process.platform !== "linux" && process.platform !== "darwin") return undefined
  const read = Effect.try(() => process.platform === "linux"
    ? readFileSync("/proc/sys/kernel/random/boot_id", "utf8")
    : execFileSync("/usr/sbin/sysctl", ["-n", "kern.bootsessionuuid"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 1000 })
  )
  bootId = Option.getOrUndefined(Effect.runSync(Effect.option(read)).pipe(
    Option.flatMap((value) => decodeBootId(value.trim().toLowerCase()))
  ))
  return bootId
}
