import type { AsyncContext, Context } from "gpui-kit"
import { exec, layout, notify } from "herdr"
import { type AgentDecision, type DecisionDetail, openDecision } from "./agent-decisions"
import { actionError, readJson } from "./orc-read"
import { SeenDecisions } from "./seen-decisions"
import { thread } from "./task-guard"
import { activeChild, viewsStack } from "./views"

type Editor =
  | { readonly kind: "closed" }
  | { readonly kind: "editing"; readonly choice: string | null; readonly error?: string }
  | { readonly kind: "saving" }
  | { readonly kind: "saved" }

type Review =
  | { readonly kind: "loading"; readonly target: AgentDecision }
  | { readonly kind: "failed"; readonly target: AgentDecision; readonly reason: string }
  | { readonly kind: "ready"; readonly target: AgentDecision; readonly detail: DecisionDetail; readonly editor: Editor }

const readDecision = (target: AgentDecision) => readJson("orc", ["backlog", "thread", target.task, "--json"], thread)

export class DecisionReview {
  screen: Review | null = null
  readonly seen = new SeenDecisions()
  readonly reloadInbox: (cx: Context) => void

  constructor(reloadInbox: (cx: Context) => void) {
    this.reloadInbox = reloadInbox
  }

  unseen(decisions: ReadonlyArray<AgentDecision>): ReadonlyArray<AgentDecision> {
    return decisions.filter((decision) => !this.seen.has(decision))
  }

  acknowledge(cx: Context): void {
    if (this.screen?.kind !== "ready") return
    const active = activeChild(layout(), viewsStack)
    if (active !== "orc-inbox" && active !== null) return
    const target = this.screen.target
    if (this.seen.has(target)) return
    cx.spawn(() => this.seen.add(target).catch(() => {
      notify({ title: "Could not save which decisions you opened", body: "This decision may appear again after you restart the app.", level: "warning" })
    }))
  }

  open(cx: Context, target: AgentDecision): void {
    const loading = { kind: "loading", target } as const
    this.screen = loading
    cx.spawn((task) => readDecision(target).then((reading) => {
      if (this.screen !== loading) return
      const detail = reading.kind === "ok" ? openDecision(reading.value, target) : null
      this.screen = detail === null
        ? { kind: "failed", target, reason: reading.kind === "failed" ? reading.reason : "This decision is no longer in the task’s thread." }
        : { kind: "ready", target, detail, editor: { kind: "closed" } }
      task.notify()
    }))
    cx.notify()
  }

  close(cx: Context): void {
    this.acknowledge(cx)
    this.screen = null
    this.reloadInbox(cx)
    cx.notify()
  }

  edit(cx: Context): void {
    const screen = this.screen
    if (screen?.kind !== "ready" || screen.detail.answer.kind !== "agent" || screen.detail.answer.replacement === null || screen.editor.kind !== "closed") return
    this.screen = { ...screen, editor: { kind: "editing", choice: null } }
    cx.notify()
  }

  select(cx: Context, words: string): void {
    const screen = this.screen
    if (screen?.kind !== "ready" || screen.editor.kind !== "editing" || screen.detail.answer.kind !== "agent"
      || !screen.detail.answer.replacement?.choices.includes(words)) return
    this.screen = { ...screen, editor: { kind: "editing", choice: words } }
    cx.notify()
  }

  cancel(cx: Context): void {
    const screen = this.screen
    if (screen?.kind !== "ready" || screen.editor.kind !== "editing") return
    this.screen = { ...screen, editor: { kind: "closed" } }
    cx.notify()
  }

  save(cx: Context): void {
    const screen = this.screen
    if (screen?.kind !== "ready" || screen.editor.kind !== "editing" || screen.editor.choice === null || screen.detail.answer.kind !== "agent") return
    const replacement = screen.detail.answer.replacement
    if (replacement === null) return
    const choice = screen.editor.choice
    const words = choice.trim()
    const target = screen.target
    const saving = { ...screen, editor: { kind: "saving" } } as const
    this.screen = saving
    cx.spawn((task) => exec("orc", ["backlog", "answer", target.task, "--replace-parked", replacement.revision, "--", `${replacement.question}=${words}`]).then(async (result) => {
      if (result.code === 0) await this.saved(task, saving)
      else this.failed(task, saving, choice, actionError(result))
    }, () => this.failed(task, saving, choice, "Could not start orc. Check that it is on PATH.")))
    cx.notify()
  }

  private failed(cx: Context, saving: Extract<Review, { kind: "ready" }>, choice: string | null, error: string): void {
    if (this.screen !== saving) return
    this.screen = { ...saving, editor: { kind: "editing", choice, error } }
    cx.notify()
  }

  private async saved(cx: AsyncContext, saving: Extract<Review, { kind: "ready" }>): Promise<void> {
    this.reloadInbox(cx)
    const reading = await readDecision(saving.target)
    if (this.screen !== saving) return
    const detail = reading.kind === "ok" ? openDecision(reading.value, saving.target) : null
    this.screen = detail?.answer.kind === "replaced"
      ? { ...saving, detail, editor: { kind: "saved" } }
      : { ...saving, editor: { kind: "saved" } }
    cx.notify()
  }
}
