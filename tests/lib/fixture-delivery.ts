import { Effect } from "effect"
import { fixedReviewers } from "../../packages/run/src/features/running-a-task/run-deliverer"
import type { RunDeliverer } from "../../packages/run/src/features/running-a-task/run-record"

const ok = Effect.succeed({ stdout: "", stderr: "", exitCode: 0 })

export const fixtureDelivery = {
  kind: "direct-PR",
  reviewers: fixedReviewers({
    kind: "reviewer", model: "example/reviewer", thinking: "low", tools: ["read"],
    body: "Review the task.", path: "bundled/reviewer.md", source: "bundled"
  }),
  opener: {
    fetch: ok, push: ok, existing: ok,
    create: () => Effect.succeed({ stdout: "https://github.com/o/r/pull/7", stderr: "", exitCode: 0 })
  }
} satisfies RunDeliverer
