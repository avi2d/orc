import { Marked, type Token, type Tokens } from "marked"

export const isWebUrl = (url: string): boolean => /^https?:\/\/[^\s/?#]/i.test(url)

const escapeText = (text: string): string => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
const escapeAttribute = (text: string): string => escapeText(text).replaceAll('"', "&quot;")

const markdown = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html: ({ raw, block }) => block
      ? `<p>${escapeText(raw.trimEnd()).replaceAll("\n", "<br>")}</p>\n`
      : escapeText(raw),
    image(token) {
      const label = this.parser.parseInline(token.tokens)
      return isWebUrl(token.href)
        ? `${label} (<a href="${escapeAttribute(token.href)}">${escapeText(token.href)}</a>)`
        : label
    },
    em(token) { return this.parser.parseInline(token.tokens) },
    del(token) { return this.parser.parseInline(token.tokens) },
    link(token) {
      return isWebUrl(token.href) ? false : `<code>${this.parser.parseInline(token.tokens)}</code>`
    }
  }
})

export type MessageBlock = { readonly kind: "rich"; readonly html: string }
  | { readonly kind: "code"; readonly text: string; readonly title: string }
  | { readonly kind: "quote"; readonly blocks: readonly MessageBlock[] }
  | { readonly kind: "list"; readonly start: number | null; readonly items: readonly {
    readonly checked: boolean | null
    readonly blocks: readonly MessageBlock[]
  }[] }

const blocksFromTokens = (tokens: Token[]): readonly MessageBlock[] => {
  const blocks: MessageBlock[] = []
  const rich: Token[] = []
  const flush = () => {
    if (rich.length === 0) return
    const html = markdown.parser(rich)
    if (html.trim() !== "") blocks.push({ kind: "rich", html })
    rich.length = 0
  }
  for (const token of tokens) {
    if (token.type === "code") {
      flush()
      blocks.push({ kind: "code", text: token.text, title: token.lang || "Code" })
    } else if (token.type === "blockquote" && token.tokens !== undefined) {
      const nested = blocksFromTokens(token.tokens)
      if (nested.some(block => block.kind !== "rich")) {
        flush()
        blocks.push({ kind: "quote", blocks: nested })
      } else rich.push(token)
    } else if (token.type === "list") {
      const items = Array.from(token.items, (item: Tokens.ListItem) => ({
        checked: item.task ? item.checked === true : null,
        blocks: blocksFromTokens(item.tokens)
      }))
      if (items.some(item => item.blocks.some(block => block.kind !== "rich"))) {
        flush()
        blocks.push({ kind: "list", start: token.ordered ? token.start : null, items })
      } else rich.push(token)
    } else rich.push(token)
  }
  flush()
  return blocks
}

const cache = new Map<string, readonly MessageBlock[]>()
const cacheLimit = 512

export const messageBlocks = (source: string): readonly MessageBlock[] => {
  const cached = cache.get(source)
  if (cached !== undefined) return cached
  const blocks = blocksFromTokens(markdown.lexer(source))
  if (cache.size >= cacheLimit) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(source, blocks)
  return blocks
}
