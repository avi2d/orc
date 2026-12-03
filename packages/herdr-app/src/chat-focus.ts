import { layout, run, shared } from "herdr"
import { activeChild } from "./views"
import { chatView, viewsStack } from "./workspace-shortcuts"
export const rawChat = "orc-chat-raw"
export const chatTerminalId = "orc-chat-pane"
export const chatSessionKey = "orc.chat.session"

export const focusChatIfRaw = (): void => {
  const page = layout()
  if (activeChild(page, viewsStack) === chatView && activeChild(page, chatView) === rawChat) {
    run("pane.focus", { terminal: chatTerminalId })
  }
}

export const selectChat = (): void => {
  const chatPage = activeChild(layout(), chatView)
  run("layout.select", { stack: viewsStack, child: chatView })
  if (chatPage === null) return
  if (chatPage !== rawChat) run("layout.select", { stack: chatView, child: rawChat })
  if (typeof shared(chatSessionKey) === "string") run("pane.focus", { terminal: chatTerminalId })
}
