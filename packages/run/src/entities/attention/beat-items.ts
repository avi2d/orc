import { Effect, FileSystem } from "effect"
import { backlogPaths, type BacklogError } from "../backlog/index"
import { checkRefusals, greenChecks, type PullRequestView, redChecks, redCheckEvidence } from "../pull-request/index"
import type { AttentionItem } from "./attention-item"
import { needsAgentSignIn } from "../../shared/lib/index"
import type { BeatAction } from "./beat-action"
import { choice, closeItem, itemId, openItem, openItems, readItem, withdrawItem, openOrRefreshItem } from "./attention"

const unreachedPrefix = (task: string): string => itemId(task, "machine-unreached") + "."

// An item opens once per id, so the id carries the stretch's start for a machine lost again after it answered.
export const openUnreachedMachine = (root: string, task: string, machine: string, since: string, reason: string, at: string): Effect.Effect<void, BacklogError, FileSystem.FileSystem> =>
  Effect.asVoid(openItem(root, itemId(task, "machine-unreached", since), {
    kind: "machine-unreached",
    task,
    text: "orc has not reached " + machine + " since " + since + ", so it cannot tell whether the run of " + task + " still works there, and the task stays started: " + reason,
    ...choice(
      "the run of " + task + " on " + machine,
      { text: "wait", outcome: "the task stays started, and each beat reads its run again" },
      { text: "close", outcome: "orc backlog close " + task + " failed closes the task failed and frees its slot on " + machine }
    ),
    asked: at,
    owner: "user"
  }))

export const withdrawUnreachedMachine = (root: string, task: string, at: string): Effect.Effect<void, BacklogError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const open = yield* openItems(root, (name) => name.startsWith(unreachedPrefix(task)))
    yield* Effect.forEach(open, (entry) => Effect.asVoid(withdrawItem(root, entry.id, "the machine answered again", at)), { discard: true })
  })

const remoteLogPointer = (action: BeatAction): string => {
  if (action.kind !== "closed" || action.remoteRun === undefined) {
    return ""
  }
  const orc = action.remoteRun.through.join(" ")
  const run = action.remoteRun.id
  return "\n\nThe agent log of run " + run + " stays on " + action.machine + "."
    + "\n" + orc + " show " + run + " --json lists its steps with each step id."
    + "\n" + orc + " log " + run + " <step-id> prints the log of one step."
}

export const openRunDeaths = (root: string, actions: ReadonlyArray<BeatAction>, at: string): Effect.Effect<void, BacklogError, FileSystem.FileSystem> =>
  Effect.forEach(actions, (action) =>
    (action.kind === "closed" && action.outcome === "failed") || action.kind === "start-failed"
      ? Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const log = yield* fs.readFileString(backlogPaths(root).logFile(action.task)).pipe(Effect.catchTag("PlatformError", () => Effect.succeed("")))
        const tail = log.slice(-4096).trim()
        const signIn = (action.kind === "closed" && action.signInNeeded !== undefined) || needsAgentSignIn(action.reason)
        const reuseNote = action.kind === "start-failed" ? ""
          : " A rerun on " + action.machine + " reuses the run copy there, which still holds any uncommitted edits the failed step left"
        yield* openItem(root, itemId(action.task, "run-died", at), {
          kind: "run-died",
          task: action.task,
          text: "the run on " + action.machine + " died: " + action.reason + (tail === "" ? "" : "\n\n" + tail) + remoteLogPointer(action),
          ...choice(
            "the run of " + action.task + " on " + action.machine,
            {
              text: signIn ? "sign in again, then rerun" : "rerun",
              outcome: "orc backlog retry " + action.task + " returns the task to the backlog, and the next beat starts it." + reuseNote
            },
            { text: "close", outcome: "the task stays closed failed, and no run starts" }
          ),
          asked: at,
          owner: "user"
        })
      })
      : Effect.void, { discard: true })

export const pullRequestHeld = (root: string, task: string, head: string): Effect.Effect<boolean, BacklogError, FileSystem.FileSystem> =>
  Effect.map(readItem(root, itemId(task, "pr-ready", head)), (item) => item?.state.kind === "closed" && item.state.answer.words.trim().toLowerCase().startsWith("hold"))

// Each head commit gets its own items, so a fix pushed after a red check opens anew.
export const routePullRequest = (root: string, task: string, pr: string, view: PullRequestView, at: string, waits: ReadonlyArray<string> = [], suppressRed = false): Effect.Effect<void, BacklogError, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const ended = view.state === "MERGED" ? "merged" : view.state === "CLOSED" ? "closed without merging" : null
    const refusals = checkRefusals(view)
    const red = redChecks(view)
    const holds = (kind: AttentionItem["kind"]): boolean => ended === null && (kind === "check-red" ? !suppressRed && refusals.length > 0 : red.length === 0)
    const prefixes = [itemId(task, "check-red") + ".", itemId(task, "pr-ready") + "."]
    const settled = (yield* openItems(root, (name) => prefixes.some((prefix) => name.startsWith(prefix)))).filter((entry) =>
      !(entry.id === itemId(task, entry.item.kind, view.headRefOid) && holds(entry.item.kind))
    )
    yield* Effect.forEach(settled, (entry) =>
      entry.item.kind === "pr-ready" && ended !== null
        ? Effect.asVoid(closeItem(root, entry.id, { words: ended, at, decider: "agent" }))
        : Effect.asVoid(withdrawItem(root, entry.id, ended === null ? "head or checks changed" : "PR " + ended, at)), { discard: true })
    if (ended !== null) {
      if (view.state === "CLOSED") {
        yield* openOrRefreshItem(root, itemId(task, "pr-closed", pr), {
          kind: "pr-closed",
          task,
          text: pr + " closed without merging. Review the pull request.",
          asked: at,
          owner: "user"
        })
      }
      return
    }
    if (red.length > 0 && !suppressRed) {
      yield* openOrRefreshItem(root, itemId(task, "check-red", view.headRefOid), {
        kind: "check-red",
        task,
        text: pr + ": the check " + redCheckEvidence(view).map((check) => check.name + (check.url === undefined ? "" : " " + check.url)).join(", ") + " is red",
        ...choice(
          "the PR " + pr + " of " + task,
          { text: "send back", outcome: "orc backlog send-back " + task + " <words> sends the PR back for another pass on the red check" },
          { text: "close", outcome: "the PR stays open with the red check, and nothing merges" }
        ),
        asked: at,
        owner: "user"
      })
    } else if (refusals.length === 0) {
      yield* openOrRefreshItem(root, itemId(task, "pr-ready", view.headRefOid), {
        kind: "pr-ready",
        task,
        text: pr + " is ready to merge, checks green: " + greenChecks(view).join(", ") + waits.map((wait) => "; it " + wait).join(""),
        ...choice(
          "the PR " + pr + " of " + task,
          { text: "merge", outcome: "orc merge " + task + " merges the PR into main, and the item closes with the answer merged" },
          { text: "hold", outcome: "the PR stays open and unmerged, and the item closes" }
        ),
        asked: at,
        owner: "user"
      })
    }
  })
