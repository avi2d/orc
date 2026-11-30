import { div, View, type Element } from "gpui-kit"
import { v_flex } from "gpui-base"
import { questionnaire, trace, type PickQuestion } from "../../src/conversation-kit"
import { novaSeparator } from "../../src/nova-separator"
import { novaText } from "../../src/nova-surfaces"
import { nova, novaColors } from "../../src/nova-tokens"
import { colorMode, palette } from "../../src/palette"
import { resolvePalette, type Palette } from "../../src/palette-values"

import { threadRow } from "../../src/thread-row"

type PreviewQuestion = PickQuestion & { readonly choices: readonly string[] }

type Decision =
  | { state: "asking"; question: PreviewQuestion; selected: number | null }
  | { state: "settled"; question: PreviewQuestion; selected: number; expanded: boolean }

export default class ThreadPreview extends View {
  private readonly decisions: Decision[] = [
    { state: "settled", question: {
      title: "Which file format should we write?",
      description: "Support opens the export in a spreadsheet. The importer also accepts JSON.",
      choices: ["CSV for spreadsheets", "JSON for the importer"]
    }, selected: 0, expanded: false },
    { state: "asking", question: {
      title: "Which accounts should the export include?",
      description: "The full export exceeds the request timeout. A sample lets us check the file before running the full job.",
      choices: ["Export a sample first", "Run the full export in the background"]
    }, selected: null }
  ]

  private decision(t: Palette, decision: Decision, index: number): Element {
    const id = `decision-${index}`
    if (decision.state === "settled") return trace(t, id, `You chose: ${decision.question.choices[decision.selected]}`,
      decision.expanded, cx => {
        this.decisions[index] = { ...decision, expanded: !decision.expanded }
        cx.notify()
      }, () => questionnaire(t, id, decision.question, { mode: "review", selected: decision.selected }))
    return questionnaire(t, id, decision.question, {
      mode: "answer", selected: decision.selected,
      select: (selected, cx) => {
        this.decisions[index] = { ...decision, selected }
        cx.notify()
      },
      submit: cx => {
        if (decision.selected === null) return
        this.decisions[index] = { state: "settled", question: decision.question, selected: decision.selected, expanded: false }
        cx.notify()
      }
    })
  }

  render(): Element {
    const mode = colorMode(palette().background), c = novaColors[mode]
    const t = resolvePalette({background:c.background,surface:c.background,raised:c.muted,muted:c["muted-foreground"],
      hover:c.accent,border:c.border,solid:c.primary,solid_foreground:c["primary-foreground"],foreground:c.foreground})
    return v_flex().size_full().bg(c.background).text_color(c.foreground).font_family(nova.font.sans)
      .id("thread-history").overflow_y_scrollbar().items_center().child(v_flex().w_full().max_w(720).p(24).gap(16)
        .child(novaText("Account export","base","semibold")).child(novaSeparator(mode))
        .child(threadRow(t, "Owner", "user-round", div().whitespace_normal().child("Prepare the account export for Support.")))
        .child(threadRow(t, "Agent", "bot", this.decision(t, this.decisions[0], 0)))
        .child(threadRow(t, "Agent", "bot", this.decision(t, this.decisions[1], 1))))
  }
}
