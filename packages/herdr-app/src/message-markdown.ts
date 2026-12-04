import { Marked, type Token, type Tokens } from "marked"
import { textParts } from "./links"

export const isWebUrl = (url: string): boolean => /^https?:\/\/[^\s/?#]/i.test(url)

const escapeText = (text: string): string => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
const escapeAttribute = (text: string): string => escapeText(text).replaceAll('"', "&quot;")
const inlineBreak = "<br>"

const wrapInlineLines = (html: string, open: string, close: string): string =>
  html.split(inlineBreak).map(line => `${open}${line}${close}`).join(inlineBreak)

// TextView drops <br> and folds newlines inside inline tags.
const preformattedLines = (html: string): string => `<pre>${html.replaceAll(inlineBreak, "\n")}</pre>\n`

export const codeFence = (source: string): string => {
  const length = (source.match(/`+/g) ?? []).reduce((longest, run) => Math.max(longest, run.length + 1), 3)
  const fence = "`".repeat(length)
  return `${fence}\n${source}\n${fence}`
}

export const proseHtml = (source: string): string =>
  source.split("\n").map(line => `<p>${textParts(line).map(({ text, opens }) =>
    opens === null ? escapeText(text) : `<a href="${escapeAttribute(opens)}">${escapeText(text)}</a>`).join("")}</p>\n`).join("")

const markdown = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html({ raw, block }) {
      if (!block) return escapeText(raw)
      const literal = escapeText(raw.trimEnd())
      return literal.includes("\n") ? preformattedLines(literal) : `<p>${literal}</p>\n`
    },
    paragraph({ tokens }) {
      const html = this.parser.parseInline(tokens)
      return html.includes(inlineBreak) ? preformattedLines(html) : `<p>${html}</p>\n`
    },
    text(token) {
      if (token.type !== "text" || token.tokens === undefined) return false
      const html = this.parser.parseInline(token.tokens)
      return html.includes(inlineBreak) ? preformattedLines(html) : html
    },
    strong({ tokens }) {
      return wrapInlineLines(this.parser.parseInline(tokens), "<strong>", "</strong>")
    },
    image(token) {
      const label = this.parser.parseInline(token.tokens)
      return isWebUrl(token.href)
        ? `${label} (<a href="${escapeAttribute(token.href)}">${escapeText(token.href)}</a>)`
        : label
    },
    em({ tokens }) {
      return wrapInlineLines(this.parser.parseInline(tokens), "<em>", "</em>")
    },
    del(token) { return this.parser.parseInline(token.tokens) },
    link(token) {
      const label = this.parser.parseInline(token.tokens)
      if (isWebUrl(token.href)) {
        if (!label.includes(inlineBreak)) return false
        const title = token.title ? ` title="${escapeAttribute(token.title)}"` : ""
        return wrapInlineLines(label, `<a href="${escapeAttribute(token.href)}"${title}>`, "</a>")
      }
      return token.raw.startsWith("[") ? wrapInlineLines(label, "<code>", "</code>") : label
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

const isCode = (token: Token): token is Tokens.Code => token.type === "code"
const isQuote = (token: Token): token is Tokens.Blockquote => token.type === "blockquote"
const isList = (token: Token): token is Tokens.List => token.type === "list"
const isRich = (block: MessageBlock): boolean => block.kind === "rich"

const structuredBlock = (token: Token): MessageBlock | null => {
  if (isCode(token)) return { kind: "code", text: token.text, title: token.lang?.match(/^\S+/)?.[0] ?? "Code" }
  if (isQuote(token)) {
    const nested = blocksFromTokens(token.tokens)
    return nested.every(isRich) ? null : { kind: "quote", blocks: nested }
  }
  if (isList(token)) {
    const items = token.items.map(item => ({
      checked: item.task ? item.checked === true : null,
      blocks: blocksFromTokens(item.tokens.filter(part => part.type !== "checkbox"))
    }))
    if (items.every(item => item.checked === null && item.blocks.every(isRich))) return null
    return { kind: "list", start: token.ordered && typeof token.start === "number" ? token.start : null, items }
  }
  return null
}

const blocksFromTokens = (tokens: readonly Token[]): readonly MessageBlock[] => {
  const blocks: MessageBlock[] = []
  const rich: Token[] = []
  const flush = () => {
    if (rich.length === 0) return
    const html = markdown.parser(rich)
    if (html.trim() !== "") blocks.push({ kind: "rich", html })
    rich.length = 0
  }
  for (const token of tokens) {
    const block = structuredBlock(token)
    if (block === null) {
      rich.push(token)
    } else {
      flush()
      blocks.push(block)
    }
  }
  flush()
  return blocks
}

const cache = new Map<string, readonly MessageBlock[]>()
const cacheLimit = 512

export const messageBlocks = (source: string): readonly MessageBlock[] => {
  const cached = cache.get(source)
  if (cached !== undefined) {
    cache.delete(source)
    cache.set(source, cached)
    return cached
  }
  const blocks = blocksFromTokens(markdown.lexer(source))
  if (cache.size >= cacheLimit) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(source, blocks)
  return blocks
}
