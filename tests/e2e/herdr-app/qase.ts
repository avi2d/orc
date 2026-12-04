import { Schema } from "effect"
import { caseId, caseNumber, pilotSteps, project } from "../../fixtures/situations/herdr/pilot"

export class QaseReportError extends Error {}

export const response = <S extends Schema.ConstraintDecoder<unknown>>(result: S) =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ status: Schema.Literal(true), result })))

export const qaseClient = (token: string) => async (path: string, body?: FormData | object): Promise<string> => {
  const resource = path.split("/")[0]
  const headers = new Headers({ Token: token, Accept: "application/json" })
  if (body !== undefined && !(body instanceof FormData)) headers.set("Content-Type", "application/json")
  const res = await fetch("https://api.qase.io/v1/" + path, {
    headers, redirect: "error", signal: AbortSignal.timeout(20_000),
    ...(body === undefined ? {} : { method: "POST", body: body instanceof FormData ? body : JSON.stringify(body) })
  }).catch(() => { throw new QaseReportError("Qase request failed for " + resource + ".") })
  if (!res.ok) throw new QaseReportError("Qase returned HTTP " + res.status + " for " + resource + ".")
  return res.text()
}

const readCase = response(Schema.Struct({
  id: Schema.Literal(caseNumber),
  steps: Schema.Array(Schema.Struct({
    action: Schema.NonEmptyString, steps: Schema.optional(Schema.NullOr(Schema.Array(Schema.Unknown)))
  }))
}))

export const checkCase = async (request: ReturnType<typeof qaseClient>) => {
  const { steps } = readCase(await request("case/" + project + "/" + caseNumber)).result
  if (steps.length !== pilotSteps.length || steps.some((step) => (step.steps?.length ?? 0) > 0)) {
    throw new QaseReportError(caseId + " has " + steps.length + " top-level steps in Qase; the pilot requires " +
      pilotSteps.length + " steps without substeps.")
  }
  return steps
}

if (import.meta.main) {
  try {
    const token = process.env["QASE_TESTOPS_API_TOKEN"]
    if (!token) throw new QaseReportError("Set QASE_TESTOPS_API_TOKEN to check the live Qase case.")
    const steps = await checkCase(qaseClient(token))
    console.log(caseId + ": " + steps.length + " Qase steps match the native automation.")
  } catch (error) {
    console.error(error instanceof QaseReportError ? error.message : "Could not read the Qase case.")
    process.exitCode = 1
  }
}
