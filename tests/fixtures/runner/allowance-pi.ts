import { appendFile, mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type registerAsk from "../../../packages/run/src/entities/agent/orc-ask-extension"

const fixtureDir = process.argv.at(2)
const args = process.argv.slice(3)
if (args[0] === "--mode") {
  await Bun.stdin.text()
  console.log(JSON.stringify({ id: "orc-models", type: "response", command: "get_available_models", success: true, data: { models: [{ provider: "acme-go", id: "coder-1", contextWindow: 262144 }] } }))
  process.exit(0)
}
if (args[0] !== "-p") process.exit(args[0] === "auth" ? 0 : 2)

const flag = (name: string): string => {
  const index = args.indexOf(name)
  const value = index === -1 ? undefined : args.at(index + 1)
  if (value === undefined) throw new Error("Pi received no " + name)
  return value
}
if (fixtureDir === undefined) throw new Error("Pi received no fixture directory")
const prompt = await Bun.stdin.text()
const sessionId = "0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5d"
const work = (source: string): Promise<void> => appendFile(join(fixtureDir, "image-work"), source + "\n")
if (args.includes("--session")) {
  const answer = "Owner answered your question ask-1: Retry the allowance check"
  if (!flag("--session").includes(sessionId) || !prompt.split("\n").includes(answer)) {
    throw new Error("orc did not resume the same Pi session with: " + answer)
  }
  await work("resumed with answer")
  process.exit(1)
}

const toolParams: unknown = await Bun.file(join(fixtureDir, "allowance-question.json")).json()
if (!prompt.includes("orc_ask with blocks set to true")) throw new Error("the implementer prompt did not require a blocking orc_ask")
const extension: unknown = await import(flag("--extension"))
if (typeof extension !== "object" || extension === null || !("default" in extension) || typeof extension.default !== "function") {
  throw new Error("orc supplied no Pi extension to register orc_ask")
}
const sessionDir = flag("--session-dir")
const timestamp = "2026-10-28T10:00:00.000Z"
const header = JSON.stringify({ type: "session", version: 3, id: sessionId, timestamp, cwd: process.cwd() })
await mkdir(sessionDir, { recursive: true })
await writeFile(join(sessionDir, "2026-10-28T10-00-00-000Z_" + sessionId + ".jsonl"), header + "\n")
console.log(header)

const tools = new Map<string, Parameters<Parameters<typeof registerAsk>[0]["registerTool"]>[0]>()
const host: Parameters<typeof registerAsk>[0] = {
  registerFlag: () => undefined,
  getFlag: (name) => flag("--" + name),
  registerTool: (tool) => { tools.set(tool.name, tool) },
  on: () => undefined
}
extension.default(host)
const tool = tools.get("orc_ask")
if (tool === undefined) throw new Error("the Pi extension did not register orc_ask")
const callId = "call-1"
console.log(JSON.stringify({ type: "tool_execution_start", toolCallId: callId, toolName: tool.name, args: toolParams }))
const result = await tool.execute(callId, toolParams)
const reply = result.content.map(({ text }) => text).join("\n")
await writeFile(join(fixtureDir, "ask-reply"), reply)
if (!reply.startsWith("No answer to ask-1 came in time.")) {
  await work("orc_ask returned before an answer")
  process.exit(1)
}
console.log(JSON.stringify({ type: "tool_execution_end", toolCallId: callId }))
console.log(JSON.stringify({ type: "turn_end" }))
await Bun.sleep(10_000)
