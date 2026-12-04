import { layout, run } from "herdr"
import { chatView, viewsStack } from "./workspace-shortcuts"

export const rawChat = "orc-chat-raw"
export const chatTerminalId = "orc-chat-pane"

const record = (node: unknown): node is Readonly<Record<string, unknown>> =>
  typeof node === "object" && node !== null && !Array.isArray(node)

const children = (node: unknown): readonly unknown[] =>
  record(node) && Array.isArray(node["children"]) ? node["children"] : []

const named = (id: string) => (node: unknown): node is Readonly<Record<string, unknown>> =>
  record(node) && node["id"] === id

const chatBranch = (page: unknown) => {
  if (!named(viewsStack)(page)) return null
  const chat = children(page).find(named(chatView))
  const raw = children(chat).find(named(rawChat))
  return chat && raw && raw["type"] === "column" ? { page, chat, raw } : null
}

export const hasChatPane = (page: unknown): boolean => {
  const branch = chatBranch(page)
  const pane = children(branch?.raw).find(named(chatTerminalId))
  return pane !== undefined && pane["hidden"] !== true
}

export const attachChatPane = (): void => {
  const branch = chatBranch(layout())
  if (!branch) throw new Error("Cannot find the Raw chat view.")
  const { page, chat, raw } = branch
  const blocks = children(raw)
  const pane = blocks.find(named(chatTerminalId))
  if (pane !== undefined) {
    if (pane["hidden"] === true) run("layout.show", { id: chatTerminalId })
    return
  }
  const attached = { ...raw, children: [...blocks, { id: chatTerminalId, type: "block", content: { terminal: chatTerminalId } }] }
  const chatWithPane = { ...chat, children: children(chat).map(child => child === raw ? attached : child) }
  run("layout.set", { layout: { ...page, children: children(page).map(child => child === chat ? chatWithPane : child) } })
}
