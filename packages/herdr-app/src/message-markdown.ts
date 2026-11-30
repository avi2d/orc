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

const isCode = (token: Token): token is Tokens.Code => token.type === "code"
const isQuote = (token: Token): token is Tokens.Blockquote => token.type === "blockquote"
const isList = (token: Token): token is Tokens.List => token.type === "list"
const isRich = (block: MessageBlock): boolean => block.kind === "rich"

const structuredBlock = (token: Token): MessageBlock | null => {
  if (isCode(token)) return { kind: "code", text: token.text, title: token.lang === undefined || token.lang === "" ? "Code" : token.lang }
  if (isQuote(token)) {
    const nested = blocksFromTokens(token.tokens)
    return nested.every(isRich) ? null : { kind: "quote", blocks: nested }
  }
  if (isList(token)) {
    const items = token.items.map(item => ({
      checked: item.task ? item.checked === true : null,
      blocks: blocksFromTokens(item.tokens)
    }))
    if (items.every(item => item.blocks.every(isRich))) return null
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
  if (cached !== undefined) return cached
  const blocks = blocksFromTokens(markdown.lexer(source))
  if (cache.size >= cacheLimit) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(source, blocks)
  return blocks
}
