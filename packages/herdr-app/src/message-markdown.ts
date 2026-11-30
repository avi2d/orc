import { Marked, type Token } from "marked"

export const isWebUrl = (url: string): boolean => /^https?:\/\/[^\s/?#]/i.test(url)

const escapeText = (text: string): string => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

const markdown = new Marked({
  gfm: true,
  renderer: {
    html: ({ raw }) => escapeText(raw),
    image: ({ raw }) => escapeText(raw),
    del: ({ raw }) => escapeText(raw),
    link(token) {
      return isWebUrl(token.href) ? false : escapeText(token.raw)
    }
  }
})

type MessageBlock = { readonly kind: "rich"; readonly html: string }
  | { readonly kind: "code"; readonly text: string }

export const messageBlocks = (source: string): readonly MessageBlock[] => {
  const blocks: MessageBlock[] = []
  const rich: Token[] = []
  const flush = () => {
    if (rich.length === 0) return
    const html = markdown.parser(rich)
    if (html.trim() !== "") blocks.push({ kind: "rich", html })
    rich.length = 0
  }
  for (const token of markdown.lexer(source)) {
    if (token.type === "code" && typeof token.text === "string") {
      flush()
      blocks.push({ kind: "code", text: token.text })
    } else rich.push(token)
  }
  flush()
  return blocks
}
