import { Schema } from "effect"
import { project } from "../../fixtures/situations/herdr/pilot"

export class QaseReportError extends Error {}

export const response = <S extends Schema.ConstraintDecoder<unknown>>(result: S): ((input: unknown) => Schema.Struct.Type<{ readonly status: Schema.Literal<true>; readonly result: S }>) =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ status: Schema.Literal(true), result })))

export const qaseClient = (token: string) => async (path: string, body?: FormData | object): Promise<string> => {
  const resource = path.split("/")[0]
  const headers = new Headers({ Token: token, Accept: "application/json" })
  if (body !== undefined && !(body instanceof FormData)) headers.set("Content-Type", "application/json")
  const upload = body instanceof FormData
  const send = async (): Promise<Response | string> => fetch("https://api.qase.io/v1/" + path, {
    headers, redirect: "error", signal: AbortSignal.timeout(upload ? 60_000 : 20_000),
    ...(body === undefined ? {} : { method: "POST", body: body instanceof FormData ? body : JSON.stringify(body) })
  }).catch((error: unknown) => error instanceof Error ? error.name + ": " + error.message : String(error))
  const failures: string[] = []
  let res = await send()
  const gatewayError = typeof res !== "string" && body === undefined && [502, 503, 504].includes(res.status)
  if ((body === undefined || upload) && (typeof res === "string" || gatewayError)) {
    if (typeof res === "string") failures.push(res)
    else {
      failures.push("HTTP " + res.status)
      await res.body?.cancel()
    }
    await Bun.sleep(500)
    res = await send()
  }
  if (typeof res === "string") {
    failures.push(res)
    throw new QaseReportError("Qase request failed for " + (body === undefined ? path : resource) + " (" + failures.join("; then ") + ").")
  }
  if (!res.ok) throw new QaseReportError("Qase returned HTTP " + res.status + " for " + resource + ".")
  return res.text()
}

const readCase = response(Schema.Struct({
  id: Schema.Int,
  steps: Schema.Array(Schema.Struct({
    action: Schema.NonEmptyString, steps: Schema.optional(Schema.NullOr(Schema.Array(Schema.Unknown)))
  }))
}))

export const checkCase = async (request: ReturnType<typeof qaseClient>, number: number, count: number): Promise<ReturnType<typeof readCase>["result"]["steps"]> => {
  const { id, steps } = readCase(await request("case/" + project + "/" + number)).result
  if (id !== number) throw new QaseReportError("Qase returned a different case ID.")
  if (steps.length !== count || steps.some((step) => (step.steps?.length ?? 0) > 0)) {
    throw new QaseReportError(`${project}-${number} has ${steps.length} top-level steps in Qase; the automation needs ${count} steps without substeps.`)
  }
  return steps
}
