import { hasBlockingQuestion, isBlockingQuestion } from "../../entities/review-gate/index"
import { failingText } from "../../entities/agent/index"
import { parentBranch, taskBranch } from "../../entities/backlog/index"
import { orcGroup } from "../../shared/process/index"
import type { RunnerResult } from "./runner-result"

const headLine = (result: RunnerResult): string => {
  switch (result.status) {
    case "unknown": {
      return result.task + ": no pueue task in group " + orcGroup + " holds it"
    }
    case "queued":
    case "stashed": {
      return result.task + ": " + result.status + " as pueue task " + result.pueueTask
    }
    case "running":
    case "paused": {
      return result.task + ": " + result.status + " as pueue task " + result.pueueTask + " since " + result.started +
        (result.outputAt === undefined ? "" : ", output last written " + result.outputAt)
    }
    case "succeeded": {
      return result.task + ": succeeded as pueue task " + result.pueueTask + ", " + result.started + " to " + result.ended
    }
    case "failed": {
      return result.task + ": failed as pueue task " + result.pueueTask + ", " + result.started + " to " + result.ended + ": " + result.reason
    }
  }
}

const runLine = (task: string, run: NonNullable<RunnerResult["run"]> | null): string =>
  run === null
    ? "orc holds no run on " + taskBranch(task) + " or " + parentBranch(task)
    : "orc run " + run.id + " " + run.status + (run.prLink === null ? "" : ", PR " + run.prLink) + (run.report === undefined ? "" : ", report " + run.report) +
      (run.endReason === null ? "" : ": " + run.endReason) +
      (run.asking === undefined || !hasBlockingQuestion(run.asking) ? "" : ", waiting until " + run.asking.until + " for the owner's answer to " + run.asking.questions.filter(isBlockingQuestion).map((question) => question.id).join(", ")) +
      (run.failing === undefined ? "" : ", " + failingText(run.failing) + " since " + run.failing.since)

export const formatResult = (result: RunnerResult): string =>
  result.status === "unknown" && result.run == null ? headLine(result) : [headLine(result), runLine(result.task, result.run ?? null)].join("\n")
