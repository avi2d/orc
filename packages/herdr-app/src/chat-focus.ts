import { layout, run, shared } from "herdr"
import { chatTerminalId, hasChatPane, rawChat } from "./chat-pane"
import { activeChild } from "./views"
import { chatView, viewsStack } from "./workspace-shortcuts"
export { chatTerminalId, rawChat }
export const chatSessionKey = "orc.chat.session"

export const focusChatIfRaw = (): void => {
  const page = layout()
  if (hasChatPane(page) && activeChild(page, viewsStack) === chatView && activeChild(page, chatView) === rawChat) {
    run("pane.focus", { terminal: chatTerminalId })
  }
}

export const selectChat = (): void => {
  const page = layout()
  const chatPage = activeChild(page, chatView)
  run("layout.select", { stack: viewsStack, child: chatView })
  if (chatPage === null) return
  if (chatPage !== rawChat) run("layout.select", { stack: chatView, child: rawChat })
  if (hasChatPane(page) && typeof shared(chatSessionKey) === "string") run("pane.focus", { terminal: chatTerminalId })
}
