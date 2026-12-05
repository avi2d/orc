import type { SituationId, Stage } from "../manifest"
import type { VisualFrame } from "./case-types"
import { nativeCase } from "./native-cases"
import { stage } from "./pilot"

interface VisualRun {
  readonly driver: "visual"
  readonly situation: SituationId
  readonly stage: Stage
  readonly firstStep: number
  readonly steps: Array<readonly VisualFrame[]>
}

type PilotRun = Extract<ReturnType<typeof nativeCase>, { readonly driver: "pilot" }> & { readonly firstStep: number }

export const caseRuns = (id: string): Array<PilotRun | VisualRun> => {
  const selected = nativeCase(id)
  if (selected.driver === "pilot") return [{ ...selected, firstStep: 0 }]
  const runs: VisualRun[] = []
  for (const [index, step] of selected.steps.entries()) {
    const fixtureStage = step.stage ?? selected.stage ?? stage
    const previous = runs.at(-1)
    if (previous?.stage === fixtureStage) previous.steps.push(step.frames)
    else runs.push({ driver: "visual", situation: selected.situation, stage: fixtureStage, firstStep: index, steps: [step.frames] })
  }
  return runs
}
