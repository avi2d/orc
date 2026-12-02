import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { TestConsole } from "effect/testing";
import { dashboardSources, printedDashboard, recordedAnswer, tasksCommand } from "../../lib/dashboard-sources";
import { isTasksRead, lateRead, startOrderProbe, startedBesideOthers } from "../../lib/late-quota-tasks";
import { recordedQuota } from "../../lib/quota-read";

const readsBesideOthers = async (config?: string): Promise<boolean> => {
  const probe = startOrderProbe();
  const sources = dashboardSources({
    env: { ORC_DASH_TASKS: tasksCommand },
    ...(config === undefined ? {} : { config }),
    run: (command) =>
      isTasksRead(command.argv, tasksCommand)
        ? lateRead("tasks", Effect.sync(() => recordedAnswer(command)), probe)
        : Effect.sync(() => recordedAnswer(command)),
    quota: lateRead("quota", recordedQuota, probe),
  });
  await Effect.runPromise(printedDashboard({ width: 84, height: 30, color: false }, sources).pipe(Effect.provide(TestConsole.layer)));
  return startedBesideOthers(probe.events);
};

// Host load makes elapsed-time thresholds unreliable for checking concurrency.
describe("the dashboard --print frame", () => {
  test("reads the session quota beside the tasks report", async () => {
    expect(await readsBesideOthers()).toBe(true);
  }, 15_000);
});

describe("the dashboard --print frame without session-quota", () => {
  test("reads the session quota beside the tasks report", async () => {
    expect(await readsBesideOthers(join(import.meta.dir, "..", "..", "fixtures", "config", "tasks-only.json"))).toBe(true);
  }, 15_000);
});
