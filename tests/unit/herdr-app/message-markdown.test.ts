import { expect, test } from "bun:test"
import { messageBlocks } from "../../../packages/herdr-app/src/message-markdown"

test("keeps separate paragraphs instead of merging the lines", () => {
  expect(messageBlocks("aaa\n\nbbb\n")).toEqual([{ kind: "rich", html: "<p>aaa</p>\n<p>bbb</p>\n" }])
})

test("renders bold without leaving literal asterisks", () => {
  expect(messageBlocks("**foo bar**\n")).toEqual([{ kind: "rich", html: "<p><strong>foo bar</strong></p>\n" }])
})

test("renders emphasis without requesting an unavailable italic face", () => {
  expect(messageBlocks("*foo bar*\n")).toEqual([{ kind: "rich", html: "<p>foo bar</p>\n" }])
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
  const html = block.kind === "rich" ? block.html.trim().replaceAll(/>\s+</g, "><") : null
  expect(html).toBe("<table><thead><tr><th>foo</th><th>bar</th></tr></thead><tbody><tr><td>baz</td><td>bim</td></tr></tbody></table>")
})

test("escapes HTML rather than interpreting it and renders image alt text with its web URL", () => {
  expect(messageBlocks("<aside>raw</aside>\n\n![words](https://example.com/image.png)\n")).toEqual([{ kind: "rich", html: '<p>&lt;aside&gt;raw&lt;/aside&gt;</p>\n<p>words (<a href="https://example.com/image.png">https://example.com/image.png</a>)</p>\n' }])
})

test("keeps relative destinations readable rather than opening them outside the app", () => {
  expect(messageBlocks("[link](#fragment)\n")).toEqual([{ kind: "rich", html: "<p><code>link</code></p>\n" }])
})

test("keeps bare and angle-bracket email addresses out of code spans", () => {
  expect(messageBlocks("Contact foo@bar.com or <foo@bar.com>. Use [foo](mailto:foo@bar.com).")).toEqual([{
    kind: "rich", html: "<p>Contact foo@bar.com or foo@bar.com. Use <code>foo</code>.</p>\n"
  }])
})

test("keeps indentation and line breaks in a fenced block rather than inlining its code", () => {
  expect(messageBlocks("```\n<\n >\n```\n")).toEqual([{ kind: "code", text: "<\n >", title: "Code" }])
})

test("uses the fence language as the title instead of showing its metadata", () => {
  expect(messageBlocks("```ruby startline=3 $%@#$\ndef foo(x)\n  return 3\nend\n```")).toEqual([{
    kind: "code", text: "def foo(x)\n  return 3\nend", title: "ruby"
  }])
})

test("keeps single newlines instead of merging one-line facts", () => {
  expect(messageBlocks("Status: **done\nPR: ready**")).toEqual([{
    kind: "rich", html: "<pre>Status: <strong>done</strong>\n<strong>PR: ready</strong></pre>\n"
  }])
})

test("keeps literal HTML lines separate instead of collapsing the block", () => {
  expect(messageBlocks("Before\n\n<details>\n<summary>Log</summary>\nline one\nline two\n</details>\n\nAfter")).toEqual([{
    kind: "rich",
    html: "<p>Before</p>\n<pre>&lt;details&gt;\n&lt;summary&gt;Log&lt;/summary&gt;\nline one\nline two\n&lt;/details&gt;</pre>\n<p>After</p>\n"
  }])
})

test("removes strike delimiters and never turns non-web images into links", () => {
  expect(messageBlocks("~~old **bold**~~ ![local](file:///image.png) [**file**](src/a.ts)")).toEqual([{
    kind: "rich", html: "<p>old <strong>bold</strong> local <code><strong>file</strong></code></p>\n"
  }])
})

test("escapes quotes in image URLs rather than injecting attributes", () => {
  expect(messageBlocks('![alt](<https://example.com/a"b>)')).toEqual([{
    kind: "rich", html: '<p>alt (<a href="https://example.com/a&quot;b">https://example.com/a"b</a>)</p>\n'
  }])
})

test("extracts nested fences instead of leaving a second preformatted rendering path", () => {
  expect(messageBlocks("> 3. item\n>\n>    ```ts\n>    const n = 1\n>    ```\n> 4. after")).toEqual([{
    kind: "quote", blocks: [{
      kind: "list", start: 3, items: [
        { checked: null, blocks: [{ kind: "rich", html: "<p>item</p>\n" }, { kind: "code", text: "const n = 1", title: "ts" }] },
        { checked: null, blocks: [{ kind: "rich", html: "<p>after</p>\n" }] }
      ]
    }]
  }])
})

test("reuses unchanged text instead of reparsing it during redraws", () => {
  expect(messageBlocks("Unchanged **message**")).toBe(messageBlocks("Unchanged **message**"))
  const first = messageBlocks("eviction probe")
  for (let index = 0; index < 1000; index++) messageBlocks(`cache probe ${index}`)
  expect(messageBlocks("eviction probe")).not.toBe(first)
})

test("keeps a recently read message instead of evicting it before an older unread one", () => {
  const first = messageBlocks("read again")
  const second = messageBlocks("not read again")
  for (let index = 0; index < 510; index++) messageBlocks(`recency probe ${index}`)
  expect(messageBlocks("read again")).toBe(first)
  messageBlocks("one more than the cache limit")
  expect(messageBlocks("read again")).toBe(first)
  expect(messageBlocks("not read again")).not.toBe(second)
})
