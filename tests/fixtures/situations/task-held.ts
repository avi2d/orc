import { Effect } from "effect"
import { fixtureTime, situations, type Stage } from "./manifest"
import { claim, task, writeTask } from "./seed-task"

const at = (minutes: number) => fixtureTime("task-held", minutes)

export const seedHeldTask = Effect.fnUntraced(function*(home: string, stage: Stage) {
  const backlog = home + "/backlog"
  const first = task(situations["task-held"].prerequisite, "Publish the plant photo list", "List which plants need new photos.", at(-45))
  const second = task(situations["task-held"].task, "Sort the plant photo gallery", "Sort photos by plant and use the published list to check for gaps.", at(-40))
  yield* writeTask(backlog, stage === "before" ? first : {
    ...first,
    state: {
      kind: "closed", claim: claim(at(-14)), closedAt: at(-3), postedAt: null,
      closing: {
        outcome: "done", started: { at: at(-12), log: backlog + "/logs/" + first.spec.id + ".log" },
        reason: "Published the list.", pr: null, report: null
      }
    }
  })
  yield* writeTask(backlog, {
    ...second,
    spec: { ...second.spec, dependsOn: [first.spec.id] },
    hold: stage === "before" ? {
      reason: "Wait for the plant photo list before sorting the gallery.", at: at(-15), until: null, answer: null, questions: []
    } : null
  })
  return { tasks: [first.spec.id, second.spec.id], runs: [] }
})
