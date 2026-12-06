import { createHash } from "node:crypto"

const start = "<!-- orc-validation:v1 "
const end = "<!-- /orc-validation:v1 -->"
const opening = "<details>\n<summary>Validation</summary>\n\n"
const closing = "\n\n</details>"
const digest = (text: string): string => createHash("sha256").update(text).digest("hex")
const lf = (text: string): string => text.replace(/\r\n/g, "\n")

export const validationRecord = (results: string): string => {
  const fold = opening + results + closing
  return start + digest(fold) + " -->\n" + fold + "\n" + end
}

type ValidationRefresh =
  | { readonly kind: "unowned" }
  | { readonly kind: "invalid" }
  | { readonly kind: "owned"; readonly body: string }

export const replaceValidationRecord = (body: string, record: string): ValidationRefresh => {
  const first = body.indexOf(start)
  const last = body.indexOf(end)
  if (first === -1 && last === -1) return { kind: "unowned" }
  if (first === -1 || last <= first || first !== body.lastIndexOf(start) || last !== body.lastIndexOf(end)) return { kind: "invalid" }

  const boundary = last + end.length
  const headerEnd = body.indexOf("\n", first)
  const header = lf(body.slice(first, headerEnd + 1))
  const fold = lf(body.slice(headerEnd + 1, last))
  if ((first > 0 && body[first - 1] !== "\n") || (boundary < body.length && body[boundary] !== "\r" && body[boundary] !== "\n") ||
      headerEnd <= first || !fold.startsWith(opening) || !fold.endsWith(closing + "\n") ||
      header !== start + digest(fold.slice(0, -1)) + " -->\n") {
    return { kind: "invalid" }
  }

  return { kind: "owned", body: body.slice(0, first) + record + body.slice(boundary) }
}
