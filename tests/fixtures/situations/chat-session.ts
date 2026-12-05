export const savedPrompt = "Which garden tasks are open?"
export const savedReply = "Two garden tasks are open: garden-11 and garden-12."
export const toolOutput = "garden-11 Label the seed trays\ngarden-12 Water the seedlings"
export const usage = { input: 1200, output: 80, cacheRead: 3400, cacheWrite: 0 }

const at = Date.parse("2026-01-15T12:00:00.000Z")

type Entry = { readonly type: "message"; readonly id: string; readonly parentId: string | null; readonly message: object }

const message = (id: string, parentId: string | null, body: object): Entry => ({ type: "message", id, parentId, message: body })

export const promptEntries = (parentId: string | null, id: string): readonly Entry[] => [
  message(id + "-user", parentId, { role: "user", content: savedPrompt }),
  message(id + "-call", id + "-user", {
    role: "assistant", timestamp: at, usage,
    content: [{ type: "toolCall", id: id + "-bash", name: "bash", arguments: { command: "orc backlog list --project garden" } }]
  }),
  message(id + "-result", id + "-call", {
    role: "toolResult", toolCallId: id + "-bash", isError: false, content: [{ type: "text", text: toolOutput }]
  }),
  message(id + "-reply", id + "-result", { role: "assistant", timestamp: at, usage, content: [{ type: "text", text: savedReply }] })
]

export const sessionLines = (entries: readonly object[]): string => entries.map((entry) => JSON.stringify(entry) + "\n").join("")

export const savedSessionName = "drawer-1768478400000.jsonl"
export const savedSession = sessionLines([{ type: "session", id: "fixture-chat" }, ...promptEntries(null, "saved")])
