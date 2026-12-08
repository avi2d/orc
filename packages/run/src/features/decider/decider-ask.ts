import { deciderTimeoutMillis } from "../../entities/attention/index"
import { askPiAssistant } from "../../entities/conversation-adapter/index"
import type { AskDecider } from "./decider"

export const askDeciderWithPi = (home: string): AskDecider => {
  const ask = askPiAssistant(home, deciderTimeoutMillis)
  return { home, ask, checkSupport: ask }
}
