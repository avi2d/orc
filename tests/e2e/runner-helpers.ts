import { bundlePath, ensureBundle } from "./bundle"
import { chmod, cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Schema } from "effect"

ensureBundle()
export const binPath = bundlePath
const pueueFixtures = new URL("../fixtures/runner/pueue", import.meta.url).pathname

export const startWaitMillis = 10_000
export const runnerTimeout = 60_000

export interface Fixture {
  readonly dir: string
  readonly home: string
  readonly checkout: string
  readonly pueue: string
  readonly env: Record<string, string>
}

export interface OrcResult {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

const fakePueue = [
  "#!/bin/sh",
  "case \" $* \" in *\" orc-alerts-\"*)",
  "  printf '%s\\n' \"$@\" > \"$PUEUE_STATE/alerts-$1-args\";",
  "  if [ -f \"$PUEUE_STATE/fail-alerts\" ]; then echo \"fake pueue refuses the alert stream\" >&2; exit 1; fi;",
  "  if [ \"$1\" = \"add\" ]; then echo 900; else echo \"Group $3 created\"; fi; exit 0 ;;",
  "esac",
  "case \"$1\" in",
  "  status) cat \"$PUEUE_STATE/status.json\" ;;",
  "  group)",
  "    if [ \"$2\" = \"add\" ]; then printf '%s\\n' \"$@\" > \"$PUEUE_STATE/group-add-args.tmp\"; mv \"$PUEUE_STATE/group-add-args.tmp\" \"$PUEUE_STATE/group-add-args\";",
  "      if [ -f \"$PUEUE_STATE/fail-add\" ]; then echo \"fake pueue cannot add groups\" >&2; exit 1; fi;",
  "      while ! mkdir \"$PUEUE_STATE/group-lock\" 2>/dev/null; do [ -d \"$PUEUE_STATE\" ] || exit 1; sleep 0.05; done;",
  "      if [ -f \"$PUEUE_STATE/groups.json\" ]; then groups=$(cat \"$PUEUE_STATE/groups.json\");",
  "      else groups='{\"default\":{\"status\":\"Running\",\"parallel_tasks\":1},\"orc\":{\"status\":\"Running\",\"parallel_tasks\":1}}'; fi;",
  "      case \"$groups\" in *\"\\\"$3\\\"\":*) echo \"Group \\\"$3\\\" already exists\" >&2; rmdir \"$PUEUE_STATE/group-lock\"; exit 1 ;; esac;",
  "      stripped=$(printf '%s' \"$groups\" | sed 's/}$//'); printf '%s,\"%s\":{\"status\":\"Running\",\"parallel_tasks\":1}}' \"$stripped\" \"$3\" > \"$PUEUE_STATE/groups.json.tmp\"; mv \"$PUEUE_STATE/groups.json.tmp\" \"$PUEUE_STATE/groups.json\";",
  "      rmdir \"$PUEUE_STATE/group-lock\";",
  "      if [ -f \"$PUEUE_STATE/race-add\" ]; then echo \"Group \\\"$3\\\" already exists\" >&2; exit 1; fi;",
  "      echo \"Group $3 created\";",
  "    elif [ \"$2\" = \"--json\" ]; then",
  "      if [ -f \"$PUEUE_STATE/group-gate\" ]; then printf '%s\\n' \"$$\" >> \"$PUEUE_STATE/group-reads\"; while [ -f \"$PUEUE_STATE/group-gate\" ]; do sleep 0.05; done; fi;",
  "      if [ -f \"$PUEUE_STATE/groups.json\" ]; then cat \"$PUEUE_STATE/groups.json\";",
  "      else printf '%s' '{\"default\":{\"status\":\"Running\",\"parallel_tasks\":1},\"orc\":{\"status\":\"Running\",\"parallel_tasks\":1}}'; fi;",
  "    else echo \"fake pueue has no group $2\" >&2; exit 2; fi ;;",
  "  add)",
  "    shift; : > \"$PUEUE_STATE/add-args.tmp\"; label=\"\"; group=\"\";",
  "    while [ \"$#\" -gt 0 ]; do case \"$1\" in",
  "      --) printf '%s\\n' \"$1\" >> \"$PUEUE_STATE/add-args.tmp\"; shift; while [ \"$#\" -gt 0 ]; do printf '%s\\n' \"$1\" >> \"$PUEUE_STATE/add-args.tmp\"; shift; done; break ;;",
  "      -w|--working-directory|-g|--group|-l|--label|-d|--delay|-a|--after|-o|--priority) flag=\"$1\"; printf '%s\\n' \"$1\" >> \"$PUEUE_STATE/add-args.tmp\"; shift; if [ \"$#\" -eq 0 ]; then echo \"fake pueue refuses add option without value\" >&2; exit 2; fi; case \"$1\" in -*) echo \"fake pueue refuses add option without value\" >&2; exit 2 ;; esac; case \"$flag\" in -g|--group) group=\"$1\" ;; -l|--label) label=\"$1\" ;; esac; printf '%s\\n' \"$1\" >> \"$PUEUE_STATE/add-args.tmp\"; shift ;;",
  "      -e|--escape|-i|--immediate|--follow|-s|--stashed|-p|--print-task-id) printf '%s\\n' \"$1\" >> \"$PUEUE_STATE/add-args.tmp\"; shift ;;",
  "      -*) echo \"fake pueue refuses add option $1\" >&2; exit 2 ;;",
  "      *) while [ \"$#\" -gt 0 ]; do printf '%s\\n' \"$1\" >> \"$PUEUE_STATE/add-args.tmp\"; shift; done; break ;;",
  "    esac; done;",
  "    if [ -f \"$PUEUE_STATE/groups.json\" ]; then groups=$(cat \"$PUEUE_STATE/groups.json\");",
  "    else groups='{\"default\":{\"status\":\"Running\",\"parallel_tasks\":1},\"orc\":{\"status\":\"Running\",\"parallel_tasks\":1}}'; fi;",
  "    case \"$groups\" in *\"\\\"$group\\\"\":*) ;; *) echo \"fake pueue has no group $group\" >&2; exit 2 ;; esac;",
  "    while ! mkdir \"$PUEUE_STATE/group-lock\" 2>/dev/null; do [ -d \"$PUEUE_STATE\" ] || exit 1; sleep 0.05; done;",
  "    if [ -f \"$PUEUE_STATE/added-tasks\" ]; then n=$(wc -l < \"$PUEUE_STATE/added-tasks\"); else n=0; fi;",
  "    id=$((77 + n)); printf '%s %s %s\\n' \"$label\" \"$group\" \"$id\" >> \"$PUEUE_STATE/added-tasks\"; if [ ! -f \"$PUEUE_STATE/fail-spawn\" ]; then : > \"$PUEUE_STATE/live-$id\"; fi;",
  "    mv \"$PUEUE_STATE/add-args.tmp\" \"$PUEUE_STATE/add-args\";",
  "    printf '%s' \"$ORC_HOME\" > \"$PUEUE_STATE/add-env.tmp\"; mv \"$PUEUE_STATE/add-env.tmp\" \"$PUEUE_STATE/add-env\";",
  "    rmdir \"$PUEUE_STATE/group-lock\"; echo \"$id\" ;;",
  "  wait)",
  "    printf '%s\\n' \"$2\" >> \"$PUEUE_STATE/wait-calls\"; if [ -f \"$PUEUE_STATE/wait-fails\" ]; then exit 1; fi; id=\"$2\"; while [ -f \"$PUEUE_STATE/live-$id\" ]; do sleep 0.05; done ;;",
  "  parallel)",
  "    printf '%s\\n' \"$@\" >> \"$PUEUE_STATE/parallel-calls\" ;;",
  "  kill)",
  "    id=\"$2\"; rm -f \"$PUEUE_STATE/live-$id\"; echo \"Killed $id\" ;;",
  "  *) echo \"fake pueue has no $1\" >&2; exit 2 ;;",
  "esac",
  ""
].join("\n")

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

export const mainToken = "/secrets/main-token"

export const RunnerRun = Schema.Struct({ result: Schema.Struct({ run: Schema.Unknown }) })

// The copied fixture holds bare task labels, so each test home takes them as its own queueing.
const scopeFixtureLabels = async (statusFile: string, home: string): Promise<void> => {
  const status: unknown = JSON.parse(await readFile(statusFile, "utf8"))
  if (!isRecord(status) || !isRecord(status.tasks)) {
    throw new Error("the pueue fixture holds no task list")
  }
  const scoped: Record<string, unknown> = {}
  for (const [id, task] of Object.entries(status.tasks)) {
    scoped[id] = isRecord(task) && task.group === "orc" && typeof task.label === "string" && /^task-\d+$/.test(task.label)
      ? { ...task, label: home + " " + task.label }
      : task
  }
  await writeFile(statusFile, JSON.stringify({ ...status, tasks: scoped }))
}

export const withFixture = async (body: (fixture: Fixture) => Promise<void>): Promise<void> => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "orc-runner-e2e-")))
  try {
    const bin = join(dir, "bin")
    const pueue = join(dir, "pueue")
    const home = join(dir, "home")
    const checkout = join(dir, "linux-orc")
    await mkdir(bin)
    await mkdir(join(home, "backlog"), { recursive: true })
    await mkdir(checkout)
    await cp(pueueFixtures, pueue, { recursive: true })
    await scopeFixtureLabels(join(pueue, "status.json"), home)
    await writeFile(join(bin, "pueue"), fakePueue)
    await chmod(join(bin, "pueue"), 0o755)
    await writeFile(join(bin, "orc-dash"), "#!/bin/sh\nexit 0\n")
    await chmod(join(bin, "orc-dash"), 0o755)
    await writeFile(join(dir, "task.md"), "# Do the thing\n\nWith a body that holds 'quotes' and $dollars.\n")
    await writeFile(join(home, "backlog", "projects.json"), JSON.stringify({ projects: [{ name: "orc", checkouts: { linux: checkout } }] }))
    await body({ dir, home, checkout, pueue, env: { ORC_HOME: home, PUEUE_STATE: pueue, PATH: bin + ":" + (process.env.PATH ?? "") } })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export const runnerStartEnv = async (fixture: Fixture, home = fixture.home): Promise<Record<string, string>> => {
  await mkdir(join(home, "backlog", "taken"), { recursive: true })
  const taskFile = join(home, "backlog", "taken", "task-9.md")
  await writeFile(taskFile, ["---", "id: 'task-9'", "title: 'Do the thing'", "project: 'orc'", "machine: null", "depends_on: []", "beat: 'beat-1'", "taken_for: 'linux'", "account: 'main'", "taken_at: '2026-10-27T10:01:00.000Z'", "created: '2026-10-27T10:00:00.000Z'", "---", "# Do the thing", ""].join("\n"))
  return {
    ORC_HOME: home,
    ORC_TASK_ID: "task-9",
    ORC_TASK_FILE: taskFile,
    ORC_TASK_CHECKOUT: fixture.checkout,
    ORC_TASK_PROVIDER: "acme",
    ORC_TASK_TOKEN_FILE: mainToken
  }
}

export const runOrc = async (
  fixture: Fixture,
  args: ReadonlyArray<string>,
  env: Record<string, string> = {},
  stdin: string | null = null
): Promise<OrcResult> => {
  const proc = Bun.spawn([process.execPath, binPath, ...args], {
    stdin: stdin === null ? "ignore" : new TextEncoder().encode(stdin),
    stdout: "pipe",
    stderr: "pipe",
    cwd: fixture.dir,
    env: { ...process.env, ...fixture.env, ...env }
  })
  const [stdout, stderr, exitCode] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  return { exitCode, stdout, stderr }
}

export const orcOk = async (fixture: Fixture, args: ReadonlyArray<string>, env: Record<string, string> = {}): Promise<string> => {
  const result = await runOrc(fixture, args, env)
  if (result.exitCode !== 0) {
    throw new Error("orc " + args.join(" ") + " exited " + result.exitCode + ": " + result.stderr)
  }
  return result.stdout
}

export const fakeQuota = async (fixture: Fixture): Promise<void> => {
  const status = { schema: "orc.quota.v1", accounts: [{ name: "main", remainingPercent: 80 }] }
  await writeFile(join(fixture.dir, "bin", "orc-quota"), "#!/bin/sh\ncat <<'J'\n" + JSON.stringify(status) + "\nJ\n")
  await chmod(join(fixture.dir, "bin", "orc-quota"), 0o755)
}

export const queuedArgs = async (fixture: Fixture): Promise<ReadonlyArray<string> | null> => {
  const deadline = Date.now() + startWaitMillis
  while (Date.now() < deadline) {
    const text = await readFile(join(fixture.pueue, "add-args"), "utf8").catch(() => null)
    if (text !== null) {
      return text.split("\n").slice(0, -1)
    }
    await Bun.sleep(20)
  }
  return null
}

export const queuedEnv = async (fixture: Fixture): Promise<string | null> => {
  const deadline = Date.now() + startWaitMillis
  while (Date.now() < deadline) {
    const text = await readFile(join(fixture.pueue, "add-env"), "utf8").catch(() => null)
    if (text !== null) {
      return text
    }
    await Bun.sleep(20)
  }
  return null
}

export const orcThere = (home: string): ReadonlyArray<string> => ["sh", "-c", "ORC_HOME='" + home + "' exec \"$0\" '" + binPath + "' \"$@\"", process.execPath]

export const writeOneMachineDispatch = async (fixture: Fixture): Promise<void> => {
  await writeFile(join(fixture.home, "backlog", "dispatch.json"), JSON.stringify({
    machines: [{ name: "linux", slots: 1, start: ["true"] }],
    quota: { provider: "acme", command: ["orc-quota"], accounts: [{ name: "main", kind: "none" }], floorPercent: 15 }
  }))
}

export const resultJson = async (fixture: Fixture, task: string, through: ReadonlyArray<string> = []): Promise<unknown> =>
  JSON.parse(await orcOk(fixture, ["runner", "result", task, "--json", ...through]))

export const writeTwoHomeDispatches = async (homeA: string, homeB: string, machineThroughFar: ReadonlyArray<string>): Promise<void> => {
  for (const home of [homeA, homeB]) {
    await writeFile(join(home, "backlog", "dispatch.json"), JSON.stringify({
      machines: [{ name: "linux", slots: 1, start: machineThroughFar }],
      quota: { provider: "acme", command: ["orc-quota"], accounts: [{ name: "main", tokenFile: mainToken }], floorPercent: 15 }
    }))
  }
}

export const waitForAddedTasks = async (fixture: Fixture, wanted: ReadonlyArray<string>): Promise<ReadonlyArray<string>> => {
  const deadline = Date.now() + startWaitMillis
  let added: ReadonlyArray<string> = []
  while (Date.now() < deadline) {
    added = (await readFile(join(fixture.pueue, "added-tasks"), "utf8").catch(() => "")).split("\n").slice(0, -1)
    if (wanted.every((label) => added.some((line) => line.startsWith(label + " ")))) {
      break
    }
    await Bun.sleep(20)
  }
  return added
}
