import { type Context, type Element, div } from "gpui-kit"
import { h_flex, v_flex } from "gpui-base"
import { type PickQuestion, codeBlock, collapsible, message, primaryButton, questionnaire, trace } from "./conversation-kit"
import type { Palette } from "./nova-theme-values"
import type { ConversationSpecimen } from "./gallery-stories"

const exportSize = {
  title: "Which accounts should the export include?",
  description: "The full export exceeds the request timeout. A sample lets us check the file before running the full job.",
  choices: ["Export a sample first", "Run the full export in the background"]
} as const satisfies PickQuestion

const command = "orc backlog thread garden-42 --json"

const update = (change: () => void) => (cx: Context): void => { change(); cx.notify() }

export class GalleryConversation {
  private pickState: { status: "empty" } | { status: "selected" | "submitted"; index: number } = { status: "empty" }
  private readonly expanded = new Set<string>()
  private copied = false
  private presses = 0

  private disclosure(t: Palette, id: string, title: string, body: () => Element): Element {
    const open = this.expanded.has(id)
    return trace(t, id, title, open, update(() => {
      if (open) this.expanded.delete(id)
      else this.expanded.add(id)
    }), body)
  }

  private pick(t: Palette, id: string): Element {
    const state = this.pickState
    return v_flex().gap(16).child(questionnaire(t, id, exportSize, {
      mode: "answer", selected: state.status === "empty" ? null : state.index,
      select: (index, cx) => { this.pickState = { status: "selected", index }; cx.notify() },
      submit: update(() => {
        if (state.status !== "empty") this.pickState = { status: "submitted", index: state.index }
      })
    })).children(state.status === "submitted" ? [div().child(`You chose: ${exportSize.choices[state.index]}`)] : [])
  }

  specimen(t: Palette, id: string, kind: ConversationSpecimen): Element {
    switch (kind) {
      case "button": return h_flex().child(primaryButton(t, id, this.presses === 0 ? "Run example" : `Run again (${this.presses})`,
        update(() => { this.presses++ })))
      case "collapsible": {
        const open = this.expanded.has(id)
        return collapsible(primaryButton(t, id, open ? "Hide files" : "Show files", update(() => {
          if (open) this.expanded.delete(id)
          else this.expanded.add(id)
        })), open, () => div().child("accounts.csv"))
      }
      case "message": return message(t, "Worker", div().whitespace_normal().child("The export is ready to check."))
      case "trace": return this.disclosure(t, id, "Read the task thread", () => this.specimen(t, id, "codeBlock"))
      case "questionnaire": return this.pick(t, id)
      case "codeBlock": return codeBlock(t, id, "Shell", command, this.copied, (cx) => {
        this.copied = true
        cx.notify()
        cx.timer.after(2000, update(() => { this.copied = false }))
      })
    }
  }
}
