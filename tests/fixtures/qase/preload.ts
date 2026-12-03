import { appendFile } from "node:fs/promises"

const names = ["thread--graphite--actual.png", "thread--paper--actual.png"]
const status = process.env["TEST_QASE_STATUS"] ?? "passed"
const scenario = process.env["TEST_QASE_SCENARIO"]
const log = process.env["TEST_QASE_LOG"]
if (!log) throw new Error("The Qase fixture needs a request log.")

const upload = async (request: Request): Promise<unknown> => {
  const files = (await request.formData()).getAll("file[]")
  const valid = files.length === 2 && files.every((file) => file instanceof File && names.includes(file.name) && file.size > 24)
  if (!valid) return new Response("", { status: 400 })
  return scenario === "missing-upload" ? [] : names.map((filename, index) => ({ filename, hash: "png-" + index }))
}

const answer = (request: Request, url: URL, path: string): unknown => {
  switch (path) {
    case "project/ORC": return { code: "ORC" }
    case "case/ORC/1": return { id: 1, suite_id: 3 }
    case "run/ORC": return request.method === "GET"
      ? { entities: [{ id: 91, title: url.searchParams.get("search"), end_time: "2026-11-20T12:00:00Z" }] }
      : { id: 92 }
    case "result/ORC": return request.method === "GET" ? { entities: [{ case_id: 1, hash: "old-result", status: "failed" }] } : undefined
    case "attachment/ORC": return upload(request)
    case "result/ORC/92": return { case_id: 1, hash: "new-result" }
    case "result/ORC/new-result":
    case "result/ORC/old-result":
      return { case_id: 1, status: scenario === "wrong-result" ? "blocked" : status, attachments: status === "passed" ? names.map((filename) => ({ filename })) : [] }
    case "run/ORC/92/complete": return Response.json({ status: true })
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

globalThis.fetch = Object.assign(async (input: string | URL | Request, init?: RequestInit | ShellFetchOptions) => {
  const request = requestOf(input, init)
  const url = new URL(request.url)
  const path = url.pathname.replace("/v1/", "")
  const body = request.headers.get("Content-Type") === "application/json" ? await request.text() : ""
  await appendFile(log, JSON.stringify({ method: request.method, path, body }) + "\n")
  if (scenario === "invalid-response") return Response.json({ status: true, result: { code: "private-response-sentinel" } })
  if (scenario === "http-error") return new Response("private-response-sentinel", { status: 403 })
  const result = await answer(request, url, path)
  if (result instanceof Response) return result
  if (result === undefined) return new Response("", { status: 404 })
  return Response.json({ status: true, result })
}, { preconnect: fetch.preconnect })
