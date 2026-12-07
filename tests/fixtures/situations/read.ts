import { BunServices } from "@effect/platform-bun"
import { Effect } from "effect"
import { join } from "node:path"
import { inventoryProject, seedAgentsInventory } from "./agents-inventory"
import { archiveProject, seedBoardInventory } from "./board-inventory"
import { changesReplies, seedChanges } from "./changes"
import { seedEscalation } from "./decider-escalated"
import { fixtureEnv } from "./home"
import { seedInboxDecision, seedInboxQuestions } from "./inbox"
import { isTaskSituationId, situations, type SituationId, type Stage } from "./manifest"
import { orcReadRoutes, type Route, type SavedReply } from "./routes"
import { seedReviewerWait } from "./reviewer-wait"
import { seedRunDeath } from "./run-died"
import { writeConfig } from "./seed-config"
import { dispatchMachines, seedSettingsWaits } from "./settings"
import { seedLateAnswer } from "./thread-late"
import { seedHeldTask } from "./task-held"
import { seedUpdateFailure } from "./update-failed"

const seeds = {
  "agents-changes": seedChanges,
  "agents-inventory": seedAgentsInventory,
  "inbox-questions": seedInboxQuestions,
  "inbox-decision": seedInboxDecision,
  "board-inventory": seedBoardInventory,
  "run-died": seedRunDeath,
  "run-died-unknown": (home: string, stage: Stage) => seedRunDeath(home, stage, "run-died-unknown"),
  "reviewer-wait": seedReviewerWait,
  "thread-answered": (home: string, stage: Stage) => seedEscalation(home, stage, "thread-answered"),
  "thread-late": seedLateAnswer,
  "task-held": seedHeldTask,
  "update-failed": seedUpdateFailure,
  "decider-escalated": seedEscalation
}

const orc = join(import.meta.dir, "../../../packages/run/src/bin.ts")

const clock = join(import.meta.dir, "read-clock.ts")

const read = async (home: string, id: SituationId, route: Route): Promise<SavedReply> => {
  const child = Bun.spawn([process.execPath, "--no-env-file", "--preload", clock, orc, ...route.args], {
    cwd: home, env: { ...fixtureEnv(home), ORC_FIXTURE_SITUATION: id }, stdin: "ignore", stdout: "pipe", stderr: "pipe"
  })
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
  if (code !== 0) throw new Error("Fixture read failed: " + route.args.join(" ") + "\n" + stderr.trim())
  return { ...route, reply: { code, stdout, stderr } }
}

const extraProjects = (id: SituationId, stage: Stage): readonly string[] => {
  if (id === "board-inventory") return [archiveProject]
  return id === "agents-inventory" && stage === "after" ? [inventoryProject] : []
}

export const readFixture = async (home: string, id: SituationId, stage: Stage): Promise<ReadonlyArray<SavedReply>> => {
  const orcHome = fixtureEnv(home)["ORC_HOME"] ?? ""
  const inputs = await Effect.runPromise(Effect.gen(function*() {
    yield* writeConfig(home, orcHome, id === "settings-dispatch" ? dispatchMachines(stage) : undefined, extraProjects(id, stage))
    if (isTaskSituationId(id)) return yield* seeds[id](orcHome, stage)
    if (id === "settings-waits") return { tasks: yield* seedSettingsWaits(orcHome, stage), runs: [] }
    const situation = situations[id]
    const seed = "seed" in situation ? situation.seed : null
    return seed === null ? { tasks: [], runs: [] } : yield* seeds[seed.situation](orcHome, seed.stage)

  }).pipe(Effect.provide(BunServices.layer)))
  const replies = await Promise.all(orcReadRoutes(inputs.tasks, inputs.runs).map((route) => read(home, id, route)))
  return id === "agents-changes" ? [...replies, ...changesReplies] : replies
}
