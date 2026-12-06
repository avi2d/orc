import { savedPrompt, savedReply, savedSessionName, toolOutput } from "../chat-session"
import { click, clickPoint, contains, inspect, omits, once, typeText, visual, withChat, type Check } from "./visual-case"

const chatTab = [38, 44] as const
const started = (replies: 0 | 1) => contains("view", "saved replies: " + String(replies))
const probe = "focus probe"
const replyTokens: Check = { kind: "text", element: "Reply input tokens", expected: "in 1.2k", bounds: [70, 211, 110, 229] }
const chatStopped: Check = { kind: "text", element: "Chat status", expected: "Chat stopped.", bounds: [124, 68, 218, 92] }

export const chatCases = {
  "ORC-2": withChat("new", visual("decider-escalated", [
    clickPoint(chatTab, "Chat", contains("chatHeader", "Turns"), started(0), omits("view", savedPrompt)),
    typeText(savedPrompt, true, once("view", savedPrompt)),
    inspect(once("view", savedReply), { kind: "below", target: ["view", savedReply], neighbor: ["view", savedPrompt] },
      omits("view", "No saved reply"), omits("view", "error"))
  ])),
  "ORC-13": withChat("new", visual("decider-escalated", [
    [...clickPoint(chatTab, "Chat", contains("chatHeader", "Turns"), started(0)), ...typeText(probe + " ", false, contains("view", probe))],
    [...clickPoint([112, 44], "Backlog", contains("boardPlannedHeader", "Planned")),
      ...clickPoint(chatTab, "Chat", contains("view", probe), started(0))]
  ])),
  "ORC-14": withChat("saved", visual("decider-escalated", [
    [...clickPoint(chatTab, "Chat", started(1)), ...typeText("/quit", true, chatStopped, contains("chatHeader", "Resume chat")),
      ...click(["chatHeader", "Resume chat"], started(1), contains("view", savedSessionName),
        omits("chatHeader", "Resume chat"), omits("chatHeader", "Chat stopped"), omits("chatHeader", "Starting chat"))]
  ])),
  "ORC-15": withChat("saved", visual("decider-escalated", [
    [...clickPoint(chatTab, "Chat", started(1)),
      ...click(["chatHeader", "Turns"], contains("view", savedReply), replyTokens, contains("view", "bash"))],
    click(["view", "bash"], contains("view", toolOutput.split("\n")[0]))
  ]))
}
