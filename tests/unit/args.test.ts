import { describe, expect, test } from "bun:test"
import { parseArgs } from "../../packages/run/src/app/args"
describe("parseArgs", () => {
  test("bare orc asks for a command instead of running anything", () => {
    expect(parseArgs([])).toEqual({ kind: "NoCommand" })
  })
  test("--version prints the version", () => {
    expect(parseArgs(["--version"])).toEqual({ kind: "PrintVersion" })
  })
  test("--help prints the overview instead of a command's help", () => {
    expect(parseArgs(["--help"])).toEqual({ kind: "PrintHelp", words: [] })
  })
  test("a subcommand's --help names its command instead of naming a task file", () => {
    expect(parseArgs(["run", "--help"])).toEqual({ kind: "PrintHelp", words: ["run"] })
    expect(parseArgs(["backlog", "add", "-h"])).toEqual({ kind: "PrintHelp", words: ["backlog", "add"] })
  })
  test("--help after -- belongs to the passed-on command, not to orc", () => {
    expect(parseArgs(["runner", "hold", "task-1", "--", "orc", "--help"]).kind).toBe("Dispatch")
  })
  test("-h prints the usage text", () => {
    expect(parseArgs(["-h"])).toEqual({ kind: "PrintHelp", words: [] })
  })
  test("an unknown flag is a usage error", () => {
    expect(parseArgs(["--frobnicate"])).toEqual({ kind: "UsageError", detail: "unknown flag: --frobnicate" })
  })
  test("an extra argument is a usage error", () => {
    expect(parseArgs(["--version", "extra"])).toEqual({ kind: "UsageError", detail: "unexpected argument: extra" })
  })
  test("runs lists recent runs", () => {
    expect(parseArgs(["runs"])).toEqual({ kind: "ListRuns", json: false, local: false })
  })
  test("runs --json lists recent runs as JSON", () => {
    expect(parseArgs(["runs", "--json"])).toEqual({ kind: "ListRuns", json: true, local: false })
    expect(parseArgs(["runs", "--json", "--local"])).toEqual({ kind: "ListRuns", json: true, local: true })
  })
  test("an unknown runs flag is a usage error", () => {
    expect(parseArgs(["runs", "--frobnicate"])).toEqual({ kind: "UsageError", detail: "unexpected argument: --frobnicate" })
  })
  test("an extra runs argument is a usage error", () => {
    expect(parseArgs(["runs", "--json", "extra"])).toEqual({ kind: "UsageError", detail: "unexpected argument: extra" })
  })
  describe("refusals", () => {
    test("refusals counts recorded gate refusals", () => {
      expect(parseArgs(["refusals"])).toEqual({ kind: "ListRefusals", json: false })
    })
    test("refusals --json counts recorded gate refusals as JSON", () => {
      expect(parseArgs(["refusals", "--json"])).toEqual({ kind: "ListRefusals", json: true })
    })
    test("an unknown refusals flag is a usage error", () => {
      expect(parseArgs(["refusals", "--frobnicate"])).toEqual({ kind: "UsageError", detail: "unexpected argument: --frobnicate" })
    })
  })
  describe("metrics", () => {
    test("metrics counts each run", () => {
      expect(parseArgs(["metrics"])).toEqual({ kind: "ListMetrics", json: false })
    })
    test("metrics --json counts each run as JSON", () => {
      expect(parseArgs(["metrics", "--json"])).toEqual({ kind: "ListMetrics", json: true })
    })
    test("an unknown metrics flag is a usage error", () => {
      expect(parseArgs(["metrics", "--frobnicate"])).toEqual({ kind: "UsageError", detail: "unexpected argument: --frobnicate" })
    })
  })
  test("show takes a run id", () => {
    expect(parseArgs(["show", "step-run-1"])).toEqual({ kind: "ShowRun", id: "step-run-1", json: false })
  })
  test("show --json takes a run id as JSON", () => {
    expect(parseArgs(["show", "step-run-1", "--json"])).toEqual({ kind: "ShowRun", id: "step-run-1", json: true })
  })
  test("show without a run id is a usage error", () => {
    expect(parseArgs(["show"])).toEqual({ kind: "UsageError", detail: "orc show takes a run id" })
  })
  test("show rejects a flag it does not know", () => {
    expect(parseArgs(["show", "step-run-1", "--frobnicate"])).toEqual({ kind: "UsageError", detail: "unexpected argument: --frobnicate" })
  })
  test("show names the stray token after --json, as runs does", () => {
    expect(parseArgs(["show", "step-run-1", "--json", "extra"])).toEqual({ kind: "UsageError", detail: "unexpected argument: extra" })
  })
    test("score records a score with a note through orc score", () => {
    expect(parseArgs(["score", "show-1", "implement", "5", "clean"])).toEqual({
      kind: "ScoreStep",
      runId: "show-1",
      step: "implement",
      score: 5,
      note: "clean"
    })
  })

  test("score passes an attempt selector through orc score", () => {
    expect(parseArgs(["score", "show-1", "fix#1", "4"])).toEqual({
      kind: "ScoreStep",
      runId: "show-1",
      step: "fix#1",
      score: 4,
      note: ""
    })
  })

  test("score passes a step id through orc score", () => {
    expect(parseArgs(["score", "show-1", "42", "4"])).toEqual({
      kind: "ScoreStep",
      runId: "show-1",
      step: "42",
      score: 4,
      note: ""
    })
  })

  test("score keeps an empty note when orc score omits it", () => {
    expect(parseArgs(["score", "show-1", "implement", "4"])).toEqual({
      kind: "ScoreStep",
      runId: "show-1",
      step: "implement",
      score: 4,
      note: ""
    })
  })

  test("score refuses 0 through orc score", () => {
    expect(parseArgs(["score", "show-1", "implement", "0"])).toEqual({
      kind: "UsageError",
      detail: 'orc score takes a score from 1 to 5, got "0"'
    })
  })

  test("score refuses 6 through orc score", () => {
    expect(parseArgs(["score", "show-1", "implement", "6"])).toEqual({
      kind: "UsageError",
      detail: 'orc score takes a score from 1 to 5, got "6"'
    })
  })

  test("score refuses a non-integer through orc score", () => {
    expect(parseArgs(["score", "show-1", "implement", "2.5"])).toEqual({
      kind: "UsageError",
      detail: 'orc score takes a score from 1 to 5, got "2.5"'
    })
  })

  test("score without enough arguments is a usage error for orc score", () => {
    expect(parseArgs(["score", "show-1", "implement"])).toEqual({
      kind: "UsageError",
      detail: "orc score takes a run id, a step name, a score from 1 to 5 and an optional note"
    })
  })

  test("score names the stray token for orc score", () => {
    expect(parseArgs(["score", "show-1", "implement", "5", "note", "extra"])).toEqual({
      kind: "UsageError",
      detail: "unexpected argument for orc score: extra"
    })
  })

  test("run without a task file is a usage error", () => {
    expect(parseArgs(["run"])).toEqual({ kind: "UsageError", detail: "orc run takes a task file" })
  })
  test("run takes a task file and no branch", () => {
    expect(parseArgs(["run", "task.md"])).toEqual({ kind: "RunAgent", taskFile: "task.md", taskKind: "ship", delivery: "no-mistakes", branch: undefined, sandbox: undefined, tokenFile: undefined, provider: undefined, implementerModel: undefined, fixerModel: undefined, implementerThinking: undefined, fixerThinking: undefined, instructions: undefined, allow: [], answers: [] })
  })
  test("run takes a task file and a branch", () => {
    expect(parseArgs(["run", "task.md", "--branch", "orc/demo"])).toEqual({ kind: "RunAgent", taskFile: "task.md", taskKind: "ship", delivery: "no-mistakes", branch: "orc/demo", sandbox: undefined, tokenFile: undefined, provider: undefined, implementerModel: undefined, fixerModel: undefined, implementerThinking: undefined, fixerThinking: undefined, instructions: undefined, allow: [], answers: [] })
  })
  test("run takes the branch before the task file", () => {
    expect(parseArgs(["run", "--branch", "orc/demo", "task.md"])).toEqual({ kind: "RunAgent", taskFile: "task.md", taskKind: "ship", delivery: "no-mistakes", branch: "orc/demo", sandbox: undefined, tokenFile: undefined, provider: undefined, implementerModel: undefined, fixerModel: undefined, implementerThinking: undefined, fixerThinking: undefined, instructions: undefined, allow: [], answers: [] })
  })
  test("run takes a branch alone to resume it", () => {
    expect(parseArgs(["run", "--branch", "orc/demo"])).toEqual({ kind: "RunAgent", taskFile: null, taskKind: "ship", delivery: "no-mistakes", branch: "orc/demo", sandbox: undefined, tokenFile: undefined, provider: undefined, implementerModel: undefined, fixerModel: undefined, implementerThinking: undefined, fixerThinking: undefined, instructions: undefined, allow: [], answers: [] })
  })
  test("run without a task file or a branch to resume is a usage error", () => {
    expect(parseArgs(["run", "--allow", "ask-user"])).toEqual({ kind: "UsageError", detail: "orc run takes a task file" })
  })
  test("run rejects a second task file", () => {
    expect(parseArgs(["run", "task.md", "other.md"])).toEqual({ kind: "UsageError", detail: "unexpected argument: other.md" })
  })
  test("run rejects a second branch", () => {
    expect(parseArgs(["run", "task.md", "--branch", "orc/a", "--branch", "orc/b"])).toEqual({ kind: "UsageError", detail: "unexpected argument: --branch" })
  })
  test("run takes a branch and the word after a refusal", () => {
    expect(parseArgs(["run", "task.md", "--branch", "orc/demo", "--allow", "ask-user"])).toEqual({ kind: "RunAgent", taskFile: "task.md", taskKind: "ship", delivery: "no-mistakes", branch: "orc/demo", sandbox: undefined, tokenFile: undefined, provider: undefined, implementerModel: undefined, fixerModel: undefined, implementerThinking: undefined, fixerThinking: undefined, instructions: undefined, allow: ["ask-user"], answers: [] })
  })
  test("run takes the owner answer after a refusal", () => {
    expect(parseArgs(["run", "task.md", "--branch", "orc/demo", "--answer", "question-3=Use the wide scope"])).toEqual({ kind: "RunAgent", taskFile: "task.md", taskKind: "ship", delivery: "no-mistakes", branch: "orc/demo", sandbox: undefined, tokenFile: undefined, provider: undefined, implementerModel: undefined, fixerModel: undefined, implementerThinking: undefined, fixerThinking: undefined, instructions: undefined, allow: [], answers: [{ question: "question-3", answer: "Use the wide scope" }] })
  })
  test("run takes the word and the answer after refusals", () => {
    expect(parseArgs(["run", "task.md", "--branch", "orc/demo", "--allow", "ask-user", "--answer", "question-3=Use the wide scope"])).toEqual({ kind: "RunAgent", taskFile: "task.md", taskKind: "ship", delivery: "no-mistakes", branch: "orc/demo", sandbox: undefined, tokenFile: undefined, provider: undefined, implementerModel: undefined, fixerModel: undefined, implementerThinking: undefined, fixerThinking: undefined, instructions: undefined, allow: ["ask-user"], answers: [{ question: "question-3", answer: "Use the wide scope" }] })
  })
  test("run rejects the question word for the allow flag", () => {
    expect(parseArgs(["run", "task.md", "--branch", "orc/demo", "--allow", "question"])).toEqual({ kind: "UsageError", detail: "unknown word for --allow: question" })
  })
  test("run rejects the wordless flag after a refusal", () => {
    expect(parseArgs(["run", "task.md", "--branch", "orc/demo", "--allow"])).toEqual({ kind: "UsageError", detail: "orc run takes a word after --allow" })
  })
  test("run rejects an unknown word for the flag", () => {
    expect(parseArgs(["run", "task.md", "--allow", "push"])).toEqual({ kind: "UsageError", detail: "unknown word for --allow: push" })
  })
  test("run rejects the answerless flag after a refusal", () => {
    expect(parseArgs(["run", "task.md", "--branch", "orc/demo", "--answer"])).toEqual({ kind: "UsageError", detail: "orc run takes an answer after --answer" })
  })
  test("run rejects an answer without id=text", () => {
    expect(parseArgs(["run", "task.md", "--answer", "wide scope"])).toEqual({ kind: "UsageError", detail: "orc run takes id=text after --answer, with the id of a question or an ask-user finding" })
  })
  test("run takes an ask-user finding id after --answer instead of only question ids", () => {
    expect(parseArgs(["run", "task.md", "--answer", "syntax-not-single-source=Keep one parser"])).toMatchObject({ kind: "RunAgent", answers: [{ question: "syntax-not-single-source", answer: "Keep one parser" }] })
  })
  test("run rejects an answer id holding a space", () => {
    expect(parseArgs(["run", "task.md", "--answer", "finding 1=no"])).toEqual({ kind: "UsageError", detail: "unknown question for --answer: finding 1" })
  })
  test("run rejects a repeated answer for one question", () => {
    expect(parseArgs(["run", "task.md", "--answer", "question-3=a", "--answer", "question-3=b"])).toEqual({ kind: "UsageError", detail: "duplicate answer for --answer: question-3" })
  })
  test("run rejects a flag it does not know", () => {
    expect(parseArgs(["run", "task.md", "--json"])).toEqual({ kind: "UsageError", detail: "unexpected argument: --json" })
  })
  test("run rejects a branch flag without a name", () => {
    expect(parseArgs(["run", "task.md", "--branch"])).toEqual({ kind: "UsageError", detail: "unexpected argument: --branch" })
  })
})
describe("parseArgs chat", () => {
  test("chat starts the orchestrator", () => {
    expect(parseArgs(["chat"])).toEqual({ kind: "Chat", sessionFile: null })
  })
  test("chat refuses an argument instead of dropping it", () => {
    expect(parseArgs(["chat", "add a task"])).toEqual({ kind: "UsageError", detail: "orc chat takes only --session <file>: add a task" })
  })
  test("chat --session keeps the file instead of starting an unnamed session", () => {
    expect(parseArgs(["chat", "--session", "/tmp/chat.jsonl"])).toEqual({ kind: "Chat", sessionFile: "/tmp/chat.jsonl" })
  })
  test("chat --session with no file is refused instead of taking the next flag as the path", () => {
    expect(parseArgs(["chat", "--session", "--other"])).toEqual({ kind: "UsageError", detail: "orc chat takes --session once, with a session file path" })
    expect(parseArgs(["chat", "--session"])).toEqual({ kind: "UsageError", detail: "orc chat takes --session once, with a session file path" })
  })
})
describe("parseArgs run flags", () => {
  test("run takes --delivery direct-PR instead of the no-mistakes default", () => {
    expect(parseArgs(["run", "task.md", "--delivery", "direct-PR"])).toMatchObject({ kind: "RunAgent", taskFile: "task.md", delivery: "direct-PR" })
  })
  test("run rejects a delivery it does not know instead of falling back to no-mistakes", () => {
    expect(parseArgs(["run", "task.md", "--delivery", "no-mistakes-prod-only"])).toEqual({ kind: "UsageError", detail: "orc run takes --delivery once, with no-mistakes or direct-PR or orc" })
  })
  test("run rejects --delivery on a scout instead of opening a PR for a report", () => {
    expect(parseArgs(["run", "task.md", "--kind", "scout", "--delivery", "direct-PR"]).kind).toBe("UsageError")
  })
  test("run keeps explicit --sandbox none instead of discarding it", () => {
    expect(parseArgs(["run", "task.md", "--sandbox", "none"])).toEqual({ kind: "RunAgent", taskFile: "task.md", taskKind: "ship", delivery: "no-mistakes", branch: undefined, sandbox: "none", tokenFile: undefined, provider: undefined, implementerModel: undefined, fixerModel: undefined, implementerThinking: undefined, fixerThinking: undefined, instructions: undefined, allow: [], answers: [] })
  })
  test("run preserves explicit --sandbox nono instead of dropping the flag", () => {
    expect(parseArgs(["run", "--sandbox", "nono", "--branch", "orc/demo"])).toEqual({ kind: "RunAgent", taskFile: null, taskKind: "ship", delivery: "no-mistakes", branch: "orc/demo", sandbox: "nono", tokenFile: undefined, provider: undefined, implementerModel: undefined, fixerModel: undefined, implementerThinking: undefined, fixerThinking: undefined, instructions: undefined, allow: [], answers: [] })
  })
  test("run rejects a sandbox kind it does not know instead of falling back to a default", () => {
    expect(parseArgs(["run", "task.md", "--sandbox", "docker"])).toEqual({ kind: "UsageError", detail: "orc run takes --sandbox once, with nono or none" })
  })
  test("run rejects a sandbox flag without a kind instead of reading the task file as one", () => {
    expect(parseArgs(["run", "task.md", "--sandbox"])).toEqual({ kind: "UsageError", detail: "orc run takes --sandbox once, with nono or none" })
  })
  test("run rejects a second sandbox flag instead of keeping the last", () => {
    expect(parseArgs(["run", "task.md", "--sandbox", "none", "--sandbox", "nono"])).toEqual({ kind: "UsageError", detail: "orc run takes --sandbox once, with nono or none" })
  })
  test("run keeps the --token-file path apart from the task file instead of reading it as one", () => {
    expect(parseArgs(["run", "task.md", "--sandbox", "none", "--token-file", "/secrets/main"])).toEqual({ kind: "RunAgent", taskFile: "task.md", taskKind: "ship", delivery: "no-mistakes", branch: undefined, sandbox: "none", tokenFile: "/secrets/main", provider: undefined, implementerModel: undefined, fixerModel: undefined, implementerThinking: undefined, fixerThinking: undefined, instructions: undefined, allow: [], answers: [] })
  })
  test("run keeps the --provider id apart from the task file instead of reading it as one", () => {
    expect(parseArgs(["run", "--provider", "keyed", "task.md", "--token-file", "/secrets/main"])).toEqual({ kind: "RunAgent", taskFile: "task.md", taskKind: "ship", delivery: "no-mistakes", branch: undefined, sandbox: undefined, tokenFile: "/secrets/main", provider: "keyed", implementerModel: undefined, fixerModel: undefined, implementerThinking: undefined, fixerThinking: undefined, instructions: undefined, allow: [], answers: [] })
  })
  test("run rejects a provider flag without an id instead of taking the next flag as one", () => {
    expect(parseArgs(["run", "task.md", "--provider", "--sandbox", "none"])).toEqual({ kind: "UsageError", detail: "orc run takes --provider once, with a provider id" })
  })
  test("run rejects a second provider flag instead of keeping the last", () => {
    expect(parseArgs(["run", "task.md", "--provider", "a", "--provider", "b"])).toEqual({ kind: "UsageError", detail: "orc run takes --provider once, with a provider id" })
  })
  test("run keeps the --instructions path apart from the task file instead of reading it as one", () => {
    expect(parseArgs(["run", "--instructions", "notes/orc.md", "task.md"])).toMatchObject({ kind: "RunAgent", taskFile: "task.md", instructions: "notes/orc.md" })
  })
  test("run rejects --instructions twice instead of keeping the last one", () => {
    expect(parseArgs(["run", "task.md", "--instructions", "a.md", "--instructions", "b.md"])).toEqual({ kind: "UsageError", detail: "orc run takes --instructions once, with a file path" })
  })
  test("run rejects a token-file flag without a path instead of taking the next flag as one", () => {
    expect(parseArgs(["run", "task.md", "--token-file", "--sandbox", "none"])).toEqual({ kind: "UsageError", detail: "orc run takes --token-file once, with a path" })
  })
  test("run rejects a second token-file flag instead of keeping the last", () => {
    expect(parseArgs(["run", "task.md", "--token-file", "/a", "--token-file", "/b"])).toEqual({ kind: "UsageError", detail: "orc run takes --token-file once, with a path" })
  })
  test("answer --help after a task id prints usage instead of recording --help as the answer", () => {
    expect(parseArgs(["backlog", "answer", "task-1", "--help"])).toEqual({ kind: "PrintHelp", words: ["backlog", "answer", "task-1"] })
    expect(parseArgs(["backlog", "answer", "task-1", "-h"])).toEqual({ kind: "PrintHelp", words: ["backlog", "answer", "task-1"] })
    expect(parseArgs(["backlog", "answer", "task-1", "--expect", "held", "--generation", "2", "yes", "--help"])).toMatchObject({ kind: "PrintHelp" })
  })
  test("answer rejects an unknown flag instead of recording it as answer words", () => {
    const refusal = { kind: "UsageError", detail: "orc backlog answer takes no flag --force among the words, so put -- before words that start with a dash" } as const
    expect(parseArgs(["backlog", "answer", "task-1", "--force"])).toEqual(refusal)
    expect(parseArgs(["backlog", "answer", "task-1", "yes", "--force"])).toEqual(refusal)
    expect(parseArgs(["backlog", "answer", "task-1", "--expect", "parked", "--force", "question-1=yes"])).toEqual(refusal)
  })
  test("answer records words after -- word for word instead of reading them as flags", () => {
    expect(parseArgs(["backlog", "answer", "task-1", "--", "--help"])).toEqual({ kind: "Dispatch", args: { kind: "AnswerTask", id: "task-1", words: "--help" } })
    expect(parseArgs(["backlog", "answer", "task-1", "keep", "--", "-1", "retry"])).toEqual({ kind: "Dispatch", args: { kind: "AnswerTask", id: "task-1", words: "keep -1 retry" } })
    expect(parseArgs(["backlog", "answer", "task-1", "ship", "-", "now"])).toEqual({ kind: "Dispatch", args: { kind: "AnswerTask", id: "task-1", words: "ship - now" } })
  })
  test("a hold reason of --help is recorded instead of printing usage", () => {
    expect(parseArgs(["backlog", "hold", "task-1", "--reason", "--help"])).toEqual({
      kind: "Dispatch",
      args: { kind: "HoldTask", id: "task-1", reason: "--help", until: null, questions: [] }
    })
    expect(parseArgs(["backlog", "hold", "task-1", "--reason", "-h", "--until", "2026-12-01"])).toEqual({
      kind: "Dispatch",
      args: { kind: "HoldTask", id: "task-1", reason: "-h", until: "2026-12-01", questions: [] }
    })
  })
  test("each --question is kept in order instead of the last one winning", () => {
    expect(parseArgs(["backlog", "hold", "task-1", "--reason", "two choices", "--question", "REST or gRPC?", "--question", "Which region?"])).toEqual({
      kind: "Dispatch",
      args: { kind: "HoldTask", id: "task-1", reason: "two choices", until: null, questions: ["REST or gRPC?", "Which region?"] }
    })
    expect(parseArgs(["backlog", "hold", "task-1", "--reason", "two choices", "--question", " "])).toEqual({
      kind: "UsageError",
      detail: "orc backlog hold takes the question's text after --question"
    })
  })
  test("an explicit help flag still prints usage instead of becoming hold data", () => {
    expect(parseArgs(["backlog", "answer", "--help"])).toEqual({ kind: "PrintHelp", words: ["backlog", "answer"] })
    expect(parseArgs(["backlog", "hold", "--help"])).toEqual({ kind: "PrintHelp", words: ["backlog", "hold"] })
    expect(parseArgs(["backlog", "--help"])).toEqual({ kind: "PrintHelp", words: ["backlog"] })
  })
  test("merge takes the owner's word by default instead of yolo", () => {
    expect(parseArgs(["merge", "task-4"])).toEqual({ kind: "Dispatch", args: { kind: "MergeTask", id: "task-4", basis: "owner-word", noWait: false } })
    expect(parseArgs(["merge", "task-4", "--basis", "yolo-green"])).toEqual({ kind: "Dispatch", args: { kind: "MergeTask", id: "task-4", basis: "yolo-green", noWait: false } })
  expect(parseArgs(["merge", "task-4", "--basis", "captain-word"])).toEqual({ kind: "Dispatch", args: { kind: "MergeTask", id: "task-4", basis: "owner-word", noWait: false } })
  })
  test("merge preserves no-wait instead of silently enabling a CI wait", () => {
    expect(parseArgs(["merge", "task-4", "--no-wait"])).toEqual({ kind: "Dispatch", args: { kind: "MergeTask", id: "task-4", basis: "owner-word", noWait: true } })
    for (const flags of [["--no-wait", "--basis", "yolo-green"], ["--basis", "yolo-green", "--no-wait"]]) {
      expect(parseArgs(["merge", "task-4", ...flags])).toEqual({ kind: "Dispatch", args: { kind: "MergeTask", id: "task-4", basis: "yolo-green", noWait: true } })
    }
  })
  test("merge refuses repeated no-wait flags instead of ignoring duplicate options", () => {
    expect(parseArgs(["merge", "task-4", "--no-wait", "--no-wait"])).toEqual({ kind: "UsageError", detail: "orc merge takes --no-wait once" })
  })
  test("merge refuses an unknown basis or a missing task id instead of merging", () => {
    expect(parseArgs(["merge", "task-4", "--basis", "green"])).toEqual({ kind: "UsageError", detail: "orc merge takes --basis once, with owner-word or yolo-green" })
    expect(parseArgs(["merge"])).toEqual({ kind: "UsageError", detail: "orc merge takes a task id" })
    expect(parseArgs(["merge", "https://github.com/acme/orc/pull/8"])).toEqual({ kind: "UsageError", detail: "orc merge takes a task id, got \"https://github.com/acme/orc/pull/8\"" })
  })
})

describe("parseArgs command words", () => {
  test("an unknown command word is named instead of read as a task file", () => {
    expect(parseArgs(["rnu"])).toEqual({ kind: "UsageError", detail: "unknown command: rnu" })
  })
})
