import { expect, test } from "bun:test"
import { Effect } from "effect"
import { openDirectPr, validationRecord, type PullRequestOpener } from "../../packages/run/src/entities/pull-request/index"

const link = "https://example.org/owner/repo/pull/1"
const reply = (stdout = "") => ({ stdout, stderr: "", exitCode: 0 })
const author = "## Why\n\nAvoid stale reads.\n\n## What changed\n\nClear the cache.\n\n## Before and After\n\nThe next read sees the write.\n\n## How it was checked\n\nReplayed a write and read.\n\n## What is out of scope or left\n\nThe cache size is unchanged."

const fixture = () => {
  const events: Array<string> = []
  let live: string | null = null
  let written = ""
  const opener: PullRequestOpener = {
    fetch: Effect.succeed(reply()),
    push: Effect.sync(() => { events.push("push"); return reply() }),
    existing: Effect.sync(() => { events.push("existing"); return reply(live === null ? "" : link) }),
    create: () => Effect.sync(() => { events.push("create"); live = written; return reply(link) }),
    readBody: () => Effect.sync(() => { events.push("read"); return reply(JSON.stringify({ body: live })) }),
    editBody: () => Effect.sync(() => { events.push("edit"); live = written; return reply() })
  }
  return {
    events,
    authorEdit: (body: string) => { live = body },
    liveBody: () => live,
    publish: (result: string) => Effect.runPromise(openDirectPr(opener, "branch", "title", {
      authorBody: Effect.sync(() => { events.push("draft"); return author }),
      validation: validationRecord(result),
      writeBody: (body) => Effect.sync(() => { events.push("write"); written = body; return "body.md" })
    }))
  }
}

test("body preparation waits for the push and does not redraft or append a second record on refresh", async () => {
  const forge = fixture()
  await forge.publish("lint: passed")
  expect(forge.events).toEqual(["push", "existing", "draft", "write", "create"])
  const initial = forge.liveBody()
  if (initial === null) throw new Error("create did not publish a body")
  const edited = author.replace("Avoid stale reads.", "Keep reads fresh after a write.  \n\nAuthor's extra line.")
  const foreign = "\n## Issues\n\nCloses #42\n"
  forge.authorEdit(initial.replace(author, edited) + foreign)
  forge.events.length = 0

  await forge.publish("typecheck: passed")
  expect(forge.events).toEqual(["push", "existing", "read", "write", "edit"])
  const refreshed = forge.liveBody()
  expect(refreshed).toStartWith(edited + "\n\n")
  expect(refreshed).toEndWith(foreign)
  expect(refreshed?.match(/^<details>\n<summary>Validation<\/summary>$/gm)).toHaveLength(1)
  expect(refreshed).toContain("typecheck: passed\n\n</details>")
  expect(refreshed).not.toContain("lint: passed")

  forge.events.length = 0
  await forge.publish("typecheck: passed")
  expect(forge.events).toEqual(["push", "existing", "read"])
  expect(forge.liveBody()).toBe(refreshed)
})

test("a body saved as CRLF by GitHub's web editor is refreshed instead of rejected, and its author bytes stay CRLF", async () => {
  const forge = fixture()
  await forge.publish("lint: passed")
  const initial = forge.liveBody()
  if (initial === null) throw new Error("create did not publish a body")
  const crlf = (text: string) => text.replace(/\n/g, "\r\n")
  const edited = crlf(author.replace("Avoid stale reads.", "Keep reads fresh after a write."))
  const foreign = "\r\n## Issues\r\n\r\nCloses #42\r\n"
  forge.authorEdit(crlf(initial).replace(crlf(author), edited) + foreign)
  forge.events.length = 0

  expect(await forge.publish("typecheck: passed")).toMatchObject({ status: "opened", prLink: link })
  expect(forge.events).toEqual(["push", "existing", "read", "write", "edit"])
  const refreshed = forge.liveBody()
  expect(refreshed).toStartWith(edited + "\r\n\r\n")
  expect(refreshed).toEndWith(foreign)
  expect(refreshed).toContain("typecheck: passed")
  expect(refreshed).not.toContain("lint: passed")
})

test("reusing an unowned PR leaves a foreign validation appendix alone", async () => {
  const forge = fixture()
  const live = author + "\n\n<details>\n<summary>Validation</summary>\n\nAnother publisher's record.\n\n</details>\n"
  forge.authorEdit(live)
  expect((await forge.publish("lint: passed")).status).toBe("opened")
  expect(forge.events).toEqual(["push", "existing", "read"])
  expect(forge.liveBody()).toBe(live)
})

test.each([
  validationRecord("lint: passed").replace("lint: passed", "lint: skipped"),
  validationRecord("lint: passed") + "\n\n" + validationRecord("lint: passed")
])("an edited or repeated Orc record is rejected rather than overwritten", async (record) => {
  const forge = fixture()
  const live = author + "\n\n" + record
  forge.authorEdit(live)
  expect(await forge.publish("typecheck: passed")).toMatchObject({ status: "failed", prLink: link })
  expect(forge.events).toEqual(["push", "existing", "read"])
  expect(forge.liveBody()).toBe(live)
})
