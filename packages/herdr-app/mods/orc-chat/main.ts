import { type AsyncContext, type Context, type Element, View, div } from "gpui-kit"
import { ScrollHandle, h_flex, v_flex } from "gpui-base"
import { exec, hc, home, layout, props, readTextFile, run, setShared, shared, writeTextFile } from "herdr"
import { chatSessionKey, chatTerminalId, focusChatIfRaw, rawChat, selectChat } from "../../src/chat-focus"
import { attachChatPane } from "../../src/chat-pane"
import { ChatSession, type ChatProcess } from "../../src/chat-session"
import { chatTerminal, endPreviousReleaseChat, previousReleaseChatKey } from "../../src/chat-terminal"
import { fields } from "../../src/guard"
import { button, tab } from "../../src/nova-orc"
import { palette } from "../../src/nova-theme"
import type { Reading } from "../../src/orc-read"
import { type Turn, sessionTurns } from "../../src/turns"
import { turnsView } from "../../src/turns-view"
import { activeChild } from "../../src/views"
import { chatView, viewsStack } from "../../src/workspace-shortcuts"

const turnsPane = "orc-chat-turns"

type ChatStatus =
  | { readonly kind: "idle" | "starting" }
  | { readonly kind: "ready"; readonly chat: ChatProcess }
  | { readonly kind: "stopped" }
  | { readonly kind: "failed"; readonly reason: string }

export default class OrcChat extends View {
  private role: "bar" | "turns" | "unavailable" = "bar"
  private session: ChatSession | null = null
  private status: ChatStatus = { kind: "idle" }
  private checking = false
  private turns: Reading<ReadonlyArray<Turn>> = { kind: "reading" }
  private readText: string | null = null
  private reading = false
  private readonly openThinking = new Set<string>()
  private readonly openCalls = new Set<string>()
  private readonly scroll = ScrollHandle.new()

  override init(_props: unknown, cx: AsyncContext): void {
    const config = fields(props(), "")
    const view = config.kind === "ok" ? config.value["view"] : undefined
    if (view === "unavailable") {
      this.role = "unavailable"
      return
    }
    if (view === "turns") {
      this.role = "turns"
      this.readTurns(cx)
      cx.timer.every(1000, (tick) => this.readTurns(tick))
      return
    }
    setShared(chatSessionKey, null)
    const backend = chatTerminal({ exec, hc, sleep: (ms) => cx.sleep(ms), write: (path, text) => writeTextFile(path, text, null) }, home(), chatTerminalId)
    this.session = new ChatSession({
      ...backend,
      start: async () => {
        await endPreviousReleaseChat(hc, shared(previousReleaseChatKey))
        setShared(previousReleaseChatKey, null)
        return backend.start()
      }
    })
    // In init, Herdr can still report the previous layout.
    cx.timer.every(1000, (tick) => {
      if (!this.isShown()) return
      if (this.status.kind === "idle") this.open(tick)
      else this.checkStatus(tick)
    })
  }

  override async close(_cx: AsyncContext): Promise<void> {
    await this.session?.dispose()
  }

  private open(cx: AsyncContext): void {
    const session = this.session
    if (session === null) return
    this.status = { kind: "starting" }
    cx.spawn(async (task) => {
      try {
        const chat = await session.open()
        if (chat === null) return
        this.status = { kind: "ready", chat }
        setShared(chatSessionKey, chat.session)
        attachChatPane()
        task.timer.after(0, focusChatIfRaw)
      } catch (error) {
        this.status = { kind: "failed", reason: error instanceof Error ? error.message : "Cannot start chat" }
      }
      task.notify()
    })
  }

  private isShown(): boolean {
    return activeChild(layout(), viewsStack) === chatView
  }

  private checkStatus(cx: AsyncContext): void {
    const { session, status } = this
    if (this.checking || session === null || status.kind !== "ready") return
    this.checking = true
    cx.spawn(async (task) => {
      try {
        const live = await session.live(status.chat)
        if (this.status === status && !live) this.status = { kind: "stopped" }
      } catch (error) {
        if (this.status === status) {
          this.status = { kind: "failed", reason: error instanceof Error ? error.message : "Cannot read the chat's status" }
        }
      } finally {
        this.checking = false
      }
      if (this.status !== status) task.notify()
    })
  }

  private readTurns(cx: AsyncContext): void {
    if (this.reading || !this.isShown() || activeChild(layout(), chatView) !== turnsPane) return
    const session = shared(chatSessionKey)
    if (typeof session !== "string") return
    this.reading = true
    cx.spawn((task) => readTextFile(session).then(
      (text) => {
        this.reading = false
        if (text !== null && text === this.readText) return
        if (text === null && this.turns.kind === "ok" && this.turns.value.length === 0) return
        const shown = this.turns.kind === "ok" ? this.turns.value.length : 0
        this.readText = text
        const parsed = text === null ? { kind: "ok", value: [] } as const : sessionTurns(text)
        this.turns = parsed.kind === "ok" ? { kind: "ok", value: parsed.value } : { kind: "failed", reason: [session, parsed.reason].join(": ") }
        if (parsed.kind === "ok" && parsed.value.length > shown) this.scroll.scroll_to_item(parsed.value.length - 1)
        task.notify()
      },
      () => {
        this.reading = false
        this.readText = null
        this.turns = { kind: "failed", reason: ["Cannot read", session].join(" ") }
        task.notify()
      }
    ))
  }

  override render(): Element {
    const t = palette()
    if (this.role === "unavailable") {
      return div().size_full().bg(t.background).p(16).text_color(t.muted).child("Chat is unavailable in saved situations.")
    }
    if (this.role === "turns") {
      return v_flex().size_full().bg(t.background).child(turnsView(t, this.turns, { thinking: this.openThinking, calls: this.openCalls }, {
        toggleThinking: (turn, cx) => this.flip(this.openThinking, turn, cx),
        toggleCall: (call, cx) => this.flip(this.openCalls, call, cx)
      }, this.scroll, { reading: "Reading the chat's Pi session", empty: "No turns yet. Send a message in Raw to see the reply here." }))
    }
    return this.bar(t)
  }

  private flip(open: Set<string>, id: string, cx: Context): void {
    if (open.has(id)) open.delete(id)
    else open.add(id)
    cx.notify()
  }

  private bar(t: ReturnType<typeof palette>): Element {
    const active = activeChild(layout(), chatView) ?? rawChat
    const choice = (id: typeof rawChat | typeof turnsPane, label: string): Element =>
      tab(t, id + "-tab", label, id === active, () =>
        id === rawChat ? selectChat() : run("layout.select", { stack: chatView, child: id })).h(24).px(10)
    const bar = h_flex().id("chat-bar").size_full().px(10).gap(8).items_center().bg(t.background).text_size(13)
      .child(h_flex().gap(4).child(choice(rawChat, "Raw")).child(choice(turnsPane, "Turns")))
    const status = this.status
    if (status.kind === "idle" || status.kind === "starting") return bar.child(div().text_color(t.muted).child("Starting chat…"))
    if (status.kind === "failed" || status.kind === "stopped") {
      return bar
        .child(div().min_w_0().truncate().text_color(status.kind === "failed" ? t.blocked : t.muted)
          .child(status.kind === "failed" ? status.reason : "Chat stopped."))
        .child(button(t, "resume-chat", "Resume chat", "secondary", 24, (cx) => this.open(cx)))
    }
    return bar
  }
}
