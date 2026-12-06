import { Schema } from "effect"
import { project } from "../../fixtures/situations/herdr/pilot"

export class QaseReportError extends Error {}

export const response = <S extends Schema.ConstraintDecoder<unknown>>(result: S): ((input: unknown) => Schema.Struct.Type<{ readonly status: Schema.Literal<true>; readonly result: S }>) =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ status: Schema.Literal(true), result })))

type WriteRequest =
  | { readonly method: "POST"; readonly body: FormData | object }
  | { readonly method: "PATCH"; readonly body: object }

const retryRateLimit = async (send: () => Promise<Response | string>): Promise<Response | string> => {
  let res = await send()
  for (let limited = 0; typeof res !== "string" && res.status === 429 && limited < 3; limited++) {
    const wait = Number(res.headers.get("Retry-After") ?? 1)
    await res.body?.cancel()
    await Bun.sleep(Number.isFinite(wait) && wait >= 0 ? Math.min(wait, 10) * 1000 : 1000)
    res = await send()
  }
  return res
}

const gatewayStatuses = [502, 503, 504]

const failureOf = async (reply: Response | string): Promise<string> => {
  if (typeof reply === "string") return reply
  await reply.body?.cancel()
  return "HTTP " + reply.status
}

export const qaseClient = (token: string) => async (path: string, write?: WriteRequest): Promise<string> => {
  const body = write?.body
  const resource = path.split("/")[0]
  const headers = new Headers({ Token: token, Accept: "application/json" })
  if (body !== undefined && !(body instanceof FormData)) headers.set("Content-Type", "application/json")
  const upload = body instanceof FormData
  const send = async (): Promise<Response | string> => fetch("https://api.qase.io/v1/" + path, {
    headers, redirect: "error", signal: AbortSignal.timeout(upload ? 180_000 : 20_000),
    ...(write === undefined ? {} : { method: write.method, body: write.body instanceof FormData ? write.body : JSON.stringify(write.body) })
  }).catch((error: unknown) => error instanceof Error ? error.name + ": " + error.message : String(error))
  const failures: string[] = []
  const retryable = (reply: Response | string): boolean =>
    typeof reply === "string" || (body === undefined && gatewayStatuses.includes(reply.status))
  const retries = upload ? 3 : body === undefined ? 1 : 0
  let res = await retryRateLimit(send)
  for (let retry = 0; retry < retries && retryable(res); retry++) {
    failures.push(await failureOf(res))
    await Bun.sleep(upload ? 1000 * 2 ** retry : 500)
    res = await retryRateLimit(send)
  }
  if (typeof res === "string") {
    failures.push(res)
    throw new QaseReportError("Qase request failed for " + (body === undefined ? path : resource) + " (" + failures.join("; then ") + ").")
  }
  if (!res.ok) throw new QaseReportError("Qase returned HTTP " + res.status + " for " + resource + ".")
  return res.text()
}

const automated = 2
const caseId = response(Schema.Struct({ id: Schema.Int }))
const readCase = response(Schema.Struct({
  id: Schema.Int,
  automation: Schema.Literals([0, 1, automated]),
  steps: Schema.Array(Schema.Struct({
    action: Schema.NonEmptyString, steps: Schema.optional(Schema.NullOr(Schema.Array(Schema.Unknown)))
  }))
}))

const casePath = (id: number) => "case/" + project + "/" + id

export const checkCase = async (request: ReturnType<typeof qaseClient>, number: number, count: number): Promise<ReturnType<typeof readCase>["result"]> => {
  const entry = readCase(await request(casePath(number))).result
  const { id, steps } = entry
  if (id !== number) throw new QaseReportError("Qase returned a different case ID.")
  if (steps.length !== count || steps.some((step) => (step.steps?.length ?? 0) > 0)) {
    throw new QaseReportError(`${project}-${number} has ${steps.length} top-level steps in Qase; the automation needs ${count} steps without substeps.`)
  }
  return entry
}

export const markCaseAutomated = async (
  request: ReturnType<typeof qaseClient>, { id, automation }: Pick<ReturnType<typeof readCase>["result"], "id" | "automation">
): Promise<void> => {
  if (automation === automated) return
  const path = casePath(id)
  const accepted = caseId(await request(path, { method: "PATCH", body: { automation: automated } })).result
  const updated = readCase(await request(path)).result
  if (accepted.id !== id || updated.id !== id || updated.automation !== automated) {
    throw new QaseReportError(`Qase did not mark ${project}-${id} as automated.`)
  }
}
