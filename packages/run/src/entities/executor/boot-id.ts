import { Effect, Option, Schema } from "effect"

export const BootId = Schema.String.check(Schema.isUUID())
const decodeBootId = Schema.decodeUnknownOption(BootId)

let bootId: string | undefined

const readSysctl = Effect.tryPromise(() => {
  const child = Bun.spawn(["/usr/sbin/sysctl", "-n", "kern.bootsessionuuid"], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    signal: AbortSignal.timeout(1000)
  })
  return Promise.all([new Response(child.stdout).text(), child.exited])
}).pipe(
  Effect.filterOrFail(([, code]) => code === 0, ([, code]) => `sysctl exited with code ${code}`),
  Effect.map(([stdout]) => stdout)
)

const readRaw = process.platform === "linux"
  ? Effect.tryPromise(() => Bun.file("/proc/sys/kernel/random/boot_id").text())
  : readSysctl

export const currentBootId: Effect.Effect<string | undefined> = Effect.suspend(() => {
  if (bootId !== undefined) return Effect.succeed(bootId)
  if (process.platform !== "linux" && process.platform !== "darwin") return Effect.succeed(undefined)
  return Effect.option(readRaw).pipe(Effect.map((value) => {
    bootId = Option.getOrUndefined(value.pipe(Option.flatMap((text) => decodeBootId(text.trim().toLowerCase()))))
    return bootId
  }))
})
