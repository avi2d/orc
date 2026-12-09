import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BunServices } from "@effect/platform-bun"
import { Effect, Layer } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { sqliteRepository } from "../../packages/run/src/app/dispatch-sqlite-repository"
import { ownerWordChanges, type PullRequestView } from "../../packages/run/src/entities/pull-request/index"
import { decodeMergeFiles, runGitHubWriteAdapter } from "../../packages/run/src/entities/repository-write/index"
import { type AdapterRequestV1, decodeAdapterResponse } from "../../packages/run/src/shared/dispatch-contract/index"

const target = { hostname: "forge.example", owner: "fixture", repo: "project", base: "main" }
const path = "repos/fixture/project/pulls"
const proposalId = "https://forge.example/fixture/project/pull/31"
const key = { schema: "orc.command-key.v1", homeId: "home", taskId: "task-1", attemptId: "try-1", action: "publish" } as const
const branch = "task-1"
const head = "a".repeat(40)
const base = "b".repeat(40)
const foreignHead = "c".repeat(40)
const repo = { full_name: "fixture/project" }
const pull = (sha: string, baseSha: string) => ({
  number: 31, state: "open", merged: false, head: { sha, ref: branch, repo }, base: { sha: baseSha, ref: "main", repo }
})

const command = (operation: string, input: Extract<typeof AdapterRequestV1.Type.commands[number], { kind: "execute" }>["input"]) =>
  ({ kind: "execute", key: { ...key, action: operation }, operation, input } as const)

const request = (commands: typeof AdapterRequestV1.Type.commands, queries: typeof AdapterRequestV1.Type.queries = []) =>
  JSON.stringify({ schema: "orc.adapter.request.v1", queries, commands } satisfies typeof AdapterRequestV1.Type)

const publish = (sha: string) => request([command("publish", { branch, head: sha, title: "Title", body: "Body" })])

type MockReply = { readonly status?: number; readonly value?: unknown; readonly bodyFile?: string; readonly stderr?: string }
type Forge = (args: ReadonlyArray<string>) => MockReply

const forgeSpawner = (forge: Forge, losePushReply: boolean, gh = "mock-gh") =>
  Layer.effect(ChildProcessSpawner.ChildProcessSpawner, Effect.gen(function*() {
    const real = yield* ChildProcessSpawner.ChildProcessSpawner
    return ChildProcessSpawner.make((invocation) => {
      if (!ChildProcess.isStandardCommand(invocation)) throw new Error("Unexpected pipeline")
      const args = invocation.args.filter((word) => typeof word === "string")
      if (invocation.command === gh) {
        expect(args.slice(0, 3)).toEqual(["api", "--hostname", target.hostname])
        const reply = forge(args.slice(3))
        return real.spawn(ChildProcess.make("sh", ["-c", 'if [ -n "$1" ]; then cat > "$1"; fi; printf "%s" "$2"; printf "%s" "$4" >&2; exit "$3"',
          "mock-gh", reply.bodyFile ?? "", reply.value === undefined ? "" : JSON.stringify(reply.value), String(reply.status ?? 0), reply.stderr ?? ""
        ], invocation.options))
      }
      if (args[0] === "push" && losePushReply) {
        return real.spawn(ChildProcess.make("sh", ["-c", '"$@" && exit 255', "lost-push", invocation.command, ...args], invocation.options))
      }
      return real.spawn(invocation)
    })
  }))

const forgeLayer = (forge: Forge, losePushReply: boolean, gh = "mock-gh") =>
  forgeSpawner(forge, losePushReply, gh).pipe(Layer.provide(BunServices.layer))

const adapter = (checkout: string, forge: Forge, losePushReply = false) => async (message: string) => {
  const response = await Effect.runPromise(
    runGitHubWriteAdapter(target, { checkout, git: "git", gh: "mock-gh" }, message).pipe(Effect.provide(forgeLayer(forge, losePushReply)))
  )
  return Effect.runPromise(decodeAdapterResponse(JSON.stringify(response)))
}

const withGit = async (run: (dir: string, checkout: string, remote: string) => Promise<void>) => {
  const dir = await mkdtemp(join(tmpdir(), "orc-repository-write-"))
  try {
    const checkout = join(dir, "checkout")
    const remote = join(dir, "remote")
    git("init", "-q", "--bare", remote)
    git("init", "-q", "-b", "main", checkout)
    git("-C", checkout, "config", "url." + remote + ".insteadOf", "https://forge.example/fixture/project.git")
    await run(dir, checkout, remote)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const git = (...args: Array<string>) => {
  const result = Bun.spawnSync(["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.org", "-c", "core.hooksPath=/dev/null", ...args])
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  return result.stdout.toString().trim()
}

test("lost push and create replies do not republish the branch or open a second proposal", async () => {
  await withGit(async (dir, checkout, remote) => {
    git("-C", checkout, "commit", "--allow-empty", "-qm", "Base")
    const baseSha = git("-C", checkout, "rev-parse", "HEAD")
    git("-C", checkout, "commit", "--allow-empty", "-qm", "Task")
    const taskSha = git("-C", checkout, "rev-parse", "HEAD")
    const creates: Array<string> = []
    const bodyFile = join(dir, "create.json")
    const delivery = adapter(checkout, (args) => {
      if (args[0] === "--paginate" && args[1] === "--slurp") {
        const url = new URL(args[2] ?? "", "https://forge.example")
        expect(url.pathname).toBe("/" + path)
        expect(url.searchParams.get("state")).toBe("all")
        expect(url.searchParams.get("base")).toBe("main")
        expect(url.searchParams.get("head")).toBe("fixture:" + branch)
        const onOtherBase = { ...pull(taskSha, baseSha), number: 91, base: { sha: baseSha, ref: "other", repo } }
        const fromOtherRepo = { ...pull(taskSha, baseSha), number: 92, head: { sha: taskSha, ref: branch, repo: { full_name: "other/project" } } }
        return { value: [[onOtherBase, fromOtherRepo], creates.length === 0 ? [] : [pull(taskSha, baseSha)]] }
      }
      expect(args).toEqual(["-X", "POST", path, "--input", "-"])
      creates.push("create")
      return { status: 255, bodyFile }
    }, true)

    expect((await delivery(publish(taskSha))).results[0]?.outcome.status).toBe("unknown")
    expect(git("--git-dir=" + remote, "rev-parse", "refs/heads/" + branch)).toBe(taskSha)
    git("-C", checkout, "commit", "--allow-empty", "-qm", "Unreviewed change")
    expect((await delivery(publish(taskSha))).results[0]?.outcome.status).toBe("unknown")
    expect(await Bun.file(bodyFile).json()).toEqual({ title: "Title", body: "Body", head: branch, base: "main" })
    expect((await delivery(publish(taskSha))).results).toEqual([
      { key, outcome: { status: "confirmed", value: { proposalId, head: taskSha } } }
    ])
    expect(creates).toEqual(["create"])
    expect(git("--git-dir=" + remote, "rev-parse", "refs/heads/" + branch)).toBe(taskSha)
  })
})

test("a different remote commit blocks publication even when pushing would fast-forward it", async () => {
  await withGit(async (_, checkout, remote) => {
    git("-C", checkout, "commit", "--allow-empty", "-qm", "Already uploaded")
    const alreadyUploaded = git("-C", checkout, "rev-parse", "HEAD")
    git("-C", checkout, "push", remote, "HEAD:refs/heads/" + branch)
    git("-C", checkout, "commit", "--allow-empty", "-qm", "Unapproved successor")
    const successor = git("-C", checkout, "rev-parse", "HEAD")
    const delivery = adapter(checkout, (args) => {
      expect(args[0]).toBe("--paginate")
      return { value: [[]] }
    })

    expect((await delivery(publish(successor))).results[0]?.outcome.status).toBe("rejected")
    expect(git("--git-dir=" + remote, "rev-parse", "refs/heads/" + branch)).toBe(alreadyUploaded)
  })
})

test("a stale merge sends no mutation and a push during merge is not reported as merged", async () => {
  const dir = await mkdtemp(join(tmpdir(), "orc-repository-merge-"))
  try {
    let current = foreignHead
    const bodyFile = join(dir, "merge.json")
    const writes: Array<string> = []
    const delivery = adapter(dir, (args) => {
      if (args[0] === path + "/31") return { value: pull(current, base) }
      expect(args).toEqual(["-X", "PUT", path + "/31/merge", "--input", "-"])
      writes.push("merge")
      current = foreignHead
      return { status: 1, bodyFile }
    })
    const merge = request([command("merge", { proposalId, expectedHead: head })])
    expect((await delivery(merge)).results[0]?.outcome.status).toBe("rejected")
    expect(writes).toEqual([])
    current = head
    expect((await delivery(merge)).results[0]?.outcome.status).toBe("unknown")
    expect(await Bun.file(bodyFile).json()).toEqual({ sha: head, merge_method: "squash" })
    expect((await delivery(merge)).results[0]?.outcome.status).toBe("rejected")
    expect(writes).toEqual(["merge"])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("update-branch sends the checked commit rather than updating whichever commit is now at the head", async () => {
  const dir = await mkdtemp(join(tmpdir(), "orc-repository-update-"))
  try {
    const bodyFile = join(dir, "update.json")
    const delivery = adapter(dir, (args) => {
      if (args[0] === path + "/31") return { value: pull(head, base) }
      expect(args).toEqual(["-X", "PUT", path + "/31/update-branch", "--input", "-"])
      return { bodyFile }
    })
    const updated = await delivery(request([command("update-branch", { proposalId, expectedHead: head })]))
    expect(updated.results[0]?.outcome).toEqual({ status: "confirmed", value: { proposalId, head } })
    expect(await Bun.file(bodyFile).json()).toEqual({ expected_head_sha: head })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test.each([
  { operation: "update-branch", status: 422, message: "There are merge conflicts", reason: "conflicted" },
  { operation: "merge", status: 405, message: "Pull Request is not mergeable", reason: "not mergeable" },
  { operation: "merge", status: 405, message: "Head branch is not up to date with the base branch", reason: "behind" }
] as const)("$operation does not report an explicit GitHub refusal as unknown", async ({ operation, status, message, reason }) => {
  const delivery = adapter(process.cwd(), (args) => {
    if (args[0] === path + "/31") return { value: pull(head, base) }
    expect(args).toEqual(["-X", "PUT", path + "/31/" + operation, "--input", "-"])
    return { status: 1, value: { message }, stderr: `gh: ${message} (HTTP ${status})` }
  })
  const response = await delivery(request([command(operation, { proposalId, expectedHead: head })]))
  expect(response.results).toEqual([
    { key: { ...key, action: operation }, outcome: { status: "rejected", reason } }
  ])
})

test.each(["first", "second"] as const)("owner-approved parent rule confirms a lost update reply with the checked SHA as %s parent without updating twice or merging it", async (position) => {
  const dir = await mkdtemp(join(tmpdir(), "orc-repository-update-retry-"))
  try {
    let current = head
    const bodyFile = join(dir, "update.json")
    const calls: Array<ReadonlyArray<string>> = []
    const commitPath = "repos/fixture/project/commits/" + foreignHead
    const delivery = adapter(dir, (args) => {
      calls.push(args)
      if (args[0] === path + "/31") return { value: pull(current, base) }
      if (args[0] === commitPath) {
        const parents = position === "first" ? [head, base] : [base, head]
        return { value: { parents: parents.map((sha) => ({ sha })) } }
      }
      expect(args).toEqual(["-X", "PUT", path + "/31/update-branch", "--input", "-"])
      current = foreignHead
      return { status: 255, bodyFile }
    })
    const update = request([command("update-branch", { proposalId, expectedHead: head })])
    expect((await delivery(update)).results[0]?.outcome.status).toBe("unknown")
    expect(await Bun.file(bodyFile).json()).toEqual({ expected_head_sha: head })
    expect((await delivery(update)).results).toEqual([
      { key: { ...key, action: "update-branch" }, outcome: { status: "confirmed", value: { proposalId, head: foreignHead } } }
    ])
    expect((await delivery(request([command("merge", { proposalId, expectedHead: head })]))).results[0]?.outcome.status).toBe("rejected")
    expect(calls).toEqual([
      [path + "/31"],
      ["-X", "PUT", path + "/31/update-branch", "--input", "-"],
      [path + "/31"],
      [commitPath],
      [path + "/31"]
    ])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test.each([
  { case: "an unrelated head", reply: { value: { parents: [{ sha: base }] } }, expected: "rejected" },
  { case: "unavailable commit parents", reply: { status: 255 }, expected: "unknown" },
  { case: "malformed commit parents", reply: { value: { parents: [{ sha: "not-a-sha" }] } }, expected: "unknown" }
] as const)("owner-approved parent rule turns $case into $expected without sending another update", async ({ reply, expected }) => {
  const calls: Array<ReadonlyArray<string>> = []
  const commitPath = "repos/fixture/project/commits/" + foreignHead
  const delivery = adapter(process.cwd(), (args) => {
    calls.push(args)
    if (args[0] === path + "/31") return { value: pull(foreignHead, base) }
    expect(args).toEqual([commitPath])
    return reply
  })
  const response = await delivery(request([command("update-branch", { proposalId, expectedHead: head })]))
  expect(response.results[0]?.outcome.status).toBe(expected)
  expect(calls).toEqual([[path + "/31"], [commitPath]])
})

test("merge facts preserve owner-only changes instead of dropping old rename paths, deletions, or version edits", async () => {
  const files = [
    { status: "renamed", filename: "docs/old-workflow.yml", previous_filename: ".github/workflows/CI.yml" },
    { status: "modified", filename: "package.json", patch: '-  "version": "0.26.0"\n+  "version": "0.27.0"' },
    { status: "removed", filename: "src/disused.ts", patch: "-old" },
    { status: "added", filename: "keys/server.pem" }
  ]
  let comparison = files
  const delivery = adapter(process.cwd(), (args) => {
    if (args[0] === path + "/31") return { value: pull(head, base) }
    expect(args).toEqual(["repos/fixture/project/compare/" + base + "..." + head + "?per_page=1"])
    return { value: { files: comparison } }
  })
  const read = request([], [{ kind: "merge-files", objectId: proposalId }])
  const response = await delivery(read)
  const reading = response.observations[0]?.reading
  if (reading.status !== "fresh") throw new Error("No fresh merge facts")
  const facts = await Effect.runPromise(decodeMergeFiles(reading.value))
  expect({ base: facts.base, head: facts.head }).toEqual({ base, head })
  expect(ownerWordChanges(facts.files)).toEqual([
    "is a release, as it changes package.json, which waits for the owner's merge word",
    "deletes src/disused.ts, which waits for the owner's merge word",
    "changes the workflow file .github/workflows/CI.yml->docs/old-workflow.yml, which waits for the owner's merge word",
    "changes the secret file keys/server.pem, which waits for the owner's merge word"
  ])
  comparison = Array.from({ length: 300 }, () => ({ status: "added", filename: "src/a.ts" }))
  expect((await delivery(read)).observations[0]?.reading.status).toBe("unknown")
})

test("invalid envelopes, unavailable lookups, and foreign proposals do not authorize writes", async () => {
  const calls: Array<string> = []
  const delivery = adapter(process.cwd(), (args) => {
    calls.push(args[0] ?? "")
    expect(args[0]).toBe("--paginate")
    return { status: 255 }
  })
  expect(await delivery(publish(head).replace("orc.adapter.request.v1", "orc.adapter.request.v2")).catch(() => null)).toBeNull()
  expect((await delivery(request([command("merge", { proposalId: proposalId.replace("fixture", "other"), expectedHead: head })]))).results[0]?.outcome.status).toBe("rejected")
  expect(calls).toEqual([])
  expect((await delivery(publish(head))).results[0]?.outcome.status).toBe("unknown")
  expect(calls).toEqual(["--paginate"])
})

const checkedView: PullRequestView = { state: "OPEN", headRefOid: head, baseRefName: "main", statusCheckRollup: [] }

const sqliteWrite = async (operation: "update-branch" | "merge", forge: Forge) => {
  const home = await mkdtemp(join(tmpdir(), "orc-sqlite-repository-"))
  try {
    await Bun.write(join(home, "dispatch-github.json"), JSON.stringify(target))
    const write = sqliteRepository(home, home, "home", "task-1").write(operation, proposalId, checkedView)
    return await Effect.runPromise(write.pipe(Effect.provide(forgeSpawner(forge, false, "gh").pipe(Layer.provideMerge(BunServices.layer)))))
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}

const refusing = (operation: string, status: number, message: string): Forge => (args) => {
  if (args[0] === path + "/31") return { value: pull(head, base) }
  expect(args).toEqual(["-X", "PUT", path + "/31/" + operation, "--input", "-"])
  return { status: 1, value: { message }, stderr: `gh: ${message} (HTTP ${String(status)})` }
}

test.each([
  { case: "a merge refused as behind its base", operation: "merge", forge: refusing("merge", 405, "Head branch is not up to date with the base branch"), kind: "behind" },
  { case: "a merge refused for another policy", operation: "merge", forge: refusing("merge", 405, "Pull Request is not mergeable"), kind: "unconfirmed" },
  { case: "a lost merge reply", operation: "merge", forge: refusing("merge", 502, "Head branch is not up to date with the base branch"), kind: "unconfirmed" },
  { case: "an update refused for a conflict", operation: "update-branch", forge: refusing("update-branch", 422, "There are merge conflicts"), kind: "conflicted" },
  { case: "a merge of a head that moved after the checks", operation: "merge", forge: (args: ReadonlyArray<string>) => {
    expect(args).toEqual([path + "/31"])
    return { value: pull(foreignHead, base) }
  }, kind: "moved" }
] as const)("a SQLite home's orc merge reads $case as $kind rather than by the wording of the reason", async ({ operation, forge, kind }) => {
  expect((await sqliteWrite(operation, forge)).kind).toBe(kind)
})
