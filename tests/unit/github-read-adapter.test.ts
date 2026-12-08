import { expect, test } from "bun:test"
import { BunServices } from "@effect/platform-bun"
import { Effect, Result } from "effect"
import { makeGitHubReadAdapter } from "../../packages/run/src/entities/github-read/index"
import { type AdapterRequestV1, type AdapterResponseV1, decodeAdapterResponse } from "../../packages/run/src/shared/dispatch-contract/index"

type Request = typeof AdapterRequestV1.Type
type Response = typeof AdapterResponseV1.Type
type Query = Request["queries"][number]

const message = (queries: Request["queries"], commands: Request["commands"] = []) =>
  JSON.stringify({ schema: "orc.adapter.request.v1", queries, commands } satisfies Request)

const pr = (number: number, host = "github.example"): Query =>
  ({ kind: "pull-request", objectId: "https://" + host + "/acme/demo/pull/" + number })

const sha = "a".repeat(40)
const mergeSha = "b".repeat(40)
const open = {
  state: "OPEN", headRefOid: sha, baseRefName: "main", mergeable: "UNKNOWN", mergeCommit: null, mergedAt: null
}
const merged = {
  ...open, state: "MERGED", mergeCommit: { oid: mergeSha }, mergedAt: "2026-12-08T08:15:00Z"
}
const pullReply = (fields: typeof open | typeof merged = open, head = sha, state: string | null = "SUCCESS") => ({
  pullRequest: {
    ...fields, commits: { nodes: [{ commit: { oid: head, statusCheckRollup: state === null ? null : { state } } }] }
  }
})

const jsonReply = (data: object) => ({ exitCode: 0, stdout: JSON.stringify({ data }) })

const runRead = (
  settings: unknown,
  read: NonNullable<Parameters<typeof makeGitHubReadAdapter>[1]>,
  input: unknown
) => Effect.runPromise(Effect.gen(function*() {
  const adapter = yield* makeGitHubReadAdapter(settings, read)
  const response = yield* adapter(input)
  return yield* decodeAdapterResponse(JSON.stringify(response))
}).pipe(Effect.provide(BunServices.layer)))

const values = ({ observations }: Response) => observations.map(({ reading }) => {
  expect(reading.status).toBe("fresh")
  return reading.status === "fresh" ? reading.value : undefined
})

const aliasesForPrs = (document: string) =>
  [...document.matchAll(/(r\d+): repository\([^)]*\) \{ pullRequest\(number: (\d+)\)/g)]

test("four pull requests on one host do not trigger one GitHub request per pull request", async () => {
  const queries = [pr(11), pr(12), pr(13), pr(14)]
  const hosts: string[] = []
  const response = await runRead({ repositories: {} }, (host, document) => Effect.sync(() => {
    hosts.push(host)
    return jsonReply(Object.fromEntries(aliasesForPrs(document).reverse().map(([, alias, number]) => [
      alias,
      number === "11" ? pullReply(open, sha, "PENDING")
        : number === "12" ? pullReply(merged)
        : number === "13" ? pullReply(open, mergeSha)
        : pullReply(open, sha, null)
    ])))
  }), message(queries))

  expect(hosts).toEqual(["github.example"])
  expect(response.observations.map(({ objectId }) => objectId)).toEqual(queries.map(({ objectId }) => objectId))
  expect(values(response)).toEqual([
    { ...open, headCi: { checkState: "PENDING" } },
    { ...merged, headCi: { checkState: "SUCCESS" } },
    { ...open, headCi: null },
    { ...open, headCi: { checkState: null } }
  ])
})

test("empty and command-only requests do not poll configured repositories or execute commands", async () => {
  const settings = { repositories: { demo: "https://github.example/acme/demo" } }
  const unexpectedRead = () => Effect.die("GitHub must not be called")
  expect(await runRead(settings, unexpectedRead, message([]))).toEqual({
    schema: "orc.adapter.response.v1", observations: [], results: []
  })
  const key = {
    schema: "orc.command-key.v1", homeId: "home", taskId: "orc-1", attemptId: "attempt-1", action: "publish"
  } as const
  const result = await runRead(settings, unexpectedRead, message([], [{ kind: "execute", key, operation: "merge", input: {} }]))
  expect(result.observations).toEqual([])
  expect(result.results).toMatchObject([{ key, outcome: { status: "unsupported" } }])
})

test("default branch CI does not read history or reuse a reading after the configured branch advances", async () => {
  const hosts: string[] = []
  const read = (host: string, document: string) => Effect.sync(() => {
    hosts.push(host)
    expect(document).toContain('repository(owner: "acme", name: "renamed")')
    expect(document).toContain("defaultBranchRef")
    expect(document).not.toMatch(/\bhistory\s*[({]/)
    return jsonReply({ r0: { defaultBranchRef: {
      name: "trunk",
      target: hosts.length === 1
        ? { oid: sha, statusCheckRollup: { state: "FAILURE" } }
        : { oid: mergeSha, statusCheckRollup: null }
    } } })
  })
  const input = message([{ kind: "base-ci", objectId: "demo" }])
  const [firstReply, secondReply] = await Effect.runPromise(Effect.gen(function*() {
    const adapter = yield* makeGitHubReadAdapter({ repositories: { demo: "https://forge.example/Acme/Renamed" } }, read)
    const first = yield* adapter(input)
    const second = yield* adapter(input)
    return [first, second] as const
  }).pipe(Effect.provide(BunServices.layer)))

  expect(hosts).toEqual(["forge.example", "forge.example"])
  expect(values(firstReply)).toEqual([{ branch: "trunk", sha, checkState: "FAILURE" }])
  expect(values(secondReply)).toEqual([{ branch: "trunk", sha: mergeSha, checkState: null }])
})

test("a configured clone URL does not query a repository name ending in .git", async () => {
  const documents: string[] = []
  const reply = await runRead({ repositories: { orc: "https://github.com/avi2d/orc.git" } }, (_, document) => Effect.sync(() => {
    documents.push(document)
    return jsonReply({ r0: { defaultBranchRef: { name: "main", target: { oid: sha, statusCheckRollup: null } } } })
  }), message([{ kind: "base-ci", objectId: "orc" }]))

  expect(documents).toHaveLength(1)
  expect(documents[0]).toContain('repository(owner: "avi2d", name: "orc")')
  expect(values(reply)).toEqual([{ branch: "main", sha, checkState: null }])
})

test("subscriptions do not lose issue and pull counts or leak one host's failure into another reading", async () => {
  const queries: Query[] = [
    { kind: "upstream", objectId: "https://other.example/acme/demo/pull/12" },
    { kind: "upstream", objectId: "https://github.example/acme/demo/issues/11" },
    { kind: "upstream", objectId: "https://github.example/acme/demo/issues/42" }
  ]
  const hosts: string[] = []
  const reply = await runRead({ repositories: {} }, (host, document) => Effect.sync(() => {
    hosts.push(host)
    if (host === "other.example") {
      expect(document).toContain("issueOrPullRequest(number: 12)")
      return jsonReply({ r0: { issueOrPullRequest: {
        type: "PullRequest", state: "MERGED", headRefOid: sha, comments: { totalCount: 7 }, reviews: { totalCount: 2 }
      } } })
    }
    expect(document).toContain("issueOrPullRequest(number: 11)")
    expect(document).toContain("issueOrPullRequest(number: 42)")
    return { exitCode: 1, stdout: JSON.stringify({
      data: {
        r0: { issueOrPullRequest: { type: "Issue", state: "CLOSED", comments: { totalCount: 3 } } },
        r1: null
      },
      errors: [{ path: ["r1", "issueOrPullRequest"], message: "Not found" }]
    }) }
  }), message(queries))

  expect(hosts.toSorted()).toEqual(["github.example", "other.example"])
  expect(reply.observations.map(({ objectId }) => objectId)).toEqual(queries.map(({ objectId }) => objectId))
  expect(reply.observations.map(({ reading }) => reading.status === "fresh" ? reading.value : reading.status)).toEqual([
    { kind: "pull", state: "MERGED", comments: 7, reviews: 2, head: sha },
    { kind: "issue", state: "CLOSED", comments: 3 },
    "unknown"
  ])
})

test("overlapping queries neither repeat a lookup nor exceed the per-host batch limit", async () => {
  const counts: number[] = []
  const queries = [...Array.from({ length: 21 }, (_, index) => pr(index + 1)), {
    kind: "pull-request", objectId: "https://GitHub.Example/Acme/DEMO/pull/1"
  }]
  const reply = await runRead({ repositories: {} }, (_, document) => Effect.sync(() => {
    const matches = aliasesForPrs(document)
    counts.push(matches.length)
    return jsonReply(Object.fromEntries(matches.map(([, alias]) => [alias, pullReply()])))
  }), message(queries))

  expect(counts).toEqual([20, 1])
  expect(values(reply)).toHaveLength(22)
  expect(reply.observations.at(-1)?.objectId).toBe("https://GitHub.Example/Acme/DEMO/pull/1")
})

test("invalid protocol versions, unconfigured projects, and invalid URLs do not reach GitHub", async () => {
  const unexpectedRead = () => Effect.die("GitHub must not be called")
  const v2 = message([pr(11)]).replace("request.v1", "request.v2")
  const result = await Effect.runPromise(Effect.result(Effect.gen(function*() {
    const adapter = yield* makeGitHubReadAdapter({ repositories: {} }, unexpectedRead)
    return yield* adapter(v2)
  }).pipe(Effect.provide(BunServices.layer))))
  expect(Result.isFailure(result)).toBe(true)
  const reply = await runRead({ repositories: {} }, unexpectedRead, message([
    { kind: "base-ci", objectId: "https://github.example/acme/demo" },
    { kind: "pull-request", objectId: "http://github.example/acme/demo/pull/11" },
    { kind: "upstream", objectId: "https://github.example/acme/demo/issues/2147483648" },
    { kind: "runner-status", objectId: "demo" }
  ]))
  expect(reply.observations.map(({ reading }) => reading.status)).toEqual(["unknown", "unknown", "unknown", "unsupported"])
})
