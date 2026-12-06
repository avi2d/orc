import { expect, test } from "bun:test"
import { prAuthorBody, prRunResults } from "../../packages/run/src/features/running-a-task/pr-body"
import { parsePrDraft } from "../../packages/run/src/features/running-a-task/pr-draft"

const draft = {
  why: "Readers could see a stale value immediately after a write.",
  whatChanged: "- Clear the cache after a write.",
  beforeAfter: "Before, a read could return the old value. After, it returns the written value.",
  howChecked: "[The cache regression run](https://example.org/runs/1) passed.",
  outOfScope: "The cache size is unchanged.",
  diagram: null
}

test("the author body does not drop a section or reorder the five standard headings", () => {
  expect(prAuthorBody(draft, "")).toBe(
    "## Why\n\nReaders could see a stale value immediately after a write.\n\n" +
    "## What changed\n\n- Clear the cache after a write.\n\n" +
    "## Before and After\n\nBefore, a read could return the old value. After, it returns the written value.\n\n" +
    "## How it was checked\n\n[The cache regression run](https://example.org/runs/1) passed.\n\n" +
    "## What is out of scope or left\n\nThe cache size is unchanged."
  )
})

test("a missing draft does not drop a standard heading or invent a comparison", () => {
  const body = prAuthorBody(null, "")
  expect(body.match(/^## .+$/gm)).toEqual([
    "## Why", "## What changed", "## Before and After", "## How it was checked", "## What is out of scope or left"
  ])
  expect(body).toContain("## Before and After\n\nNo before and after comparison was recorded.")
})

test("a diagram stays under What changed instead of adding a sixth heading", () => {
  const body = prAuthorBody({ ...draft, diagram: "flowchart LR\n  write --> cache" }, "")
  expect(body).toContain("## What changed\n\n- Clear the cache after a write.\n\n```mermaid\nflowchart LR\n  write --> cache\n```\n\n## Before and After")
  expect(body).not.toContain("## How it fits")
})

test("a heading inside a draft field cannot replace or duplicate a standard section", () => {
  const body = prAuthorBody({ ...draft, whatChanged: "## Why\n\nA second reason." }, "")
  expect(body.match(/^## Why$/gm)).toEqual(["## Why"])
  expect(body).toContain("## What changed\n\nSee the branch diff in Files changed.")
})

test.each([
  "Text\n-",
  "Text\n=",
  "> ## Why",
  "- ## Why",
  "1. ## Why"
])("a one-character setext underline or a nested heading in a draft field does not add a heading: %p", (whatChanged) => {
  const body = prAuthorBody({ ...draft, whatChanged }, "")
  expect(body).toContain("## What changed\n\nSee the branch diff in Files changed.")
})

test("a Mermaid chart with a bidirectional arrow and a line break label is not dropped", () => {
  const diagram = "flowchart LR\n  a[Write<br>path] <--> b[Cache]"
  expect(prAuthorBody({ ...draft, diagram }, "")).toContain("```mermaid\n" + diagram + "\n```")
})

test.each(["flowchart LR\n  a --> b\n```\n## Why", "flowchart LR\n  a --> b <!-- /orc-validation:v1 -->"])("a chart that would close its fence or open a record marker is dropped: %p", (diagram) => {
  expect(prAuthorBody({ ...draft, diagram }, "")).not.toContain("```mermaid")
})

test("a draft missing a section or giving it the wrong type is not accepted", () => {
  expect(parsePrDraft(JSON.stringify({ ...draft, beforeAfter: undefined }))).toBeNull()
  expect(parsePrDraft(JSON.stringify({ ...draft, beforeAfter: 42 }))).toBeNull()
  expect(parsePrDraft("```json\n" + JSON.stringify(draft) + "\n```")).toEqual(draft)
})

const head = "2b2827db588f081ea54710f02cc1710762202334b"
const finding = { topic: "stale-cache", id: "stale-cache", file: "src/cache.ts", line: 42, severity: "error" as const, action: "Clear the cache on write.", description: "A write leaves the old value in the cache." }

test("a failed second review does not erase the first review's finding or report a clean review", () => {
  const results = prRunResults(head, [{ name: "lint", passed: true }], {
    kind: "unfixed", findings: [finding], failedReview: { review: 2, reason: "The reviewer stopped." }
  })
  expect(results).toContain("Orc results for `" + head + "`.")
  expect(results).toContain("Review 2 failed, so only the findings of the reviews before it count: The reviewer stopped.")
  expect(results).toContain("The reviews before it left 1 finding open, listed below.")
  expect(results).toContain("- lint: passed")
  expect(results).toContain("- error `stale-cache` at `src/cache.ts:42`: A write leaves the old value in the cache. Action: Clear the cache on write.")
  expect(results).not.toContain("The review found nothing.")
})

test("a skipped check and a failed review do not read as passes", () => {
  const results = prRunResults(head, [], { kind: "failed", reason: "the reviewer gave 3 answers orc could not read" })
  expect(results).toContain("The review turn failed, so this PR lists no review findings.")
  expect(results).toContain("No local checks ran. The orc beat reads the GitHub checks on the PR.")
  expect(results).not.toContain("The review found nothing.")
  expect(results).not.toContain("passed")
})

test("a review with an expired login keeps the recorded cause rather than only saying it failed", () => {
  const reason = "Agent failed in review step 1 with the local claude-bridge account. The login expired.\nSign in again to the local claude-bridge account before rerunning."
  const results = prRunResults(head, [], { kind: "failed", reason })
  expect(results).toContain("The review turn failed, so this PR lists no review findings. Agent failed in review step 1 with the local claude-bridge account. The login expired. Sign in again to the local claude-bridge account before rerunning.")
})
