import { expect, test } from "bun:test"
import { message, objectId, withControlRepository } from "../fixtures/gitlab-control/repository"

const query = { kind: "proposal", objectId }

test("lost publication acknowledgement does not create a second merge request or turn green CI into merge authority", () =>
  withControlRepository(async (repo) => {
    const command = repo.publishCommand()
    const publication = message([], [command])
    repo.state.loseCreateReply = true
    expect(repo.remoteRef()).toBe("")
    expect((await repo.send(publication)).results).toMatchObject([{ key: command.key, outcome: { status: "unknown" } }])
    expect(repo.remoteRef()).toBe(repo.headSha)

    expect((await repo.send(publication)).results).toEqual([{
      key: command.key, outcome: { status: "confirmed", value: { objectId, headSha: repo.headSha } }
    }])
    const delivery = await repo.send(message([query, query], [{ ...command, operation: "merge" }]))
    expect(delivery.results).toMatchObject([{ key: command.key, outcome: { status: "unsupported" } }])
    expect(delivery.observations).toHaveLength(2)
    for (const observation of delivery.observations) {
      expect(observation).toMatchObject({
        ...query,
        reading: {
          status: "fresh",
          value: {
            state: "open", headSha: repo.headSha, targetBranch: "main",
            checkState: "SUCCESS", draft: true, mergeable: { status: "no", reason: "draft" }
          }
        }
      })
    }
    expect(repo.requests.map((request) => request.split(" ")[0])).toEqual(["GET", "POST", "GET", "GET"])

    repo.state.pipelineSha = repo.baseSha
    expect((await repo.send(message([query]))).observations[0]?.reading).toMatchObject({ status: "fresh", value: { checkState: null } })
    repo.state.failRead = true
    expect((await repo.send(message([query]))).observations[0]?.reading).toMatchObject({ status: "unknown" })
  }))

test("publication does not fast-forward a branch another publisher creates between the read and push", () =>
  withControlRepository(async (repo) => {
    const publication = message([], [repo.publishCommand()])
    repo.state.raceOnList = true
    expect((await repo.send(publication)).results).toMatchObject([{ outcome: { status: "unknown" } }])
    expect(repo.remoteRef()).toBe(repo.baseSha)
    expect((await repo.send(publication)).results).toMatchObject([{ outcome: { status: "rejected" } }])
    expect(repo.requests.map((request) => request.split(" ")[0])).toEqual(["GET"])
  }))

test("an idle batch, a foreign project's observation, and a foreign home do not contact the GitLab API", () =>
  withControlRepository(async (repo) => {
    expect(await repo.send(message())).toEqual({ schema: "orc.adapter.response.v1", observations: [], results: [] })
    const reply = await repo.send(message([{ ...query, objectId: "https://other.example/group/project/-/merge_requests/12" }], [repo.publishCommand("home-b")]))
    expect(reply.observations[0]?.reading).toMatchObject({ status: "unknown" })
    expect(reply.results).toMatchObject([{ outcome: { status: "rejected" } }])
    expect(repo.remoteRef()).toBe("")
    expect(repo.requests).toEqual([])
  }))
