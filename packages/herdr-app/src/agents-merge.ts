import { type AsyncContext } from "gpui-kit"
import { exec, nextCommand, notify } from "herdr"
import { type MergeOutcome } from "./approval-stage"
import { type Card, prNumber } from "./agents"
import type { InboxApproval } from "./inbox"
import { exitReason } from "./orc-read"
import { mergeArgv } from "./task"

export type MergeAttempt =
  | { readonly kind: "merging"; readonly approval: InboxApproval }
  | Extract<MergeOutcome, { kind: "failed" }>
  | { readonly kind: "merged" }

export const confirmationKey = (approval: InboxApproval): string =>
  `${encodeURIComponent(approval.task)}:${encodeURIComponent(approval.link)}`

const mergeCard = (card: Card, attempts: ReadonlyMap<string, MergeAttempt>): Card => {
  if (card.openPr === null) return card
  const attempt = attempts.get(card.openPr)
  if (attempt?.kind === "merged") {
    return { ...card, standing: { status: "Done" }, where: `Merged ${prNumber(card.openPr)}`, openPr: null, sendBack: null }
  }
  if (attempt?.kind === "merging" && attempt.approval.task === card.id) {
    return { ...card, standing: { status: "Running", merging: attempt.approval }, where: `Merging ${prNumber(card.openPr)}`, sendBack: null }
  }
  return card
}

const mergeBlock = (attempts: ReadonlyMap<string, MergeAttempt>, link: string): string | null => {
  for (const [other, attempt] of attempts) {
    if (attempt.kind === "merging" && other !== link) return `Waiting for the merge of ${prNumber(other)} to end`
  }
  return null
}

export const refuseBlocked = (attempts: ReadonlyMap<string, MergeAttempt>, approval: InboxApproval): boolean => {
  const blocked = mergeBlock(attempts, approval.link)
  if (blocked !== null) notify({ title: `Merge ${prNumber(approval.link)} not started`, body: blocked, level: "warning" })
  return blocked !== null
}

export const mergeShown = (attempts: ReadonlyMap<string, MergeAttempt>, card: Card | null): { readonly merge: Exclude<MergeAttempt, { kind: "merged" }> | null; readonly mergeBlocked: string | null } => {
  const attempt = card?.openPr ? attempts.get(card.openPr) : undefined
  return { merge: attempt === undefined || attempt.kind === "merged" ? null : attempt, mergeBlocked: card?.openPr ? mergeBlock(attempts, card.openPr) : null }
}

export const withMerges = (cards: ReadonlyArray<Card>, attempts: Map<string, MergeAttempt>): ReadonlyArray<Card> => {
  if (attempts.size === 0) return cards
  const open = new Set(cards.map((card) => card.openPr))
  for (const [link, attempt] of attempts) {
    if (attempt.kind !== "merging" && !open.has(link)) attempts.delete(link)
  }
  return cards.map((card) => mergeCard(card, attempts))
}

export const mergeCommand = "merge:"

const mergeTimeoutMs = 25 * 60 * 1000

export const runMerge = (task: string): Promise<string | null> =>
  exec("orc", [...mergeArgv(task)], { timeout: mergeTimeoutMs }).then(
    (result) => result.code === 0 ? null : exitReason(`orc merge ${task}`, result),
    (reason: unknown) => {
      const said = reason instanceof Error ? reason.message : String(reason)
      return /timed? ?out/i.test(said) ? `orc merge ${task} timed out waiting for checks.` : `orc merge ${task} did not finish: ${said}.`
    }
  )

export const mergedNote = (task: string): void => {
  notify({ title: `Merged ${task}`, level: "success" })
}

export const watchMerges = (cx: AsyncContext, start: (cx: AsyncContext, task: string) => void): Promise<void> =>
  nextCommand().then((command) => {
    if (command.startsWith(mergeCommand)) {
      start(cx, command.slice(mergeCommand.length))
    }
    return watchMerges(cx, start)
  }, () => undefined)
