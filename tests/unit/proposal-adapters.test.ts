import { expect, test } from "bun:test"
import { BunServices } from "@effect/platform-bun"
import { Effect, Result } from "effect"
import { makeGitHubReadAdapter } from "../../packages/run/src/entities/github-read/index"
import { makeGitLabAdapter } from "../../packages/run/src/entities/gitlab/index"
import { decodeAdapterResponse } from "../../packages/run/src/shared/dispatch-contract/index"

const sha = "a".repeat(40)
const oldSha = "b".repeat(40)
const githubId = "https://github.example/acme/demo/pull/12"
const gitlabProject = "https://gitlab.example/acme/demo"
const gitlabId = gitlabProject + "/-/merge_requests/12"
const input = (objectId: string, kinds = ["proposal"]) => JSON.stringify({
  schema: "orc.adapter.request.v1", queries: kinds.map((kind) => ({ kind, objectId })), commands: []
})
const github = {
  state: "OPEN", headRefOid: sha, baseRefName: "main", isDraft: false,
  mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", reviewDecision: "APPROVED",
  mergeCommit: null, mergedAt: null,
  commits: { nodes: [{ commit: { oid: sha, statusCheckRollup: { state: "SUCCESS" } } }] }
}
const gitlab = {
  iid: 12, sha, source_project_id: 1, target_project_id: 1, source_branch: "orc/home/task", target_branch: "main",
  state: "opened", draft: false, detailed_merge_status: "mergeable", head_pipeline: { sha, status: "success" }
}
const ready = {
  state: "open", headSha: sha, targetBranch: "main", checkState: "SUCCESS", draft: false,
  mergeable: { status: "yes", reason: "ready" }
}

const readBoth = (gh: object, gl: object, kinds = ["proposal"]) => Effect.runPromise(Effect.gen(function*() {
  const ghAdapter = yield* makeGitHubReadAdapter({ repositories: {} }, (_, document) => Effect.sync(() => {
    expect(document).toContain("isDraft")
    expect(document).toContain("mergeStateStatus")
    expect(document).toContain("reviewDecision")
    return { exitCode: 0, stdout: JSON.stringify({ data: { r0: { pullRequest: gh }, r1: { pullRequest: gh } } }) }
  }))
  const glAdapter = yield* makeGitLabAdapter({
    projectUrl: gitlabProject, checkout: ".", targetBranch: "main", sourceBranchPrefix: "orc/"
  }, () => "fixture-token", async (url, options) => {
    expect(options.method).toBe("GET")
    expect(url.pathname).toBe("/api/v4/projects/acme%2Fdemo/merge_requests/12")
    return Response.json(gl)
  })
  const ghResponse = yield* ghAdapter(input(githubId, kinds))
  const glResponse = yield* glAdapter(input(gitlabId))
  return yield* Effect.forEach([ghResponse, glResponse], (response) => decodeAdapterResponse(JSON.stringify(response)))
}).pipe(Effect.provide(BunServices.layer)))

const examples = [
  { name: "ready proposals do not retain provider-specific fields", gh: {}, gl: {}, expected: ready },
  { name: "failed optional checks do not become merge restrictions", gh: { mergeStateStatus: "UNSTABLE" },
    gl: {}, check: ["FAILURE", "failed"] as const, expected: { ...ready, checkState: "FAILURE" } },
  { name: "pre-receive hooks do not become merge restrictions when the forge allows merging", gh: { mergeStateStatus: "HAS_HOOKS" },
    gl: {}, expected: ready },
  { name: "drafts do not become mergeable when checks pass", gh: { isDraft: true }, gl: { draft: true },
    expected: { ...ready, draft: true, mergeable: { status: "no", reason: "draft" } } },
  { name: "conflicts do not become mergeable when checks pass", gh: { mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" },
    gl: { detailed_merge_status: "conflict" }, expected: { ...ready, mergeable: { status: "no", reason: "conflicts" } } },
  { name: "missing approval does not disappear behind green checks", gh: { reviewDecision: "REVIEW_REQUIRED", mergeStateStatus: "BLOCKED" },
    gl: { detailed_merge_status: "not_approved" }, expected: { ...ready, mergeable: { status: "no", reason: "approval" } } },
  { name: "running checks do not identify the GitHub blocking rule", gh: { mergeStateStatus: "BLOCKED" },
    gl: { detailed_merge_status: "ci_still_running" }, check: ["PENDING", "running"] as const,
    expected: { ...ready, checkState: "PENDING", mergeable: { status: "no", reason: "restricted" } },
    glExpected: { ...ready, checkState: "PENDING", mergeable: { status: "no", reason: "checks" } } },
  { name: "other restrictions do not become ready", gh: { mergeStateStatus: "BLOCKED" },
    gl: { detailed_merge_status: "discussions_not_resolved" }, expected: { ...ready, mergeable: { status: "no", reason: "restricted" } } },
  ...([
    ["EXPECTED", "created"], ["FAILURE", "failed"], ["PENDING", "running"]
  ] as const).map(([ghState, glState]) => ({
    name: `${ghState} rollups do not turn other restrictions into required-check failures`,
    gh: { mergeStateStatus: "BLOCKED" }, gl: { detailed_merge_status: "discussions_not_resolved" },
    check: [ghState, glState] as const,
    expected: { ...ready, checkState: ghState, mergeable: { status: "no", reason: "restricted" } }
  })),
  { name: "unknown mergeability does not become permission", gh: { mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" },
    gl: { detailed_merge_status: "checking" }, expected: { ...ready, mergeable: { status: "unknown", reason: "unknown" } } },
  { name: "closed proposals do not remain mergeable", gh: { state: "CLOSED" }, gl: { state: "closed" },
    expected: { ...ready, state: "closed", mergeable: { status: "no", reason: "closed" } } },
  { name: "merged proposals do not remain mergeable", gh: { state: "MERGED" }, gl: { state: "merged" },
    expected: { ...ready, state: "merged", mergeable: { status: "no", reason: "merged" } } }
]

for (const example of examples) {
  test(example.name, async () => {
    const gh = { ...github, ...example.gh }
    const gl = { ...gitlab, ...example.gl }
    if (example.check) {
      gh.commits = { nodes: [{ commit: { oid: sha, statusCheckRollup: { state: example.check[0] } } }] }
      gl.head_pipeline = { sha, status: example.check[1] }
    }
    const [ghResponse, glResponse] = await readBoth(gh, gl)
    for (const [response, expected] of [
      [ghResponse, example.expected],
      [glResponse, "glExpected" in example ? example.glExpected : example.expected]
    ] as const) {
      expect(response.observations).toHaveLength(1)
      expect(response.observations[0]?.reading).toEqual({
        status: "fresh", observedAt: expect.any(Number), value: expected
      })
    }
  })
}

for (const [ghState, glState, expected] of [
  ["FAILURE", "failed", "FAILURE"], ["EXPECTED", "created", "EXPECTED"],
  ["EXPECTED", "manual", "EXPECTED"], ["EXPECTED", "scheduled", "EXPECTED"],
  ["FAILURE", "canceled", "FAILURE"], ["PENDING", "pending", "PENDING"],
  ["PENDING", "preparing", "PENDING"], ["PENDING", "waiting_for_resource", "PENDING"],
  ["SUCCESS", "success", "SUCCESS"]
] as const) {
  test(`head checks ${ghState}/${glState} do not leak provider vocabulary`, async () => {
    const responses = await readBoth({
      ...github, commits: { nodes: [{ commit: { oid: sha, statusCheckRollup: { state: ghState } } }] }
    }, { ...gitlab, head_pipeline: { sha, status: glState } })
    for (const response of responses) {
      expect(response.observations[0]?.reading).toMatchObject({ status: "fresh", value: { checkState: expected } })
    }
  })
}

test("checks for an older head do not describe the proposal head", async () => {
  const responses = await readBoth({
    ...github, commits: { nodes: [{ commit: { oid: oldSha, statusCheckRollup: { state: "SUCCESS" } } }] }
  }, { ...gitlab, head_pipeline: { sha: oldSha, status: "success" } })
  for (const response of responses) {
    expect(response.observations[0]?.reading).toMatchObject({ status: "fresh", value: { checkState: null } })
  }
})

test("absent rollups do not hide GitLab explicit check restrictions or invent GitHub reasons", async () => {
  for (const commits of [
    { nodes: [] },
    { nodes: [{ commit: { oid: sha, statusCheckRollup: null } }] }
  ]) {
    const [gh, gl] = await readBoth({ ...github, mergeStateStatus: "BLOCKED", commits }, {
      ...gitlab, detailed_merge_status: "ci_must_pass", head_pipeline: null
    })
    expect(gh.observations[0]?.reading).toMatchObject({
      status: "fresh", value: { checkState: null, mergeable: { status: "no", reason: "restricted" } }
    })
    expect(gl.observations[0]?.reading).toMatchObject({
      status: "fresh", value: { checkState: null, mergeable: { status: "no", reason: "checks" } }
    })
  }
})

test("missing checks do not become successful checks", async () => {
  const responses = await readBoth({ ...github, commits: { nodes: [] } }, { ...gitlab, head_pipeline: null })
  for (const response of responses) {
    expect(response.observations[0]?.reading).toMatchObject({ status: "fresh", value: { checkState: null } })
  }
})

test("proposal reads do not replace the legacy GitHub pull-request representation", async () => {
  const [gh] = await readBoth(github, gitlab, ["proposal", "pull-request", "proposal"])
  expect(gh.observations[0]?.reading).toMatchObject({ status: "fresh", value: ready })
  expect(gh.observations[1]?.reading).toMatchObject({
    status: "fresh", value: {
      state: "OPEN", headRefOid: sha, baseRefName: "main", mergeable: "MERGEABLE",
      mergeCommit: null, mergedAt: null, headCi: { checkState: "SUCCESS" }
    }
  })
  expect(gh.observations[2]?.reading).toEqual(gh.observations[0]?.reading)
})

for (const status of [
  "blocked_status", "commits_status", "locked_lfs_files", "locked_paths", "merge_request_blocked", "merge_time", "title_regex"
]) {
  test(`GitLab ${status} is a restriction and not an unknown reading`, async () => {
    const [, response] = await readBoth(github, { ...gitlab, detailed_merge_status: status })
    expect(response.observations[0]?.reading).toMatchObject({
      status: "fresh", value: { mergeable: { status: "no", reason: "restricted" } }
    })
  })
}

test("locked GitLab proposals do not become mergeable", async () => {
  const [, gl] = await readBoth(github, { ...gitlab, state: "locked" })
  expect(gl.observations[0]?.reading).toMatchObject({
    status: "fresh", value: { state: "locked", mergeable: { status: "no", reason: "locked" } }
  })
})

test("unrecognized provider statuses do not become success or merge permission", async () => {
  const [, gl] = await readBoth(github, {
    ...gitlab, detailed_merge_status: "unrecognized", head_pipeline: { sha, status: "unrecognized" }
  })
  expect(gl.observations[0]?.reading).toMatchObject({
    status: "fresh", value: { checkState: null, mergeable: { status: "unknown", reason: "unknown" } }
  })
})

test("skipped GitLab checks do not become passing checks", async () => {
  const [, gl] = await readBoth(github, { ...gitlab, head_pipeline: { sha, status: "skipped" } })
  expect(gl.observations[0]?.reading).toMatchObject({ status: "fresh", value: { checkState: null } })
})

test("GitHub check errors do not identify the blocking rule or become passing checks", async () => {
  const [gh] = await readBoth({
    ...github, mergeStateStatus: "BLOCKED",
    commits: { nodes: [{ commit: { oid: sha, statusCheckRollup: { state: "ERROR" } } }] }
  }, gitlab)
  expect(gh.observations[0]?.reading).toMatchObject({
    status: "fresh", value: { checkState: "ERROR", mergeable: { status: "no", reason: "restricted" } }
  })
})

test("malformed provider data does not become a fresh proposal", async () => {
  for (const response of await readBoth({ ...github, headRefOid: "invalid" }, { ...gitlab, sha: "invalid" })) {
    expect(response.observations[0]?.reading).toMatchObject({ status: "unknown" })
  }
})

for (const status of ["fresh", "stale"]) {
  test(`${status} proposal envelopes do not accept provider-specific or incomplete values`, async () => {
    for (const value of [
      { state: "opened", headSha: sha, targetBranch: "main", checkStatus: "success" },
      { ...ready, mergeable: { status: "yes", reason: "approval" } },
      { ...ready, checkStatus: "success" },
      { ...ready, mergeable: { ...ready.mergeable, detailedMergeStatus: "mergeable" } }
    ]) {
      const result = await Effect.runPromise(Effect.result(decodeAdapterResponse(JSON.stringify({
        schema: "orc.adapter.response.v1", results: [],
        observations: [{ schema: "orc.observation.v1", kind: "proposal", objectId: gitlabId,
          reading: { status, observedAt: 1, value } }]
      }))))
      expect(Result.isFailure(result)).toBe(true)
    }
  })
}
