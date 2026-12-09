import { expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BunServices } from "@effect/platform-bun"
import type { ReviewResultV1 } from "@avi2dg/orc-schema"
import { Effect } from "effect"
import { openExecutor, reserveAttempt } from "../../packages/run/src/entities/executor/index"
import { serveReview, type ProtectedReview } from "../../packages/run/src/entities/review-adapter/index"
import type { AdapterRequestV1 } from "../../packages/run/src/shared/dispatch-contract/index"

type Request = typeof AdapterRequestV1.Type

const run = <A, E>(effect: Effect.Effect<A, E, BunServices.BunServices>): Promise<A> =>
  Effect.runPromise(effect.pipe(Effect.provide(BunServices.layer)))

const git = (repo: string, ...args: Array<string>): string => {
  const result = Bun.spawnSync(["git", "-C", repo, ...args], {
    env: {
      PATH: Bun.env.PATH ?? "", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Fixture", GIT_AUTHOR_EMAIL: "fixture@example.invalid",
      GIT_COMMITTER_NAME: "Fixture", GIT_COMMITTER_EMAIL: "fixture@example.invalid"
    }
  })
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  return result.stdout.toString().trim()
}

const commit = (repo: string, message: string): string => {
  git(repo, "add", "-A")
  git(repo, "commit", "-qm", message)
  return git(repo, "rev-parse", "HEAD")
}

const configureQuota = (dir: string, percentLeft: number) => {
  const observedAt = new Date().toISOString()
  const validUntil = new Date(Date.now() + 60_000).toISOString()
  return Bun.write(join(dir, "snapshot.json"), JSON.stringify({
    version: "subquo.v1", writtenAt: observedAt, accounts: [
      { id: "writer", provider: "acme", observation: { status: "unavailable", code: "rate_limited" } },
      { id: "review-team", provider: "acme", observation: {
        status: "fresh", source: "provider", observedAt, validUntil,
        windows: [{ id: "weekly", scope: "all", percentLeft, resetsAt: validUntil }]
      } }
    ]
  }))
}

const writeTools = async (dir: string): Promise<void> => {
  await writeFile(join(dir, "subquo"), [
    "#!/bin/sh", 'printf "%s\\n" "$*" >> "${0%/*}/quota.calls"',
    '[ "$#" -eq 2 ] && [ "$1" = read ] && [ "$2" = --json ] || exit 9',
    'exec cat "${0%/*}/snapshot.json"'
  ].join("\n"), { mode: 0o755 })
  await writeFile(join(dir, "nono"), [
    "#!/bin/sh", 'printf "%s\\n" "$1" "$2" "$3" "$4" "$5" >> "$FIXTURE/sandbox.calls"',
    '[ "$1" = run ] && [ "$2" = --silent ] && [ "$3" = --profile ] && [ "$4" = "$FIXTURE/review.json" ] && [ "$5" = -- ] || exit 9',
    'shift 5', 'exec "$@"'
  ].join("\n"), { mode: 0o755 })
  await writeFile(join(dir, "pi"), [
    "#!/bin/sh", 'printf "%s\\n" "$ACCOUNT" "$PWD" "$@" >> "$FIXTURE/pi.calls"',
    'cat > "$FIXTURE/prompt"',
    'if [ -n "$REVIEW_GATE" ]; then curl -fsS "$REVIEW_GATE" || exit 8; fi',
    `printf '%s\\n' '{"type":"session","id":"review","timestamp":"2026-12-01T00:00:00.000Z"}'`,
    `printf '%s\\n' '{"type":"message","message":{"role":"assistant","stopReason":"stop","content":[{"type":"text","text":"[]"}]}}' > "$FIXTURE/2026-12-01T00-00-00-000Z_review.jsonl"`
  ].join("\n"), { mode: 0o755 })
}

const request = (commands: Request["commands"]): string =>
  JSON.stringify({ schema: "orc.adapter.request.v1", queries: [], commands } satisfies Request)

const fixture = async (dir: string, gate: string, baseAhead = false) => {
  const checkout = join(dir, "checkout")
  const personal = join(dir, "personal")
  const work = join(dir, "work")
  await Promise.all([mkdir(checkout), mkdir(personal), mkdir(work), writeTools(dir)])
  git(checkout, "init", "-q", "-b", "main")
  const rules = (words: string) => Bun.write(join(checkout, ".no-mistakes.yaml"), `review:\n  path_instructions:\n    - path: "*.txt"\n      instructions: ${words}\n`)
  await rules("BASE_RULE")
  const mergeBase = commit(checkout, "base")
  const base = baseAhead
    ? git(checkout, "commit-tree", git(checkout, "rev-parse", mergeBase + "^{tree}"), "-p", mergeBase, "-m", "Advance target")
    : mergeBase
  await rules("HEAD_RULE")
  await Bun.write(join(checkout, "example.txt"), "PROPOSED_CHANGE\n")
  const head = commit(checkout, "change")
  const key = {
    schema: "orc.command-key.v1", homeId: "work", taskId: "orc-4", attemptId: "a", action: "review.run:r1"
  } as const
  const command = { kind: "execute", key, operation: "review.run", input: { reviewRequestId: "r1", review: { base, head } } } as const
  const reviewer = { slot: "review", model: "acme/reader" }
  const context: ProtectedReview = {
    checkout, logDir: dir, intent: "TRUSTED_INTENT", writerModel: null,
    reviewers: { default: [{ slot: reviewer.slot, models: [reviewer.model] }] },
    pacing: { tickMillis: 1_000, idleMillis: 60_000 }, minimumRemainingPercent: 10,
    launches: [{
      agent: { kind: "reviewer", path: "reviewer.md", body: "", model: "acme/reader", thinking: "high", tools: ["bash"], source: "bundled" },
      account: "review-team", sessionDir: dir,
      exec: {
        kind: "nono", cwd: checkout, nonoBinary: join(dir, "nono"), profilePath: join(dir, "review.json"), piExtension: null,
        env: { PATH: dir + ":/usr/bin:/bin", FIXTURE: dir, ACCOUNT: "review-team", REVIEW_GATE: gate }
      }
    }]
  }
  const setMachine = (homes: Record<string, { path: string; slots: number }>) =>
    Bun.write(join(dir, "machine.json"), JSON.stringify({ slots: 2, homes }))
  await setMachine({ work: { path: work, slots: 1 }, personal: { path: personal, slots: 1 } })
  const handle = (commands: Request["commands"]) => run(serveReview({
    executorDir: dir, resolveProtectedReview: () => Effect.succeed(context), quotaExecutable: join(dir, "subquo")
  }, request(commands)))
  const reservePersonal = (attemptId: string) => run(openExecutor(dir, (executor) => reserveAttempt(executor, {
    ...key, homeId: "personal", taskId: "orc-" + attemptId, attemptId, action: "enqueue"
  }, { checkout, provider: "acme", body: "" }, checkout)))
  const startReviewProcess = () => Bun.spawn([process.execPath, "--no-env-file", "--eval", `
    import { BunServices } from "@effect/platform-bun"
    import { Effect } from "effect"
    import { serveReview } from "./packages/run/src/entities/review-adapter/index.ts"
    const reply = await Effect.runPromise(serveReview({
      executorDir: ${JSON.stringify(dir)},
      resolveProtectedReview: () => Effect.succeed(${JSON.stringify(context)}),
      quotaExecutable: ${JSON.stringify(join(dir, "subquo"))}
    }, ${JSON.stringify(request([command]))}).pipe(Effect.provide(BunServices.layer)))
    console.log(JSON.stringify(reply))
  `], { cwd: join(import.meta.dir, "../.."), stdout: "pipe", stderr: "pipe" })
  return {
    command, handle, reservePersonal, startReviewProcess, reviewer, range: { base, mergeBase, head },
    allowTwoPersonal: () => setMachine({ personal: { path: personal, slots: 2 } })
  }
}

const withDirectory = async (body: (dir: string) => Promise<void>): Promise<void> => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "orc-review-runner-")))
  try {
    await body(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test("empty work does not read quota, and a quota refusal stays confirmed without Pi or a slot", () => withDirectory(async (dir) => {
  const { command, handle, reservePersonal, allowTwoPersonal } = await fixture(dir, "")
  await configureQuota(dir, 0)
  expect((await handle([])).results).toEqual([])
  expect(await Bun.file(join(dir, "quota.calls")).exists()).toBe(false)

  const reply = await handle([command])
  expect(reply.results).toMatchObject([{ key: command.key, outcome: {
    status: "confirmed", value: { version: "review-result.v1", status: "Blocked", reason: { kind: "no-reviewer-room", slot: "review" } }
  } }])
  await configureQuota(dir, 64)
  expect(await handle([command])).toEqual(reply)
  expect(await readFile(join(dir, "quota.calls"), "utf8")).toBe("read --json\n")
  expect(await Bun.file(join(dir, "pi.calls")).exists()).toBe(false)
  expect((await reservePersonal("5")).kind).toBe("new")
  await allowTwoPersonal()
  expect((await reservePersonal("6")).kind).toBe("new")
}))

const startPiGate = () => {
  const reached = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch() {
    reached.resolve()
    await release.promise
    return new Response("")
  } })
  return { server, reached: reached.promise, release: release.resolve }
}

test("Pi uses the protected base rules, sandbox and quota account, and a running review counts against another home", () => withDirectory(async (dir) => {
  const gate = startPiGate()
  try {
    const { command, handle, reservePersonal, allowTwoPersonal } = await fixture(dir, gate.server.url.href)
    await configureQuota(dir, 64)
    expect((await reservePersonal("5")).kind).toBe("new")
    const reviewing = handle([command])
    try {
      expect(await Promise.race([gate.reached.then(() => "started"), reviewing.then(() => "finished")])).toBe("started")
      expect((await handle([command])).results).toMatchObject([{ outcome: { status: "unknown" } }])
      await allowTwoPersonal()
      expect((await reservePersonal("6")).kind).toBe("rejected")
    } finally {
      gate.release()
    }

    const reply = await reviewing
    expect(reply.results).toMatchObject([{ key: command.key, outcome: { status: "confirmed", value: {
      version: "review-result.v1", status: "Completed", ...command.input.review,
      mergeBase: command.input.review.base, findings: [], completed: [{ model: "acme/reader" }]
    } } }])
    expect((await reservePersonal("6")).kind).toBe("new")
    expect(await handle([command])).toEqual(reply)
    const prompt = await readFile(join(dir, "prompt"), "utf8")
    expect(prompt).toContain('Rule for *.txt:\nBASE_RULE')
    expect(prompt).toContain("TRUSTED_INTENT")
    expect(prompt).toContain("+PROPOSED_CHANGE")
    expect(prompt).not.toContain('Rule for *.txt:\nHEAD_RULE')
    const args = (await readFile(join(dir, "pi.calls"), "utf8")).trim().split("\n")
    expect(args.slice(0, 2)).toEqual(["review-team", join(dir, "checkout")])
    expect(args.slice(args.indexOf("--tools"), args.indexOf("--tools") + 2)).toEqual(["--tools", "read,grep,find,ls"])
    expect(await readFile(join(dir, "quota.calls"), "utf8")).toBe("read --json\n")
    expect(await readFile(join(dir, "sandbox.calls"), "utf8")).toBe(`run\n--silent\n--profile\n${join(dir, "review.json")}\n--\n`)
  } finally {
    await gate.server.stop(true)
  }
}))

test("replay of a killed review frees its slot and preserves the pinned range and reviewer without relaunching Pi", () => withDirectory(async (dir) => {
  const gate = startPiGate()
  try {
    const { command, handle, reservePersonal, allowTwoPersonal, startReviewProcess, reviewer, range } =
      await fixture(dir, gate.server.url.href, true)
    expect(range.base).not.toBe(range.mergeBase)
    await configureQuota(dir, 64)
    expect((await reservePersonal("5")).kind).toBe("new")

    const child = startReviewProcess()
    let piCalls: string
    try {
      await Promise.race([
        gate.reached,
        child.exited.then(async (code) => {
          const stdout = await new Response(child.stdout).text()
          const stderr = await new Response(child.stderr).text()
          throw new Error(`Review owner exited before Pi reached the gate (${code}): ${stdout}${stderr}`)
        })
      ])
      piCalls = await readFile(join(dir, "pi.calls"), "utf8")
      expect((await handle([command])).results[0]?.outcome.status).toBe("unknown")
      await allowTwoPersonal()
      expect((await reservePersonal("6")).kind).toBe("rejected")
    } finally {
      if (child.exitCode === null) child.kill("SIGKILL")
      await child.exited
      gate.release()
    }

    const reply = await handle([command])
    const expected = {
      version: "review-result.v1", status: "Failed", ...range,
      reason: { kind: "agent", message: "interrupted", ...reviewer }
    } satisfies ReviewResultV1
    expect(reply.results).toEqual([{ key: command.key, outcome: { status: "confirmed", value: expected } }])
    expect((await reservePersonal("6")).kind).toBe("new")
    expect(await handle([command])).toEqual(reply)
    expect(await readFile(join(dir, "pi.calls"), "utf8")).toBe(piCalls)
    expect(await readFile(join(dir, "quota.calls"), "utf8")).toBe("read --json\n")
  } finally {
    gate.release()
    await gate.server.stop(true)
  }
}))
