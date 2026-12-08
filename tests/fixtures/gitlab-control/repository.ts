import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BunServices } from "@effect/platform-bun"
import { Effect } from "effect"
import { makeGitLabAdapter } from "../../../packages/run/src/entities/gitlab/index"
import { type AdapterRequestV1, decodeAdapterResponse } from "../../../packages/run/src/shared/dispatch-contract/index"

type Request = typeof AdapterRequestV1.Type
const projectUrl = "https://gitlab.example/group/subgroup/control"
const token = "fixture-token"
const projectId = 1003
const iid = 12
const listPath = "/api/v4/projects/group%2Fsubgroup%2Fcontrol/merge_requests"
export const objectId = projectUrl + "/-/merge_requests/" + iid
const sourceBranch = "orc/home-a/task"
const ref = "refs/heads/" + sourceBranch

const git = (repo: string, ...args: string[]) => {
  const reply = Bun.spawnSync(["git", "-C", repo, ...args], { stdout: "pipe", stderr: "pipe" })
  if (reply.exitCode !== 0) throw new Error(reply.stderr.toString())
  return reply.stdout.toString().trim()
}

export const withControlRepository = async (run: (repo: ReturnType<typeof setup>) => Promise<void>): Promise<void> => {
  const folder = mkdtempSync(join(tmpdir(), "orc-gitlab-"))
  try {
    await run(setup(folder))
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

const init = (folder: string) => {
  const checkout = join(folder, "checkout")
  const remote = join(folder, "remote.git")
  git(folder, "init", "-b", "main", checkout)
  git(folder, "init", "--bare", "-b", "main", remote)
  git(checkout, "config", "user.name", "Control")
  git(checkout, "config", "user.email", "control@example.test")
  git(checkout, "config", "commit.gpgSign", "false")
  git(checkout, "config", "url." + remote + ".insteadOf", projectUrl + ".git")
  git(checkout, "commit", "--allow-empty", "-m", "base")
  git(checkout, "push", remote, "HEAD:refs/heads/main")
  git(checkout, "commit", "--allow-empty", "-m", "change")
  return { checkout, remote, headSha: git(checkout, "rev-parse", "HEAD"), baseSha: git(checkout, "rev-parse", "HEAD^") }
}

const setup = (folder: string) => {
  const { checkout, remote, headSha, baseSha } = init(folder)
  const requests: string[] = []
  const remoteRef = () => git(remote, "for-each-ref", "--format=%(objectname)", ref)
  const proposal = { iid, sha: headSha, source_project_id: projectId, target_project_id: projectId, source_branch: sourceBranch, target_branch: "main" }
  const setRemoteToBase = () => git(checkout, "push", remote, baseSha + ":" + ref)
  const state = {
    published: false, loseCreateReply: false, failRead: false, raceOnList: false,
    draft: true, mergeStatus: "not_approved", pipelineSha: headSha
  }
  const transport: NonNullable<Parameters<typeof makeGitLabAdapter>[2]> = async (url, options) => {
    const key = options.method + " " + url.pathname
    requests.push(key)
    if (new Headers(options.headers).get("private-token") !== token) return new Response(null, { status: 401 })
    if (key === "GET " + listPath && url.searchParams.get("scope") === "all"
      && url.searchParams.get("source_branch") === sourceBranch && url.searchParams.get("target_branch") === "main") {
      if (state.raceOnList) setRemoteToBase()
      return Response.json(state.published ? [proposal] : [])
    }
    if (key === "POST " + listPath && remoteRef() === headSha && !state.published
      && options.body === JSON.stringify({ source_branch: sourceBranch, target_branch: "main", title: "Control change" })) {
      state.published = true
      return state.loseCreateReply ? new Response(null, { status: 503 }) : Response.json(proposal, { status: 201 })
    }
    if (key === "GET " + listPath + "/" + iid && state.published && !state.failRead) {
      return Response.json({
        ...proposal, state: "opened", draft: state.draft, detailed_merge_status: state.mergeStatus,
        head_pipeline: { sha: state.pipelineSha, status: "success" }
      })
    }
    return new Response(null, { status: 404 })
  }

  const send = (message: unknown) => Effect.runPromise(Effect.gen(function*() {
    const adapter = yield* makeGitLabAdapter({ projectUrl, checkout, targetBranch: "main", sourceBranchPrefix: "orc/" }, () => token, transport)
    const response = yield* adapter(message)
    return yield* decodeAdapterResponse(JSON.stringify(response))
  }).pipe(Effect.provide(BunServices.layer)))
  const publishCommand = (homeId = "home-a"): Extract<Request["commands"][number], { kind: "execute" }> => ({
    kind: "execute", operation: "publish",
    key: { schema: "orc.command-key.v1", homeId, taskId: "task", attemptId: "first", action: "publish" },
    input: { sourceBranch, targetBranch: "main", title: "Control change", headSha }
  })
  return { requests, remoteRef, state, send, publishCommand, headSha, baseSha }
}

export const message = (queries: Request["queries"] = [], commands: Request["commands"] = []): string =>
  JSON.stringify({ schema: "orc.adapter.request.v1", queries, commands } satisfies Request)
