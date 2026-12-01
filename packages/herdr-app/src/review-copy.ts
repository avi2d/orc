import type { ReviewFinding, RunReview } from "./run-review"

export const reviewText = (text: string): string => text
  .replace(/\s+\(?see\s+`?(?:[^\s`)]*[\\/])?[^\s`)]+\.jsonl?\b`?\)?(?=[\s.,;:]|$)/gi, "")
  .replace(/[`"']?[^\s`"'<>()]*[\\/]runs[\\/][^\s`"'<>()]+[`"']?/gi, "")
  .replace(/[`"']?(?<![\w./])[^\s`"'<>()]+\.jsonl?(?=$|[\s`"'<>().,;:])[`"']?/gi, "recorded output")
  .replace(/ {2,}/g, " ").trim()

const sentences = (text: string): ReadonlyArray<string> =>
  Array.from(new Intl.Segmenter("en", { granularity: "sentence" }).segment(text), ({ segment }) => segment.trim())

const shortTitle = (text: string): string => {
  const limit = 96
  if (text.length <= limit) return text
  const shortened = text.slice(0, limit)
  const space = shortened.lastIndexOf(" ")
  return (space > limit / 2 ? shortened.slice(0, space) : shortened) + "…"
}

export const findingCopy = (finding: ReviewFinding): { readonly title: string; readonly note: string; readonly detail: string } => {
  const description = reviewText(finding.description)
  const [first = "", second = "", ...rest] = sentences(description)
  const supplied = reviewText(finding.title ?? "")
  const hasTitle = supplied !== "" && supplied !== first
  const title = shortTitle(supplied || first || "Untitled finding")
  const note = hasTitle ? first : second
  const explanation = title.endsWith("…") ? description : (hasTitle ? [second, ...rest] : rest).join(" ").trim()
  const action = finding.action === "ask-user" ? "" : reviewText(finding.action)
  return { title, note, detail: [explanation, action].filter((text) => text !== "").join("\n\n") }
}

export const modelLabel = (model: string): string => {
  const name = model.slice(model.lastIndexOf("/") + 1).replace(/-\d{8}$/, "")
  return name.replace(/(?<=\d)-(?=\d)/g, ".").split("-")
    .map((word) => word === "gpt" ? "GPT" : word.charAt(0).toUpperCase() + word.slice(1)).join(" ")
}

export const reviewDuration = (
  step: { readonly started?: string | null; readonly ended?: string | null }, live: boolean, now: number
): string => {
  const start = Date.parse(step.started ?? "")
  const end = live ? now : Date.parse(step.ended ?? "")
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return "Not recorded"
  const seconds = Math.floor((end - start) / 1_000)
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  if (hours > 0) return `${hours}h ${minutes % 60}m`
  if (minutes > 0) return `${minutes}m ${seconds % 60}s`
  return `${seconds}s`
}

export const counted = (count: number, singular: string, plural: string): string =>
  `${count} ${count === 1 ? singular : plural}`

export const summaryCopy = (
  review: Pick<RunReview, "phase" | "reason" | "lastFindings" | "decisions">
): { readonly title: string; readonly note: string | null } => {
  const reason = review.reason === null ? null : reviewText(review.reason)
  switch (review.phase) {
    case "failed": return { title: "Review failed", note: reason }
    case "quota": return { title: "Waiting for reviewer quota", note: reason }
    case "interrupted":
    case "reviewing":
    case "fixing":
    case "checking": return { title: "Review stopped", note: reason }
    case "pending":
    case "not-run": return { title: "No review was recorded", note: null }
    case "between":
    case "complete":
      if (review.lastFindings === null) return { title: "Review complete with findings unavailable", note: null }
      if (review.lastFindings.length > 0 || review.decisions.length > 0) {
        return { title: "Review complete with open findings", note: "Read the findings before deciding what to change." }
      }
      return { title: "Review complete", note: "The last review reported no findings." }
  }
}
