import { BunServices } from "@effect/platform-bun";
import { Effect } from "effect";
import { addTask, claimTask, closeStartedTask, findTask, writeTaken } from "../../packages/run/src/entities/backlog/index";

export const run = <A, E>(effect: Effect.Effect<A, E, BunServices.BunServices>): Promise<A> =>
  Effect.runPromise(effect.pipe(Effect.provide(BunServices.layer)));

export const spec = { title: "Fix the login page", project: "orc", kind: "ship" as const, internal: false, machine: null, parent: null, split: null, dependsOn: [], priority: 0 as const, created: "2026-10-27T10:00:00.000Z", body: "# Fix the login page\n" };
export const pr = "https://github.com/acme/orc/pull/7";
export const claim = { beat: "beat-1", machine: "worker", account: "main", takenAt: "2026-10-27T10:01:00.000Z" };

export const closeWithPr = async (root: string): Promise<void> => {
  await run(addTask(root, spec));
  await run(claimTask(root, "orc-1"));
  const task = await run(findTask(root, "orc-1"));
  await run(writeTaken(root, { ...task, state: { kind: "started", claim, started: { at: "2026-10-27T10:02:00.000Z", log: "/tmp/task.log" } } }));
  await run(closeStartedTask(root, "orc-1", "done", "", { pr, report: null }, "2026-10-27T11:00:00.000Z"));
};
