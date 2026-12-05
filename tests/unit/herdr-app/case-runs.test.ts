import { expect, test } from "bun:test"
import { themes } from "../../fixtures/situations/herdr/captures"
import { caseRuns, nativeCase } from "../../fixtures/situations/herdr/native-cases"
import { evidenceName } from "../../fixtures/situations/herdr/pilot"

const runsOf = (id: string) => caseRuns(nativeCase(id))

test("ORC-57 restarts at the fresh stage without relabeling Qase step 2 as step 1", () => {
  const runs = runsOf("ORC-57")
  expect(runs.map(({ stage, offset, steps }) => ({ stage, offset, frames: steps.map(step => step.length) }))).toEqual([
    { stage: "after", offset: 0, frames: [1] },
    { stage: "before", offset: 1, frames: [1] }
  ])
  for (const theme of themes) {
    expect(runs.flatMap(run => run.steps.flatMap((step, index) =>
      step.map((_, frame) => evidenceName(run.offset + index + 1, frame + 1, theme))))).toEqual([
      "step-1--frame-1--" + theme + ".png",
      "step-2--frame-1--" + theme + ".png"
    ])
  }
})

test("single-stage cases keep earlier clicks instead of restarting between Qase steps", () => {
  const runs = runsOf("ORC-51")
  expect(runs).toHaveLength(1)
  expect(runs[0].stage).toBe("after")
  expect(runs[0].offset).toBe(0)
  expect(runs[0].steps.map(step => step.length)).toEqual([1, 1, 1, 1, 1])
})

test("the pilot retains both frames of its third Qase step", () => {
  const runs = runsOf("ORC-1")
  expect(runs).toHaveLength(1)
  expect(runs[0].stage).toBe("after")
  expect(runs[0].steps.map(step => step.length)).toEqual([1, 1, 2])
})
