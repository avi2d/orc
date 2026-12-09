import { Effect, Result, Schema } from "effect"
import { ReviewFindings, type ReviewFinding, type ReviewTurnProblem } from "../../shared/review-contract/index"
import { retryPrompt } from "../../shared/review-prompt/index"
import type { AgentRunner, ReviewAgentRequest } from "./ports"

const maxAnswers = 2
const decodeFindings = Schema.decodeUnknownResult(Schema.fromJsonString(ReviewFindings))

const readFindings = (text: string | null): Result.Result<ReadonlyArray<ReviewFinding>, string> =>
  text === null
    ? Result.fail("the reply did not stop cleanly")
    : decodeFindings(text.trim()).pipe(Result.mapError((error) => error.message))

export const reviewTurn = Effect.fnUntraced(function*<E>(
  request: Pick<ReviewAgentRequest, "revision" | "reviewer" | "prompt">,
  runAgent: AgentRunner<E>
): Effect.fn.Return<Result.Result<ReadonlyArray<ReviewFinding>, ReviewTurnProblem>, E> {
  const { model, slot } = request.reviewer
  let next: ReviewAgentRequest = { ...request, resumeSession: null }
  let problem = ""
  for (let answer = 0; answer < maxAnswers; answer += 1) {
    const reply = yield* runAgent(next)
    if (reply.kind !== "reply") {
      return Result.fail({ ...reply, message: reply.message || "Reviewer could not run (" + reply.kind + ").", slot, model })
    }
    const findings = readFindings(reply.text)
    if (Result.isSuccess(findings)) return Result.succeed(findings.success)
    problem = findings.failure
    const retry = retryPrompt(problem)
    next = { ...request, prompt: reply.session === null ? request.prompt + "\n\n" + retry : retry, resumeSession: reply.session }
  }
  return Result.fail({ kind: "invalid-reply", message: "No readable findings after " + maxAnswers.toString() + " replies: " + problem, slot, model })
})
