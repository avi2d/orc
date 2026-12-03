import { expect, test } from "bun:test"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Effect, FileSystem } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { addTask, backlogPaths, claimTask, closeStartedTask, findTask, writeTaken } from "../../../packages/run/src/entities/backlog/index"
import { runBeat } from "../../../packages/run/src/widgets/beat/beat"
import { quietSources } from "../../lib/beat-sources"
import { claim, config, quotaReply, run, spec, startTaskOne, withBacklog } from "../../lib/dispatch-beat"

const cases = [
  ["does not start on spillover when the primary slot frees after the first claim", false],
  ["does not start on the primary when a rival fills it before the replacement claim is checked", true]
] as const

test.each(cases)("%s", async (_name, rival) => {
  await withBacklog(async (root) => {
    const paths = backlogPaths(root)
    await startTaskOne(root, ["true"], { dependsOn: [] })
    await writeFile(paths.logFile("orc-1"), "still running")
    const launch = join(root, "launch")
    const start = ["sh", "-c", 'printf "%s|%s\\n" "$ORC_TASK_MACHINE" "$ORC_TASK_CHECKOUT" > "$1"', "start", launch]
    await writeFile(paths.dispatchConfig, JSON.stringify({
      machines: [{ name: "linux", slots: 2, priority: 2, start }, { name: "mac", slots: 1, priority: 1, start }],
      quota: { ...config.quota, command: ["printf", "%s", quotaReply] }
    }))
    await writeFile(paths.projects, JSON.stringify({ projects: [{ name: "orc", checkouts: { mac: "/primary", linux: "/spillover" } }] }))
    const blocker = rival ? await run(addTask(root, { ...spec, priority: null })) : null
    const claims: Array<string> = []
    const report = await run(Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const real = yield* ChildProcessSpawner.ChildProcessSpawner
      const afterClaimWrite = Effect.gen(function*() {
        const task = yield* findTask(root, "orc-2")
        if (task.state.kind !== "taken" || task.state.claim === null) return
        const machine = task.state.claim.machine
        claims.push(machine)
        if (machine === "linux") {
          yield* closeStartedTask(root, "orc-1", "done", "finished", { pr: null, report: null }, spec.created)
        } else if (blocker !== null) {
          yield* claimTask(root, blocker.spec.id)
          yield* writeTaken(root, { ...blocker, state: { kind: "taken", claim } })
        }
      }).pipe(Effect.provideService(FileSystem.FileSystem, fs), Effect.orDie)
      const interleave = {
        ...fs,
        rename: (from: string, to: string) => fs.rename(from, to).pipe(
          Effect.tap(() => to === paths.taskFile("taken", "orc-2") ? afterClaimWrite : Effect.void)
        )
      } satisfies FileSystem.FileSystem
      const awaitLaunch = ChildProcessSpawner.make((command) => real.spawn(command).pipe(
        Effect.tap((handle) => ChildProcess.isStandardCommand(command) && command.options.env?.ORC_TASK_ID === "orc-2"
          ? handle.exitCode.pipe(Effect.asVoid)
          : Effect.void)
      ))
      return yield* runBeat(root, root, quietSources()).pipe(
        Effect.provideService(FileSystem.FileSystem, interleave),
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, awaitLaunch)
      )
    }))

    expect(claims).toEqual(["linux", "mac"])
    const task = await run(findTask(root, "orc-2"))
    const launches = Bun.file(launch)
    if (rival) {
      expect(report.actions).toContainEqual({ kind: "given-back", task: "orc-2", machine: "mac" })
      expect(task.state).toEqual({ kind: "new" })
      expect(await launches.exists()).toBe(false)
    } else {
      expect(report.actions).toContainEqual(expect.objectContaining({ kind: "started", task: "orc-2", machine: "mac" }))
      expect(task.state).toMatchObject({ kind: "started", claim: { machine: "mac" } })
      expect(await launches.text()).toBe("mac|/primary\n")
    }
  })
})
