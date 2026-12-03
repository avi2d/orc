import { appendFile } from "node:fs/promises"

const names = ["thread--graphite--actual.png", "thread--paper--actual.png"]
const status = process.env["TEST_QASE_STATUS"] ?? "passed"
const scenario = process.env["TEST_QASE_SCENARIO"]
const log = process.env["TEST_QASE_LOG"]
if (!log) throw new Error("The Qase fixture needs a request log.")

globalThis.fetch = Object.assign(async (input: string | URL | Request, init?: RequestInit) => {
  const request = new Request(input, init)
  const url = new URL(request.url)
  const path = url.pathname.replace("/v1/", "")
  const body = request.headers.get("Content-Type") === "application/json" ? await request.text() : ""
  await appendFile(log, JSON.stringify({ method: request.method, path, body }) + "\n")
  if (scenario === "invalid-response") return Response.json({ status: true, result: { code: "private-response-sentinel" } })
  if (scenario === "http-error") return new Response("private-response-sentinel", { status: 403 })
  let result: unknown
  if (path === "project/ORC") result = { code: "ORC" }
  else if (path === "case/ORC/1") result = { id: 1, suite_id: 3 }
  else if (path === "run/ORC" && request.method === "GET") {
    result = { entities: [{ id: 91, title: url.searchParams.get("search"), end_time: "2026-11-20T12:00:00Z" }] }
  } else if (path === "result/ORC" && request.method === "GET") {
    result = { entities: [{ case_id: 1, hash: "old-result", status: "failed" }] }
  } else if (path === "run/ORC") result = { id: 92 }
  else if (path === "attachment/ORC") {
    const form = await request.formData()
    const files = form.getAll("file[]")
    if (files.length !== 2 || !files.every((file) => file instanceof File && names.includes(file.name) && file.size > 24)) {
      return new Response("", { status: 400 })
    }
    result = scenario === "missing-upload" ? [] : names.map((filename, index) => ({ filename, hash: "png-" + index }))
  } else if (path === "result/ORC/92") result = { case_id: 1, hash: "new-result" }
  else if (path === "result/ORC/new-result" || path === "result/ORC/old-result") {
    result = { case_id: 1, status: scenario === "wrong-result" ? "blocked" : status, attachments: status === "passed" ? names.map((filename) => ({ filename })) : [] }
  } else if (path === "run/ORC/92/complete") return Response.json({ status: true })
  else return new Response("", { status: 404 })
  return Response.json({ status: true, result })
}, { preconnect: fetch.preconnect })
