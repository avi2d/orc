export const orcReviewRules = [
  "Report documentation that contradicts the changed behavior in README files, pages under docs, or help text. Name the doc file and line, and quote the code it contradicts.",
  "Report missing documentation when a changed feature or behavior leaves users without instructions.",
  "Report hand edits to CHANGELOG.md, which the release writes from conventional commits.",
  "A comment may explain why the code cannot be done the other way or state an invariant, precondition, or postcondition that the types cannot hold. Report other comments and ask to remove them."
] as const
