import { appendFileSync, readFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { promptEntries, savedPrompt, savedReply, sessionLines } from "../chat-session"

const args = process.argv.slice(2)
if (args.length !== 3 || args[0] !== "chat" || args[1] !== "--session") throw new Error("Usage: fake-chat chat --session <path>")
const session = args[2]

const lines = () => readFileSync(session, "utf8").split("\n").filter((line) => line.trim() !== "")
const replies = () => lines().filter((line) => line.includes('"role":"assistant"') && line.includes('"type":"text"')).length

const lastId = (): string | null => {
  const last = lines().at(-1)
  if (last === undefined) return null
  const entry: unknown = JSON.parse(last)
  const id = typeof entry === "object" && entry !== null && "id" in entry ? entry.id : null
  return typeof id === "string" ? id : null
}

console.log("Fixture chat session " + session.split("/").at(-1) + ", saved replies: " + String(replies()))
const input = createInterface({ input: process.stdin, output: process.stdout, prompt: "> " })
input.prompt()
input.on("line", (line) => {
  if (line === "/quit") process.exit(0)
  if (line === savedPrompt) {
    appendFileSync(session, sessionLines(promptEntries(lastId(), "turn-" + String(replies() + 1))))
    console.log(savedReply)
  } else {
    console.log("No saved reply for this prompt")
  }
  input.prompt()
})
input.on("close", () => process.exit(0))
