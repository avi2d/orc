import { expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { decodeAdapterResponse } from "../../../packages/run/src/shared/dispatch-contract";

const cli = join(import.meta.dir, "..", "..", "..", "packages", "cli", "src", "bin.ts");

type Panel = "tasks" | "queues" | "schedules";
type ObservedState = "stale" | "fresh";

const run = async (argv: ReadonlyArray<string>, env: Record<string, string>): Promise<string> => {
  const child = Bun.spawn([...argv], { env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  if (code !== 0) throw new Error(`${argv.join(" ")} exited ${code}: ${stderr}`);
  return stdout;
};

const withHome = async <A>(panel: Panel, body: (fixture: {
  snapshot: string;
  home: string;
  env: Record<string, string>;
  print: () => Promise<string>;
}) => Promise<A>): Promise<A> => {
  const home = await mkdtemp(join(tmpdir(), "orc-saved-panel-"));
  try {
    const bin = join(home, "bin");
    const calls = join(home, "calls");
    const snapshot = join(home, "snapshot.json");
    await mkdir(bin);
    await writeFile(calls, "");
    const forbidden = join(bin, "forbidden");
    await writeFile(forbidden, `#!/bin/sh\nprintf '%s\\n' "$0" >> '${calls}'\nexit 1\n`);
    await chmod(forbidden, 0o700);
    const gh = join(bin, "gh");
    await writeFile(gh, `#!/bin/sh\nexec '${forbidden}' gh\n`);
    await chmod(gh, 0o700);
    const env = {
      HOME: home,
      PATH: `${bin}:${process.env["PATH"] ?? ""}`,
      ORC_DASH_CONFIG: join(home, "absent.json"),
      ORC_DASH_TASKS_SNAPSHOT: snapshot,
      ORC_DASH_CI_SNAPSHOT: snapshot,
      ORC_DASH_SCHEDULES_SNAPSHOT: snapshot,
      ORC_DASH_TASKS: forbidden,
      ORC_DASH_RUNNERS: forbidden,
      ORC_DASH_ACTIONS_REPO: "example/panel-fixture",
    };
    const print = () => run(["bun", cli, "panel", panel, "--print", "--width", "240", "--height", "40"], env);
    const result = await body({ snapshot, home, env, print });
    expect(await Bun.file(calls).text()).toBe("");
    return result;
  } finally {
    await rm(home, { recursive: true, force: true });
  }
};

const observed = async (path: string, kind: string, reading: { status: ObservedState; observedAt: number; value: unknown } | { status: "unknown"; reason: string }) => {
  const observation = { schema: "orc.observation.v1", kind, objectId: "fixture", reading };
  await Effect.runPromise(decodeAdapterResponse(JSON.stringify({ schema: "orc.adapter.response.v1", observations: [observation], results: [] })));
  await Bun.write(path, JSON.stringify(observation));
};

test("tasks does not treat a missing report as empty or execute the old report command", () => withHome("tasks", async ({ snapshot, print }) => {
  const unknown = await print();
  expect(unknown).toContain("tasks: snapshot is not");
  expect(unknown).not.toContain("no task today");

  const writeTasks = (generatedAt: string, project: string) => Bun.write(snapshot, JSON.stringify({
    schemaVersion: 1, generatedAt, orchestrator: { name: "fixture", version: "1" }, tasks: [], overhead: [], schedules: [], projects: [project],
  }));
  await writeTasks("2020-01-01T00:00:00Z", "old-project");
  const stale = await print();
  expect(stale).toContain("is stale");
  expect(stale).toContain("old-project");

  await writeTasks(new Date().toISOString(), "new-project");
  const fresh = await print();
  expect(fresh).toContain("new-project");
  expect(fresh).not.toContain("old-project");
  expect(fresh).not.toContain("is stale");
}), 60_000);

test("queues does not poll GitHub or display an unknown CI snapshot as no queued runs", () => withHome("queues", async ({ snapshot, print }) => {
  await observed(snapshot, "ci-runs", { status: "unknown", reason: "CI producer unavailable" });
  const unknown = await print();
  expect(unknown).toContain("CI producer unavailable");
  expect(unknown).not.toContain("none queued");

  const writeCi = (status: ObservedState, displayTitle: string) => observed(snapshot, "ci-runs", {
    status, observedAt: Date.now(),
    value: {
      repos: ["example/panel-fixture"], failures: [],
      runs: [{
        repo: "example/panel-fixture", workflow: "Checks", id: 41, status: "running", displayTitle,
        createdAt: "2020-01-01T00:00:00Z", updatedAt: "2020-01-01T00:00:00Z",
      }],
    },
  });
  await writeCi("stale", "old observation");
  const stale = await print();
  expect(stale).toContain("CI snapshot is stale");
  expect(stale).toContain("Checks · old observation");

  await writeCi("fresh", "new observation");
  const fresh = await print();
  expect(fresh).toContain("Checks · new observation");
  expect(fresh).not.toContain("old observation");
  expect(fresh).not.toContain("CI snapshot is stale");
}), 60_000);

test("schedules does not show a dirty workflow, a disabled workflow, or an absent revision as current", () => withHome("schedules", async ({ home, env, snapshot, print }) => {
  const workflows = join(home, ".github", "workflows");
  const git = (...args: ReadonlyArray<string>) => run(["git", "-C", home, ...args], env);
  const yaml = (name: string) => `name: ${name}\non:\n  schedule:\n    - cron: '0 4 * * *'\n`;
  await mkdir(workflows, { recursive: true });
  await git("init", "-q");
  await git("config", "user.name", "Fixture");
  await git("config", "user.email", "fixture@example.org");
  await Bun.write(join(workflows, "enabled.yml"), yaml("committed-workflow"));
  await Bun.write(join(workflows, "disabled.yml"), yaml("disabled-workflow"));
  await git("add", ".github");
  await git("-c", "commit.gpgsign=false", "commit", "-qm", "Workflow fixtures");
  const sha = (await git("rev-parse", "HEAD")).trim();
  await Bun.write(join(workflows, "enabled.yml"), yaml("dirty-workflow"));

  const writeSchedules = (status: ObservedState, revision: string) => observed(snapshot, "workflow-schedules", {
    status, observedAt: Date.now(),
    value: [{ repo: "example/panel-fixture", workflows: {
      source: "checkout", checkout: home, sha: revision,
      workflows: [
        { path: ".github/workflows/enabled.yml", state: "active" },
        { path: ".github/workflows/disabled.yml", state: "disabled" },
      ],
    } }],
  });
  await writeSchedules("stale", sha);
  const stale = await print();
  expect(stale).toContain("committed-workflow");
  expect(stale).toContain("Workflow schedule snapshot is stale");
  expect(stale).not.toContain("dirty-workflow");
  expect(stale).not.toContain("disabled-workflow");

  await writeSchedules("fresh", "0".repeat(40));
  const unknown = await print();
  expect(unknown).toContain("schedules of panel-fixture not read");
  expect(unknown).not.toContain("committed-workflow");
  expect(unknown).not.toContain("nothing scheduled");

  await observed(snapshot, "workflow-schedules", {
    status: "fresh", observedAt: Date.now(),
    value: [{ repo: "example/panel-fixture", workflows: {
      source: "snapshot", sha,
      workflows: [{ path: ".github/workflows/enabled.yml", state: "active", yaml: yaml("saved-workflow") }],
    } }],
  });
  const fresh = await print();
  expect(fresh).toContain("saved-workflow");
  expect(fresh).not.toContain("committed-workflow");
  expect(fresh).not.toContain("snapshot is stale");
}), 60_000);
