export interface ChatProcess {
  readonly address: string
  readonly session: string
  readonly lease: string
}

export interface ChatTerminal {
  readonly start: () => Promise<ChatProcess>
  readonly live: (chat: ChatProcess) => Promise<boolean>
  readonly stop: (chat: ChatProcess) => Promise<void>
}

export class ChatSession {
  private chat: ChatProcess | null = null
  private opening: Promise<ChatProcess | null> | null = null
  private disposed = false

  private readonly terminal: ChatTerminal

  constructor(terminal: ChatTerminal) {
    this.terminal = terminal
  }

  private async stop(): Promise<void> {
    const chat = this.chat
    if (chat === null) return
    await this.terminal.stop(chat)
    this.chat = null
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    try {
      await this.opening
    } finally {
      await this.stop()
    }
  }

  private isDisposed(): boolean {
    return this.disposed
  }

  private async openOrResume(): Promise<ChatProcess | null> {
    const chat = this.chat
    if (chat !== null && await this.terminal.live(chat)) return this.isDisposed() ? null : chat
    if (this.isDisposed()) return null
    await this.stop()
    if (this.isDisposed()) return null
    const started = await this.terminal.start()
    if (this.isDisposed()) {
      await this.terminal.stop(started)
      return null
    }
    this.chat = started
    return started
  }

  open(): Promise<ChatProcess | null> {
    if (this.disposed) return Promise.resolve(null)
    this.opening ??= this.openOrResume().finally(() => { this.opening = null })
    return this.opening
  }

  live(chat: ChatProcess): Promise<boolean> {
    return this.terminal.live(chat)
  }
}
