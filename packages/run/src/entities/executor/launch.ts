import { Effect, FileSystem, Schema } from "effect"
import { OrcRunError } from "../../shared/lib/index"
import { openExecutor } from "./database"
import { attemptInputPath, decodeLaunch, executorLaunchEnv, QueueInputSchema, type Launch } from "./identity"
import { attemptById, claimLaunch } from "./receipts"

const decodeInput = Schema.decodeUnknownEffect(Schema.fromJsonString(QueueInputSchema))
const refuse = (message: string) => new OrcRunError({ message: "orc: " + message })

export const claimExecutorRun = (
  raw: string | undefined,
  home: string,
  request: { readonly cwd: string; readonly branch?: string | undefined; readonly taskFile: string | null | undefined }
): Effect.Effect<(Launch & { readonly body: string }) | null, OrcRunError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    if (raw === undefined) return null
    const launch = yield* decodeLaunch(raw).pipe(Effect.mapError(() => refuse("cannot decode " + executorLaunchEnv)))
    const fs = yield* FileSystem.FileSystem
    return yield* openExecutor(launch.dir, (executor) => Effect.gen(function*() {
      const receipt = yield* attemptById(executor.db, launch.id)
      const configured = receipt === null || !Object.hasOwn(executor.machine.homes, receipt.home_id)
        ? undefined
        : executor.machine.homes[receipt.home_id]
      if (receipt === null || configured === undefined || home !== configured.path || request.branch !== receipt.branch ||
        request.taskFile !== attemptInputPath(home, launch.id) || (yield* fs.realPath(request.cwd)) !== receipt.project) {
        return yield* refuse("the run does not match its executor receipt")
      }
      if (!(yield* claimLaunch(executor.db, launch.id))) {
        return yield* refuse("the executor attempt was already started or finished")
      }
      const { body } = yield* decodeInput(receipt.input)
      return { ...launch, body }
    })).pipe(Effect.mapError((error) => error instanceof OrcRunError ? error : refuse("cannot start the executor attempt")))
  })
