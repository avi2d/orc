import { appendFileSync } from "node:fs"
import { appendFile } from "node:fs/promises"
import { Schema } from "effect"

const readResult = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({
  time_ms: Schema.Int,
  steps: Schema.Array(Schema.Struct({
    status: Schema.Literals(["passed", "failed", "blocked"]), comment: Schema.String, attachments: Schema.Array(Schema.String)
  }))
})))
const scenario = process.env["TEST_QASE_SCENARIO"]
const requestTimeouts = new WeakMap<AbortSignal, AbortController>()
if (scenario === "attachment-slow-twice" || scenario === "attachment-slow-always") {
  AbortSignal.timeout = () => {
    const controller = new AbortController()
    requestTimeouts.set(controller.signal, controller)
    return controller.signal
  }
  Bun.sleep = () => Promise.resolve()
}
const status = process.env["TEST_QASE_STATUS"] ?? "passed"
const log = process.env["TEST_QASE_LOG"]
if (!log) throw new Error("The Qase fixture needs a request log.")

if (scenario === "publish-deadline") {
  const timer = globalThis.setTimeout
  globalThis.setTimeout = Object.assign((...args: Parameters<typeof timer>) => {
    appendFileSync(log, JSON.stringify({ method: "CLOCK", path: "setTimeout", body: String(args[1]) }) + "\n")
    return timer(args[0], Math.min(args[1] ?? 0, 1_000), ...args.slice(2))
  }, timer)
}

let automation = scenario === "already-automated" ? 2 : 1
let attachmentPosts = 0
let resultPosts = 0
const uploads = new Map<string, string>()
let posted: ReturnType<typeof readResult> | undefined

const upload = async (request: Request): Promise<unknown> => {
  const parts = (await request.formData()).getAll("file[]")
  const files = parts.filter((part) => part instanceof File)
  if (files.length !== 8 || parts.length !== 8 || !files.every((file) => file.size > 24)) {
    return new Response("", { status: 400 })
  }
  return scenario === "missing-upload" ? [] : files.map(({ name }, index) => {
    const hash = "png-" + index
    uploads.set(hash, name)
    return { filename: name, hash }
  })
}

const answerCase = (request: Request): unknown => {
  if (scenario === "missing-case") return undefined
  if (request.method === "PATCH") {
    if (scenario === "failed-automation") return new Response("private-response-sentinel", { status: 403 })
    if (scenario === "invalid-automation-response") return Response.json({ status: true, result: { code: "private-response-sentinel" } })
    if (scenario !== "dropped-automation") automation = 2
    return { id: 1 }
  }
  return { id: 1, automation, steps: Array.from({ length: scenario === "short-case" ? 2 : 3 }, () => ({ action: "Qase action" })) }
}

const answer = (path: string, body: string, request: Request): unknown => {
  switch (path) {
    case "case/ORC/1": return answerCase(request)
    case "run/ORC": return { id: 92 }
    case "attachment/ORC": return upload(request)
    case "result/ORC/92":
      resultPosts += 1
      if (scenario === "rate-limited-once" ? resultPosts === 1 : scenario === "rate-limited-always") {
        return new Response("private-response-sentinel", { status: 429, headers: { "Retry-After": "0" } })
      }
      posted = readResult(body)
      return { case_id: 1, hash: "new-result" }
    case "result/ORC/new-result": return {
      case_id: 1, status,
      time_spent_ms: scenario === "wrong-duration" ? 0 : posted?.time_ms,
      steps: posted?.steps.map((step) => ({
        status: { passed: 1, failed: 2, blocked: 3 }[step.status],
        comment: scenario === "wrong-result" ? "lost step comment" : step.comment,
        attachments: step.attachments.map((hash) => ({ filename: uploads.get(hash) }))
      }))
    }
    case "run/ORC/92/complete": return scenario === "failed-completion"
      ? new Response("", { status: 403 }) : Response.json({ status: true })
    default: return undefined
  }
}

const requestOf = (input: string | URL | Request, init: RequestInit | ShellFetchOptions | undefined): Request => {
  const narrowed: RequestInit = {}
  if (init?.method !== undefined) narrowed.method = init.method
  if (init?.headers !== undefined) narrowed.headers = init.headers
  if (typeof init?.body === "string" || init?.body instanceof FormData) narrowed.body = init.body
  return new Request(input, narrowed)
}

const delayAttachment = async (signal: AbortSignal | null | undefined): Promise<void> => {
  attachmentPosts += 1
  const dropped = scenario === "attachment-dropped-once" && attachmentPosts === 1
  if (dropped) throw Object.assign(new Error("upload " + attachmentPosts + " timed out"), { name: "TimeoutError" })
  if (scenario === "publish-deadline") await Bun.sleep(2_000)
  if (scenario === "attachment-slow-always" || (scenario === "attachment-slow-twice" && attachmentPosts <= 2)) {
    const controller = signal && requestTimeouts.get(signal)
    if (!controller) throw new Error("Missing timeout signal")
    controller.abort(new DOMException("The operation timed out.", "TimeoutError"))
    controller.signal.throwIfAborted()
  }
}

globalThis.fetch = Object.assign(async (input: string | URL | Request, init?: RequestInit | ShellFetchOptions) => {
  const request = requestOf(input, init)
  const url = new URL(request.url)
  const path = url.pathname.replace("/v1/", "")
  const body = request.headers.get("Content-Type") === "application/json" ? await request.text() : ""
  await appendFile(log, JSON.stringify({ method: request.method, path, body }) + "\n")
  if (path === "attachment/ORC") await delayAttachment(init !== undefined && "signal" in init ? init.signal : undefined)
  if (scenario === "invalid-response") return Response.json({ status: true, result: { code: "private-response-sentinel" } })
  if (scenario === "http-error") return new Response("private-response-sentinel", { status: 403 })
  const result = await answer(path, body, request)
  if (result instanceof Response) return result
  if (result === undefined) return new Response("", { status: 404 })
  return Response.json({ status: true, result })
}, { preconnect: fetch.preconnect })
