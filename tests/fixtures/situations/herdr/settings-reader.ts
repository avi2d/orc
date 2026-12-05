import { BunServices } from "@effect/platform-bun"
import { Effect } from "effect"
import { runSettingsCli } from "../../../../packages/run/src/app/settings-cli"

const home = process.argv[2]
if (home === undefined) throw new Error("Pass the synthetic Settings home.")
await Effect.runPromise(runSettingsCli({ kind: "ReadSettings" }, home, Effect.fail("stdin unreadable")).pipe(Effect.provide(BunServices.layer)))
