import { expect, test } from "bun:test"
import { buildCards } from "../../../packages/herdr-app/src/agents"
import { agentDecisions } from "../../../packages/herdr-app/src/agent-decisions"
import { laneFor } from "../../../packages/herdr-app/src/board"
import { backlog, type Guard, runs } from "../../../packages/herdr-app/src/guard"
import { attention } from "../../../packages/herdr-app/src/guard-attention"
import { boardBacklog } from "../../../packages/herdr-app/src/guard-board"
import { show } from "../../../packages/herdr-app/src/guard-show"
import { holdsOnTasks, inboxItems, waitsOnLabel } from "../../../packages/herdr-app/src/inbox"
import { taskDetails, thread } from "../../../packages/herdr-app/src/task-guard"
import { withFixtureHome } from "../../fixtures/situations/home"
import { situations, stages } from "../../fixtures/situations/manifest"
import { readFixture } from "../../fixtures/situations/read"
import { type SavedReply, savedReply } from "../../fixtures/situations/routes"

const decoded = <A>(reads: ReadonlyArray<SavedReply>, guard: Guard<A>, ...args: ReadonlyArray<string>): A => {
  const reply = savedReply(reads, "orc", args)
  expect(reply.code).toBe(0)
  const raw: unknown = JSON.parse(reply.stdout)
  const checked = guard(raw, args.join(" "))
  if (checked.kind !== "ok") throw new Error(checked.reason)
  return checked.value
}

const boardData = (reads: ReadonlyArray<SavedReply>) => {
  const tasks = decoded(reads, taskDetails, "backlog", "--json")
  const queue = decoded(reads, attention, "attention", "--json")
  const inbox = inboxItems(tasks, queue.items)
  const local = decoded(reads, runs, "runs", "--json", "--local")
  const listed = decoded(reads, backlog, "backlog", "--json")
  const cards = buildCards(local, listed, inbox, holdsOnTasks(tasks))
  return { tasks, queue, inbox, cards }
}

test("run-died does not age its seven-minute-old Inbox event to the capture date", () => withFixtureHome(async (home) => {
  const { queue } = boardData(await readFixture(home, "run-died", "after"))
  expect(queue.items.map((item) => item.overdueSeconds)).toEqual([420])
}), 20_000)

for (const stage of stages) {
  test(`inbox-questions ${stage} does not lose owner questions or put newer questions first`, () => withFixtureHome(async (home) => {
    const { inbox, queue } = boardData(await readFixture(home, "inbox-questions", stage))
    const { openQuestions } = situations["inbox-questions"].expected[stage]
    expect(inbox).toHaveLength(openQuestions)
    expect(inbox.map(({ task }) => task)).toEqual(
      Array.from({ length: openQuestions }, (_, index) => "garden-" + (openQuestions - index))
    )
    expect(inbox.every(({ action }) => action.kind === "answer" && action.target.kind === "question")).toBe(true)
    expect(queue.items.filter(({ owner }) => owner === "user")).toHaveLength(openQuestions)
    expect(inbox.at(-2)?.ask.question).toBe("Where should the tulips go?")
    expect(inbox.at(-1)?.ask.question).toBe("Where should the roses go?")
  }), 20_000)

  test(`inbox-decision ${stage} does not lose the agent answer or leave it waiting on the owner`, () => withFixtureHome(async (home) => {
    const { inbox, queue, tasks } = boardData(await readFixture(home, "inbox-decision", stage))
    const decisions = agentDecisions(tasks, queue.decided)
    expect(decisions).toHaveLength(situations["inbox-decision"].expected[stage].agentDecisions)
    expect(decisions.map(({ answer }) => [answer.decider, answer.words])).toEqual([["agent", "Use the greenhouse"]])
    expect(inbox).toHaveLength(0)
  }), 20_000)

  test(`run-died ${stage} does not unlink its run, put a live run in Inbox, or lose the death event`, () => withFixtureHome(async (home) => {
    const reads = await readFixture(home, "run-died", stage)
    const { run, task, expected } = situations["run-died"]
    const shown = decoded(reads, show, "show", run, "--json")
    expect(shown.steps.at(-1)?.status).toBe(expected[stage].runStatus)
    const { inbox, cards } = boardData(reads)
    expect(cards.find((card) => card.runId === run)?.id).toBe(task)
    if (stage === "before") expect(cards.filter((card) => card.id === task)).toHaveLength(1)
    expect(inbox.map((item) => [item.task, item.kind])).toEqual(expected[stage].deathReported ? [[task, "event"]] : [])
  }), 20_000)

  test(`thread-late ${stage} does not unlink its run, report delivery, or restart a stopped run`, () => withFixtureHome(async (home) => {
    const reads = await readFixture(home, "thread-late", stage)
    const situation = situations["thread-late"]
    const history = decoded(reads, thread, "backlog", "thread", situation.task, "--json")
    const { cards } = boardData(reads)
    const runCard = cards.find((candidate) => candidate.runId === situation.run)
    expect(runCard?.id).toBe(situation.task)
    expect(runCard?.standing.status).toBe("Failed")
    expect(history.entries.map(({ kind }) => kind)).toEqual([...situation.expected[stage].threadEntries])
    if (stage === "after") {
      const { ended } = decoded(reads, show, "show", situation.run, "--json")
      const answered = history.entries.find(({ kind }) => kind === "answer")?.at
      expect(Date.parse(answered ?? "")).toBeGreaterThan(Date.parse(ended ?? ""))
    }
  }), 20_000)

  test(`task-held ${stage} does not ask for an answer while a prerequisite is open`, () => withFixtureHome(async (home) => {
    const { tasks, inbox } = boardData(await readFixture(home, "task-held", stage))
    const { task, expected } = situations["task-held"]
    const dependencies = holdsOnTasks(tasks).get(task)
    const { waitsOn } = expected[stage]
    expect(dependencies === undefined ? null : waitsOnLabel(dependencies)).toBe(waitsOn === null ? null : "Waits on " + waitsOn)
    expect(inbox).toHaveLength(0)
  }), 20_000)

  test(`update-failed ${stage} does not retain a machine event after recovery`, () => withFixtureHome(async (home) => {
    const { inbox, tasks, queue } = boardData(await readFixture(home, "update-failed", stage))
    const { updateFailure } = situations["update-failed"].expected[stage]
    expect(tasks).toHaveLength(0)
    expect(inbox.map(({ kind }) => kind)).toEqual(updateFailure === null ? [] : ["event"])
    if (updateFailure !== null) expect(queue.items[0]?.text).toContain(updateFailure)
  }), 20_000)

  test(`board-inventory ${stage} does not drop a task or put one in another lane or project`, () => withFixtureHome(async (home) => {
    const reads = await readFixture(home, "board-inventory", stage)
    const { inbox } = boardData(reads)
    const awaiting = new Set(inbox.map((item) => item.task))
    const { tasks } = decoded(reads, boardBacklog, "backlog", "--json")
    const byId = (a: readonly string[], b: readonly string[]) => (a[0] ?? "").localeCompare(b[0] ?? "")
    expect(tasks.map((task) => [task.id, task.project, laneFor(task, awaiting)]).sort(byId)).toEqual(
      situations["board-inventory"].expected[stage].board.map((entry) => [...entry]).sort(byId))
  }), 20_000)

  test(`decider-escalated ${stage} does not unlink its run or show a decider-owned question in the owner queue`, () => withFixtureHome(async (home) => {
    const { inbox, queue, cards } = boardData(await readFixture(home, "decider-escalated", stage))
    const { run, task, expected } = situations["decider-escalated"]
    expect(cards.find((card) => card.runId === run)?.id).toBe(task)
    const { questionOwner, recommendation } = expected[stage]
    expect(queue.items.find((item) => item.task === task)?.owner).toBe(questionOwner)
    expect(inbox.map((item) => [item.kind, item.recommendation])).toEqual(questionOwner === "user" ? [["decision", recommendation]] : [])
  }), 20_000)
}
