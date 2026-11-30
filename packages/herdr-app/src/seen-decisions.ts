import { appHome, readTextFile, writeTextFile } from "herdr"
import { type AgentDecision, decisionKey } from "./agent-decisions"
import { arrayOf, fields, guardJson, ok, refused } from "./guard"

const parseKeys = (text: string | null): ReadonlyArray<string> => {
  if (text === null) return []
  const parsed = guardJson(text, (value, at) => {
    const record = fields(value, at)
    return record.kind === "refused" ? record : arrayOf(record.value, "seen", at, (key, where) =>
      typeof key === "string" ? ok(key) : refused(where, "a decision key", key))
  })
  return parsed.kind === "ok" ? parsed.value : []
}

export class SeenDecisions {
  private readonly keys = new Set<string>()
  private writes: Promise<void> = Promise.resolve()

  async read(): Promise<void> {
    const text = await readTextFile(this.path()).catch(() => null)
    for (const key of parseKeys(text)) this.keys.add(key)
  }

  has(decision: AgentDecision): boolean {
    return this.keys.has(decisionKey(decision))
  }

  add(decision: AgentDecision): Promise<void> {
    const key = decisionKey(decision)
    if (this.keys.has(key)) return this.writes
    this.keys.add(key)
    const path = this.path()
    this.writes = this.writes.catch(() => undefined).then(async () => {
      const previous = await readTextFile(path)
      const seen = [...new Set([...parseKeys(previous), ...this.keys])]
      await writeTextFile(path, JSON.stringify({ seen }) + "\n", previous)
    })
    return this.writes
  }

  private path(): string {
    return appHome() + "/orc-seen-decisions.json"
  }
}
