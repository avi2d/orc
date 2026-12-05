export const project = "ORC"
const caseNumber = 1
export const caseId = `${project}-${caseNumber}` as const
export const situation = "thread-late"
export const stage = "after" as const
export const runLabel = "garden-2-add-a-printable"
export const runId = "fixture-late"

export const pilotSteps = [
  [{ click: "agentsTab", checks: ["runListed"] }],
  [{ click: "runRow", checks: ["runId", "stopped"] }],
  [
    { click: "threadTab", checks: ["answerHeading", "questionHidden"] },
    { click: "answerDisclosure", checks: ["answerHeading", "questionInside", "runId", "stopped", "noDelivery"] }
  ]
] as const

export const evidenceName = (step: number, frame: number, theme: "graphite" | "paper"): string =>
  `step-${step}--frame-${frame}--${theme}.png`
