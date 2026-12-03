import { Effect } from "effect"
import { routeUpdateResult } from "../../../packages/run/src/entities/attention/index"
import { UPDATE_JSON_SCHEMA } from "../../../packages/run/src/entities/orc-update/index"
import { fixtureTime, type Stage } from "./manifest"
import { machine } from "./seed-config"

const at = (minutes: number) => fixtureTime("update-failed", minutes)

export const seedUpdateFailure = Effect.fnUntraced(function*(home: string, stage: Stage) {
  const backlog = home + "/backlog"
  yield* routeUpdateResult(backlog, {
    kind: "update", machine,
    result: {
      schema: UPDATE_JSON_SCHEMA, found: "0.28.1", running: "0.28.0", outcome: "failed", retryable: false,
      detail: "The installer refused the release because its checksum did not match.", output: null
    }
  }, at(-8))
  if (stage === "after") {
    yield* routeUpdateResult(backlog, {
      kind: "update", machine,
      result: { schema: UPDATE_JSON_SCHEMA, found: "0.28.1", running: "0.28.1", outcome: "current", detail: null, output: null }
    }, at(-2))
  }
  return { tasks: [], runs: [] }
})
