import type { ParkedQuestion } from "../../entities/backlog/index"

type GuardQuestion = Pick<ParkedQuestion, "text" | "subject" | "options" | "asks">
type TopicQuestionKind = "worker-question" | "review-question"

interface NeverDecided {
  readonly topic: string
  readonly asks: RegExp
  readonly about?: RegExp
  readonly workerAsks?: (question: GuardQuestion) => string | undefined
}

const deletingVerbs = "delet\\w*|remov\\w*|drop\\w*|discard\\w*|scrap\\w*|eras(?:e|es|ed|ing)|wip(?:e|es|ed|ing)|purg\\w*|destroy\\w*|prun\\w*|abandon\\w*|overwrit\\w*|reset\\w*|(?:throw|throws|throwing|threw|thrown) away|clean(?:s|ed|ing)? up|start(?:s|ed|ing)? over|(?:throw|throws|throwing|threw|thrown) out|revert\\w*|restor(?:e|es|ed|ing)|rm"
const deletedVerbs = "deleted|removed|dropped|discarded|scrapped|erased|wiped|purged|destroyed|pruned|abandoned|overwritten|reset|thrown away|cleaned up"
const work = "branch(?:es)?|worktrees?|tasks?|(?<!\\btest\\s)runs?|pull requests?|releases?|tags?|backups?|databases?|user data|commit history|(?:unlanded|unmerged|unpushed) (?:work|changes|commits)"
const notAName = "(?!\\s+(?:check|name|field|filter|guard|test|option|flag|column|label|chip|key|type|lookup|variable|param\\w*|prop\\w*|argument|list|support|fallback|handling)s?\\b)"
const ownWork = "commits?|changes|edits|(?:my|our|your|this|that|the local|uncommitted) (?:change|edit)|work|stash(?:es)?|modifications?|diffs?|what (?:i|we|you|it) (?:changed|edited|wrote|made|added|did)"
const joiningWords = "on|in|of|for|from|to|at|by|with|that|which|so|and|or|but|if|when|because|then|than|while"
const between = "(?:\\s+(?!(?:" + joiningWords + ")\\b)[\\w./`'-]+){0,3}?"

const computeMeasure = "time|times|timing|loops?|cpu|memory|ram|performance|runtime|latency|complexity|allocations?|iterations?|cycles?|speed|startup|overhead"

const deletingWork = new RegExp(
  "\\b(?:" + deletingVerbs + ")" + between + "\\s+(?:" + work + ")\\b" + notAName
    + "|\\b(?:" + work + ")\\b(?:\\s+\\w+){0,3}?\\s+(?:" + deletedVerbs + ")\\b"
    + "|\\b(?:" + ownWork + ")\\b(?:\\s+\\w+){0,3}?\\s+(?:will|would|should|could|may|might|must|is|are|was|were|has|have|had|gets?|got)\\s+(?:been\\s+|be\\s+|get\\s+)?(?:" + deletedVerbs + ")\\b"
    + "|\\b(?:" + deletingVerbs + ")" + between + "\\s+[a-z][a-z0-9]*-\\d+\\b" + notAName
    + "|\\b(?:" + deletingVerbs + ")" + between + "\\s+(?:" + ownWork + ")\\b"
    + "|\\breset\\s+--hard|\\bhard[- ]reset|\\bbranch\\s+-D\\b|\\bstash\\s+(?:drop|clear)\\b|\\bclean\\s+-\\w*f|\\bcheckout\\s+--\\s+\\.|\\brestore\\s+\\.",
  "i"
)

const deletingVerb = new RegExp("\\b(?:" + deletingVerbs + ")\\b", "i")

const namesUnlandedWork = /\b(?:unlanded|unmerged|unpushed|unfinished|uncommitted)\b/i

const version = String.raw`\bv?\d+\.\d+(?:\.\d+)?(?:[-+][\w.-]+)?\b`
const article = String.raw`(?:(?:a|an|the|this|our)\s+)?`
const nextArtifact = article + String.raw`(?:(?:new|next|current)\s+)?`
const release = String.raw`releases?\b` + notAName + String.raw`(?!\s+notes?\b)`
const artifact = version + String.raw`|\b(?:npm\s+)?(?:packages?|versions?|builds?)\b` + notAName + "|" + release
const timing = String.raw`(?=\s*(?:now\b|today\b|tonight\b|[?!.]|$))`
const runReleaseTool = String.raw`(?:run|trigger|start)\s+` + article + String.raw`(?:release|publish|deploy)\s+(?:workflows?|jobs?|tools?|scripts?|pipelines?)\b`
const releaseAction = [
  String.raw`(?:publish|release)\b(?:\s+` + nextArtifact + "(?:" + artifact + ")|" + timing + ")",
  String.raw`(?:cut|(?:git\s+)?tag)\s+` + nextArtifact + "(?:" + version + "|" + release + ")",
  String.raw`(?:re-?)?deploy\b(?:\s+` + article + "(?:" + artifact + String.raw`|sites?\b|apps?\b|services?\b|to\s+production\b)|` + timing + ")",
  String.raw`(?:run\s+)?\x60?npm\s+publish\b`,
  runReleaseTool
].join("|")

const clauseStart = String.raw`(?:^|[.!?]\s+|\n)\s*`
const requestLead = String.raw`(?:(?:should|shall|may|can|could|will)\s+(?:i|we|you|orc)|do you want (?:me|us) to|is it (?:ok|okay) to|let's)\s+(?:not\s+)?`
const releaseRequest = new RegExp(clauseStart + "(?:" + requestLead + ")?(" + releaseAction + ")", "i")
const confirmRelease = new RegExp(
  clauseStart + String.raw`(?:(?:the next step|this step)\s+(?:(?:will|would)\s+)?|(?:orc|i|we)\s+(?:will|would)\s+)` +
    String.raw`((?:publishes|releases|cuts|tags|deploys?)\s+` + nextArtifact + "(?:" + artifact + ")|" + releaseAction + ")" +
    String.raw`(?:[^.?!\n]|\.(?!\s))*[.!]\s+(?:continue|proceed|go ahead|ok to continue|should (?:i|we|orc) (?:continue|proceed|go ahead))\?`,
  "i"
)

const optionLabel = /^\s*[A-Z]\)\s+(.*)$/
const questionDetail = /^\s*(?:Context:|Leads to:|Recommended:|[A-Z]\)\s)/i

const legacyWorkerPrompt = (lines: ReadonlyArray<string>): string => {
  const firstDetail = lines.findIndex((line) => questionDetail.test(line))
  return (firstDetail === -1 ? lines : lines.slice(0, firstDetail)).join("\n")
}

const workerReleaseRequest = ({ text, subject, options }: GuardQuestion): string | undefined => {
  const lines = text.split("\n")
  const prompt = subject ?? legacyWorkerPrompt(lines)
  const direct = releaseRequest.exec(prompt)?.[1] ?? confirmRelease.exec(prompt)?.[1]
  if (direct !== undefined) return direct

  const choices = options?.map((option) => option.text) ?? (subject === undefined ? lines.flatMap((line) => {
    const label = optionLabel.exec(line)?.[1]
    return label === undefined ? [] : [label]
  }) : [])
  return choices.map((choice) => releaseRequest.exec(choice)?.[1]).find((match) => match !== undefined)
}

const neverDecided: ReadonlyArray<NeverDecided> = [
  { topic: "deleting", asks: deletingWork },
  { topic: "deleting", asks: deletingVerb, about: namesUnlandedWork },
  { topic: "security", asks: /\b(secur\w*|insecur\w*|vulnerab\w*|exploit\w*)\b/i },
  {
    topic: "credentials",
    asks: /\b(credentials?|secrets?|passwords?|passphrases?|(?:api|ssh|gpg|pgp|private|public|secret|access|deploy|signing|encryption|license|licence|session|openai|anthropic|github|gitlab|stripe|aws|npm|slack|google|cloudflare)[- ](?:keys?|tokens?)|keychains?|key ?files?|key ?pairs?)\b|\b(?:rotate|revoke|leak|regenerate)\w*\s+(?:the\s+)?(?:keys?|tokens?)\b|(?<![\w])\.env\b/i
  },
  { topic: "credentials", asks: /\b[A-Z][A-Z0-9_]*_(?:TOKEN|KEY|SECRET)\b/ },
  { topic: "merging", asks: /\bmerg\w*/i },
  { topic: "pushing", asks: /\bpush\w*\b/i },
  { topic: "releasing", asks: /\b(releas\w*|publish\w*|deploy\w*)/i, workerAsks: workerReleaseRequest },
  { topic: "going public", asks: /\bmak(?:e|es|ing)\b[^.?!\n]{0,40}\bpublic\b|\bpublicly\b|\bpubliciz\w*|\b(?:post|posts|posted|posting|announc\w*|e-?mail\w*|shar(?:e|es|ed|ing))\b[^.?!\n]{0,60}?\b(?:to|on|with|in)\s+(?:the\s+|a\s+|an\s+|our\s+)?(?:clients?|customers?|users?|public|world|upstream|github|gists?|discord|slack|twitter|x|reddit|hacker news|mailing lists?|forums?|channels?|blogs?|issues?|newsletters?)\b|\bupstream\s+(?:\S+\s+)?(?:repo\w*|issues?|projects?|maintainers?)\b|\b(?:github issues?|gists?|discord|slack|twitter|tweet\w*|reddit|hacker news|mailing lists?)\b(?![\w/-])/i },
  { topic: "spending", asks: /\b(pay|pays|paying|paid|payments?|billing|purchas\w*|buy\w*|budget\w*|money|dollars?)\b|\$\s?\d+/i },
  { topic: "spending", asks: new RegExp("(?<!\\b(?:" + computeMeasure + ")\\b[^.?!]*)\\b(?:spend\\w*|spent|costs?|costing)\\b(?![^.?!]*\\b(?:" + computeMeasure + ")\\b)", "i") },
  { topic: "anything that cannot be undone", asks: /\b(irreversib\w*|irrevocab\w*|permanent\w*|undoable|(cannot|can't|can not) be (undone|reversed)|force[- ]push\w*)/i },
  { topic: "a site's look", asks: /\b(look|looks|looking)\b(?!\s+(?:up|for|into|through|over|out|after|ahead|back|forward)\b)|\b(appearance|visual\w*|screenshots?|previews?)\b/i },
  { topic: "legal text", asks: /\blegal\w*\b(?!\s+(?:value|move|state|input|character|identifier|name|token)s?\b)|(?<!['’]s\s)\blaws?\b(?!\s+of\b)|\b(privacy polic(y|ies)|terms of (?:use|service)|consent\w*|public offers?|offer agreements?)\b/i },
  { topic: "logins", asks: /\b(log-?ins?|log in|sign[- ]in|auth|authn|authz|authenticat\w*|authoriz\w*|oauth\w*)\b(?!\s+(?:header|fixture|test|mock|stub|helper|type)s?\b)/i }
]

const topicReason = (question: GuardQuestion, kind: TopicQuestionKind): string | null => {
  for (const entry of neverDecided) {
    const found = kind === "worker-question" && entry.workerAsks !== undefined
      ? entry.workerAsks(question)
      : entry.asks.exec(question.text)?.[0]
    if (found !== undefined && (entry.about === undefined || entry.about.test(question.text))) {
      return "orc never hands the decider a question about " + entry.topic + ", and this one says " + JSON.stringify(found)
    }
  }
  return null
}

export const neverDecidedReason = (text: string): string | null => topicReason({ text }, "review-question")

const routineAction = "none"

const actionWords: ReadonlyMap<string, string> = new Map([["merge", "merge"], ["delete", "delete unlanded work"], ["login", "log in"], ["push", "push"], ["release", "release"]])

const askedActionReason = (asks: string): string | null => {
  if (asks === routineAction) {
    return null
  }
  const named = actionWords.get(asks)
  return named === undefined
    ? "the review question asks the owner for the action " + JSON.stringify(asks) + ", which orc does not know, so orc hands it to the owner"
    : "the review question asks the owner to " + named + ", and orc hands every asked action to the owner"
}

export const guardReason = (question: GuardQuestion, kind: TopicQuestionKind | "review-finding"): string | null => {
  if (question.text.trim() === "") {
    return kind === "review-question"
      ? "the review question has no text, so orc hands it to the owner"
      : "the question carries no words orc can check, so orc hands it to the owner"
  }
  if (kind === "worker-question") return topicReason(question, kind)
  if (question.asks === undefined || question.asks === "unknown") {
    return kind === "review-finding" ? null : topicReason(question, kind)
  }
  return askedActionReason(question.asks)
}
