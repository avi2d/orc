import { createHash } from "node:crypto"
import { Option, Schema } from "effect"
import type { AdapterRequestV1, AdapterResponseV1 } from "../../shared/dispatch-contract/index"
import { AbsolutePath, ProviderId } from "../../shared/config/index"
import { reportKinds, TaskId } from "../../shared/lib/index"

export const QueueInputSchema = Schema.Struct({
  checkout: AbsolutePath,
  provider: ProviderId,
  body: Schema.String,
  kind: Schema.optional(Schema.Literals(reportKinds))
})

export type QueueInput = typeof QueueInputSchema.Type
export type ExecutorCommand = (typeof AdapterRequestV1.Type)["commands"][number]
export type CommandOutcome = (typeof AdapterResponseV1.Type)["results"][number]["outcome"]
type CommandKey = ExecutorCommand["key"]
export type AttemptKey = CommandKey & { readonly attemptId: string }

const digest = (value: string): string => createHash("sha256").update(value).digest("hex")

export const attemptObjectId = (key: AttemptKey): string => digest(JSON.stringify([key.homeId, key.taskId, key.attemptId]))
export const branchFor = (key: AttemptKey): string => "orc/executor/" + digest(key.homeId) + "/" + key.taskId
export const receiptLabel = (id: string): string => "orc-attempt:" + id

export const executorGroup = "orc-executor"
export const attemptInputPath = (home: string, id: string): string => home + "/runner/executor/" + id + ".md"

const Launch = Schema.Struct({
  dir: AbsolutePath,
  id: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))
})

export type Launch = typeof Launch.Type
export const executorLaunchEnv = "ORC_EXECUTOR_LAUNCH"
export const decodeLaunch = Schema.decodeUnknownEffect(Schema.fromJsonString(Launch))
export const decodeQueueInput = Schema.decodeUnknownEffect(QueueInputSchema)
const decodeLaunchOption = Schema.decodeUnknownOption(Schema.fromJsonString(Launch))

export const executorForRun = (runDir: string): Launch | null => {
  const launch = Option.getOrNull(decodeLaunchOption(Bun.env[executorLaunchEnv]))
  return launch !== null && runDir.replaceAll("\\", "/").endsWith("/" + launch.id) ? launch : null
}
