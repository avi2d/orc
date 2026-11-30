import { expect, test } from "bun:test"
import { messageBlocks } from "../../../packages/herdr-app/src/message-markdown"

test("keeps separate paragraphs instead of merging the lines", () => {
  expect(messageBlocks("aaa\n\nbbb\n")).toEqual([{ kind: "rich", html: "<p>aaa</p>\n<p>bbb</p>\n" }])
})

test("renders bold without leaving literal asterisks", () => {
  expect(messageBlocks("**foo bar**\n")).toEqual([{ kind: "rich", html: "<p><strong>foo bar</strong></p>\n" }])
})

test("renders italic without leaving literal asterisks", () => {
  expect(messageBlocks("*foo bar*\n")).toEqual([{ kind: "rich", html: "<p><em>foo bar</em></p>\n" }])
})

test("renders inline code without showing its backticks", () => {
  expect(messageBlocks("`foo`\n")).toEqual([{ kind: "rich", html: "<p><code>foo</code></p>\n" }])
})

test("keeps the link label and the full URL with its query and fragment", () => {
  expect(messageBlocks("[link](https://example.com?foo=3#frag)\n")).toEqual([{ kind: "rich", html: "<p><a href=\"https://example.com?foo=3#frag\">link</a></p>\n" }])
})

test("keeps a numbered list separate when the marker changes", () => {
  expect(messageBlocks("1. foo\n2. bar\n3) baz\n")).toEqual([{ kind: "rich", html: "<ol>\n<li>foo</li>\n<li>bar</li>\n</ol>\n<ol start=\"3\">\n<li>baz</li>\n</ol>\n" }])
})

test("keeps the heading level rather than drawing a paragraph", () => {
  expect(messageBlocks("### foo\n")).toEqual([{ kind: "rich", html: "<h3>foo</h3>\n" }])
})

test("renders the header and body cells instead of drawing literal pipes", () => {
  const [block] = messageBlocks("| foo | bar |\n| --- | --- |\n| baz | bim |\n")
  const html = block?.kind === "rich" ? block.html.trim().replaceAll(/>\s+</g, "><") : null
  expect(html).toBe("<table><thead><tr><th>foo</th><th>bar</th></tr></thead><tbody><tr><td>baz</td><td>bim</td></tr></tbody></table>")
})

test("shows unsupported HTML and image syntax as literal text", () => {
  expect(messageBlocks("<aside>raw</aside>\n\n![words](https://example.com/image.png)\n")).toEqual([{ kind: "rich", html: "&lt;aside&gt;raw&lt;/aside&gt;\n\n<p>![words](https://example.com/image.png)</p>\n" }])
})

test("keeps relative destinations readable rather than opening them outside the app", () => {
  expect(messageBlocks("[link](#fragment)\n")).toEqual([{ kind: "rich", html: "<p>[link](#fragment)</p>\n" }])
})

test("keeps indentation and line breaks in a fenced block rather than inlining its code", () => {
  expect(messageBlocks("```\n<\n >\n```\n")).toEqual([{ kind: "code", text: "<\n >" }])
})
