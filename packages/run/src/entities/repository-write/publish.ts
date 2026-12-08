import { Effect, Schema } from "effect"
import type { ChildProcessSpawner } from "effect/process"
import { type Outcome, type Publish, RepositoryWriteError } from "./contract"
import { fromReply, type GitHub, hasSameRepoHead, hasTargetBase, Pull } from "./github"

const PullPages = Schema.Array(Schema.Array(Pull))
const RefLine = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}\trefs\/heads\/[^\s]+$/))
const decodeRefLine = Schema.decodeUnknownEffect(RefLine)

const existingPulls = Effect.fnUntraced(function*(github: GitHub, branch: string) {
  const params = new URLSearchParams({ state: "all", head: github.target.owner + ":" + branch, base: github.target.base, per_page: "100" })
  const list = yield* github.api(["--paginate", "--slurp", github.pulls + "?" + params.toString()])
  const pages = yield* fromReply(list, PullPages, "PR lookup")
  return pages.flat().filter((pull) => hasTargetBase(github, pull) && pull.head.ref === branch && hasSameRepoHead(github, pull))
})

const remoteHead = Effect.fnUntraced(function*(github: GitHub, ref: string) {
  const remote = yield* github.git(["ls-remote", "--refs", "--exit-code", "--", github.remote, ref])
  const line = remote.stdout.trimEnd()
  if (remote.exitCode === 2 && line === "") return null
  if (remote.exitCode !== 0) {
    return yield* new RepositoryWriteError({ detail: "Could not read the remote branch" })
  }
  const decoded = yield* decodeRefLine(line).pipe(
    Effect.mapError(() => new RepositoryWriteError({ detail: "Git did not return one remote branch" }))
  )
  if (!decoded.endsWith("\t" + ref)) {
    return yield* new RepositoryWriteError({ detail: "Git did not return the requested remote branch" })
  }
  return decoded.slice(0, 40)
})

const delivery = (github: GitHub, pull: Pull): Outcome =>
  ({ status: "confirmed", value: { proposalId: github.proposalId(pull.number), head: pull.head.sha } })

export const publish = Effect.fnUntraced(function*(github: GitHub, input: Publish): Effect.fn.Return<Outcome, RepositoryWriteError, ChildProcessSpawner.ChildProcessSpawner> {
  const { branch, body, head, title } = input
  const ref = "refs/heads/" + branch
  const checked = yield* github.git(["check-ref-format", ref])
  if (checked.exitCode !== 0 || branch === github.target.base) {
    return { status: "rejected", reason: "Publication requires a valid branch other than the base" }
  }
  const pulls = yield* existingPulls(github, branch)
  const remote = yield* remoteHead(github, ref)
  if (remote !== null && remote !== head) {
    return { status: "rejected", reason: "The remote branch does not point to the intended commit" }
  }
  if (pulls.length > 0) {
    const matching = pulls.filter((pull) => pull.head.sha === head)
    return matching.length === 1
      ? delivery(github, matching[0])
      : { status: "rejected", reason: "The existing proposal does not uniquely identify the intended commit" }
  }
  if (remote === null) {
    // A plain push can fast-forward a branch created after the read. An empty lease permits creation only.
    const pushed = yield* github.git(["push", "--no-follow-tags", "--force-with-lease=" + ref + ":", "--", github.remote, head + ":" + ref])
    if (pushed.exitCode !== 0) {
      return { status: "unknown", reason: "Push did not confirm the intended commit" }
    }
  }
  const created = yield* github.api(["-X", "POST", github.pulls, "--input", "-"], JSON.stringify({ title, body, head: branch, base: github.target.base }))
  const pull = yield* fromReply(created, Pull, "PR creation")
  if (!hasTargetBase(github, pull) || !hasSameRepoHead(github, pull) || pull.head.ref !== branch || pull.head.sha !== head) {
    return { status: "rejected", reason: "GitHub did not publish the intended branch and commit" }
  }
  return delivery(github, pull)
})
