import { describe, expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BunServices } from "@effect/platform-bun"
import { Effect, Exit, Result } from "effect"
import { type Account, defaultCredentialOf, providerOfModel, type ProviderRoom, type ReviewerCredential, type ReviewerMap, reviewerMapJsonSchema } from "../../packages/run/src/shared/config/index"
import { readOrcConfig } from "../../packages/run/src/shared/config/orc-config"
import { prepareRoles } from "../../packages/run/src/features/running-a-task/run-prepare"
import { type ChangeWriters, chosenReviewerLine, modelRoom, NoReviewerRoom, pickReviewer, reviewSlots } from "../../packages/run/src/features/running-a-task/reviewer-map"
import { type QuotaReading, roomOnCredential } from "../../packages/run/src/widgets/beat/quota"

const map: ReviewerMap = {
  "anthropic/claude-opus-5-5": {
    otherFamily: ["openai/gpt-5.5", "opencode-go/kimi-k2"],
    sameFamily: ["anthropic/claude-sonnet-5-5", "author"]
  },
  default: {
    otherFamily: ["anthropic/claude-opus-5-5"],
    sameFamily: ["author"]
  }
}

const noRoom: ProviderRoom = { kind: "no-room", reason: "openai-main 0% left, floor 10%" }

const alone = (writerModel: string): ChangeWriters => ({ writerModel, otherWriters: [] })

const roomFrom = (rooms: Readonly<Record<string, ProviderRoom>>, asked: Array<string>) => (model: string): ProviderRoom => {
  asked.push(model)
  return rooms[model] ?? { kind: "no-room", reason: "no reading" }
}

describe("the reviewer map", () => {
  test("takes the writer's own entry for review 1 instead of the default", async () => {
    const pick = await Effect.runPromise(pickReviewer(map, alone("anthropic/claude-opus-5-5"), reviewSlots[0], roomFrom({ "openai/gpt-5.5": { kind: "room" } }, [])))
    expect(pick).toEqual({ slot: reviewSlots[0], model: "openai/gpt-5.5", position: 1, passed: [] })
  })

  test("skips a model with no room and takes the next, instead of stopping at the first", async () => {
    const asked: Array<string> = []
    const pick = await Effect.runPromise(pickReviewer(map, alone("anthropic/claude-opus-5-5"), reviewSlots[0], roomFrom({ "openai/gpt-5.5": noRoom, "opencode-go/kimi-k2": { kind: "room" } }, asked)))
    expect(pick.model).toBe("opencode-go/kimi-k2")
    expect(pick.position).toBe(2)
    expect(pick.passed).toEqual([{ model: "openai/gpt-5.5", reason: "openai-main 0% left, floor 10%" }])
    expect(asked).toEqual(["openai/gpt-5.5", "opencode-go/kimi-k2"])
  })

  test("reads author in review 2 as the writer's own model, instead of a model named author", async () => {
    const pick = await Effect.runPromise(pickReviewer(map, alone("anthropic/claude-opus-5-5"), reviewSlots[1], roomFrom({ "anthropic/claude-opus-5-5": { kind: "room" } }, [])))
    expect(pick.model).toBe("anthropic/claude-opus-5-5")
    expect(pick.position).toBe(2)
  })

  test("gives an unlisted writer the default entry, instead of no reviewer", async () => {
    const one = await Effect.runPromise(pickReviewer(map, alone("acme/coder"), reviewSlots[0], roomFrom({ "anthropic/claude-opus-5-5": { kind: "room" } }, [])))
    const two = await Effect.runPromise(pickReviewer(map, alone("acme/coder"), reviewSlots[1], roomFrom({ "acme/coder": { kind: "room" } }, [])))
    expect([one.model, two.model]).toEqual(["anthropic/claude-opus-5-5", "acme/coder"])
  })

  test("fails with NoReviewerRoom naming the review and every skipped model, instead of picking one", async () => {
    const error = await Effect.runPromise(Effect.flip(pickReviewer(map, alone("anthropic/claude-opus-5-5"), reviewSlots[0], roomFrom({ "openai/gpt-5.5": noRoom }, []))))
    expect(error).toBeInstanceOf(NoReviewerRoom)
    expect(error.writerModel).toBe("anthropic/claude-opus-5-5")
    expect(error.message).toBe("review 1 (other family) of the change anthropic/claude-opus-5-5 wrote has no model left: openai/gpt-5.5 (openai-main 0% left, floor 10%); opencode-go/kimi-k2 (no reading)")
  })
})

describe("a change with more than one writer", () => {
  const everyModelHasRoom = (): ProviderRoom => ({ kind: "room" })

  test("skips a review-1 model that fixed the change, instead of letting a writer review its own commits", async () => {
    const writers = { writerModel: "anthropic/claude-opus-5-5", otherWriters: ["openai/gpt-5.5"] }
    const pick = await Effect.runPromise(pickReviewer(map, writers, reviewSlots[0], everyModelHasRoom))
    expect(pick.model).toBe("opencode-go/kimi-k2")
    expect(pick.passed).toEqual([{ model: "openai/gpt-5.5", reason: "the family of openai/gpt-5.5, which wrote commits on the change" }])
  })

  test("skips a review-1 model in a fixer's sameFamily list, instead of only the fixer's own model", async () => {
    const fixerFamily: ReviewerMap = { ...map, "acme/fixer": { otherFamily: ["anthropic/claude-opus-5-5"], sameFamily: ["opencode-go/kimi-k2", "author"] } }
    const writers = { writerModel: "anthropic/claude-opus-5-5", otherWriters: ["acme/fixer"] }
    const error = await Effect.runPromise(Effect.flip(pickReviewer(fixerFamily, writers, reviewSlots[0], (model) => model === "openai/gpt-5.5" ? noRoom : { kind: "room" })))
    expect(error.message).toEndWith("opencode-go/kimi-k2 (the family of acme/fixer, which wrote commits on the change)")
  })

  test("waits naming every writer when no review-1 model is outside their families, instead of picking a writer's family", async () => {
    const writers = { writerModel: "anthropic/claude-opus-5-5", otherWriters: ["openai/gpt-5.5", "opencode-go/kimi-k2"] }
    const error = await Effect.runPromise(Effect.flip(pickReviewer(map, writers, reviewSlots[0], everyModelHasRoom)))
    expect(error.otherWriters).toEqual(["openai/gpt-5.5", "opencode-go/kimi-k2"])
    expect(error.message).toBe(
      "review 1 (other family) of the change anthropic/claude-opus-5-5, openai/gpt-5.5 and opencode-go/kimi-k2 wrote has no model left: "
        + "openai/gpt-5.5 (the family of openai/gpt-5.5, which wrote commits on the change); "
        + "opencode-go/kimi-k2 (the family of opencode-go/kimi-k2, which wrote commits on the change)"
    )
  })

  test("still takes review 2 from the first writer's own family, instead of skipping it for the other writers", async () => {
    const writers = { writerModel: "anthropic/claude-opus-5-5", otherWriters: ["anthropic/claude-sonnet-5-5"] }
    const pick = await Effect.runPromise(pickReviewer(map, writers, reviewSlots[1], everyModelHasRoom))
    expect(pick.model).toBe("anthropic/claude-sonnet-5-5")
  })
})

test("the run-log line names the review, the chosen model and the models it passed over, instead of only the position", () => {
  expect(chosenReviewerLine({ slot: reviewSlots[0], model: "opencode-go/kimi-k2", position: 2, passed: [{ model: "openai/gpt-5.5", reason: "openai-main 0% left, floor 10%" }] }))
    .toBe("orc: review 1 (other family) runs on opencode-go/kimi-k2, entry 2 of its list, after passing over openai/gpt-5.5 (openai-main 0% left, floor 10%)")
})

describe("a reviewer model's room", () => {
  const config = {
    file: "config.json",
    providers: [
      { id: "openai", credential: "pi-login", nono: { upstream: "https://api.example.invalid" } },
      { id: "anthropic", credential: "pi-login" },
      { id: "claude-bridge", credential: "package", packages: ["npm:pi-claude"] }
    ]
  } as const
  const always: ProviderRoom = { kind: "room" }
  const reading = () => always

  test("is no room for a model whose provider is not listed, instead of running it", () => {
    expect(modelRoom(config, "none", reading)("acme/coder")).toEqual({ kind: "no-room", reason: "switched off, as config.json lists no provider acme" })
  })

  test("reads quota for a listed provider outside the sandbox, whatever its credential", () => {
    expect(modelRoom(config, "none", reading)("claude-bridge/claude-opus-5-5")).toEqual(always)
  })

  test("inside nono, reads quota only for a Pi login with a nono entry, instead of starting a reviewer the sandbox cannot carry", () => {
    const roomOf = modelRoom(config, "nono", reading)
    expect(roomOf("openai/gpt-5.5")).toEqual(always)
    expect(roomOf("anthropic/claude-opus-5-5")).toEqual({ kind: "no-room", reason: "the nono sandbox needs a nono entry, and anthropic has none" })
    expect(roomOf("claude-bridge/claude-opus-5-5")).toEqual({ kind: "no-room", reason: "the nono sandbox carries only a Pi login, and claude-bridge is a package provider" })
  })
})

describe("preparing a run whose reviewer map no sandbox model can serve", () => {
  const providers = [
    { id: "openai", credential: "pi-login", nono: { upstream: "https://api.example.invalid" } },
    { id: "anthropic", credential: "pi-login" }
  ] as const
  const reviewers: ReviewerMap = { default: { otherFamily: ["openai/gpt-5.5"], sameFamily: ["author"] } }
  const unpinned = { implementerModel: "anthropic/claude-opus-5-5", fixerModel: "anthropic/claude-opus-5-5", implementerThinking: undefined, fixerThinking: undefined }
  const prepared = (sandbox: "none" | "nono") =>
    Effect.runPromise(Effect.result(prepareRoles(
      { projectDir: "/unused/project", orcHome: "/unused/home", agentsDir: undefined },
      { file: "config.json", providers, reviewers },
      "orc", sandbox, unpinned, undefined
    ).pipe(Effect.provide(BunServices.layer))))

  test("refuses before any work and names review 2 when its only model cannot start in nono, instead of waiting for quota", async () => {
    const result = await prepared("nono")
    expect(Result.isFailure(result) ? result.failure.message : "prepared").toBe(
      "orc: review 2 (same family) of the change anthropic/claude-opus-5-5 wrote has no model left: anthropic/claude-opus-5-5 (the nono sandbox needs a nono entry, and anthropic has none). "
        + "No quota lets this run start any of them, so orc refuses the run before any work"
    )
  })

  test("prepares the same map outside the sandbox, instead of refusing a run that can start both reviews", async () => {
    const result = await prepared("none")
    expect(Result.isSuccess(result) ? result.success.reviewer?.kind : "refused").toBe("map")
  })
})

describe("room on the reviewer's default credential", () => {
  const accounts: ReadonlyArray<Account> = [
    { name: "claude-a", kind: "claude-config", configDirs: { studio: "/accounts/claude-a" } },
    { name: "claude-b", kind: "claude-config", configDirs: { studio: "/accounts/claude-b" } },
    { name: "openai-main", provider: "openai", kind: "token-file", tokenFile: "/tokens/openai-main" },
    { name: "openai-spare", provider: "openai", kind: "token-file", tokenFile: "/tokens/openai-spare" },
    { name: "opencode-main", provider: "opencode-go", kind: "none" }
  ]
  const quota = { provider: "anthropic", accounts }
  const reading = (percents: Readonly<Record<string, number>>): QuotaReading => ({
    kind: "read",
    floorPercent: 10,
    pick: null,
    accounts: accounts.map((account) => ({ account: account.name, kind: "usable" as const, remainingPercent: percents[account.name] ?? 50 }))
  })
  const claudeA: ReviewerCredential = { provider: "anthropic", credential: { kind: "claude-config", configDir: "/accounts/claude-a" } }
  const openaiMain: ReviewerCredential = { provider: "openai", credential: { kind: "token-file", tokenFile: "/tokens/openai-main", origin: "config.json" } }

  test("rejects picking a model whose default credential has no room while another of its accounts has room, instead of counting that account", async () => {
    const defaultOnly: ReviewerMap = { default: { otherFamily: ["anthropic/claude-opus-5-5", "openai/gpt-5.5"], sameFamily: ["author"] } }
    const credentials: Readonly<Partial<Record<string, ReviewerCredential>>> = { anthropic: claudeA, openai: openaiMain }
    const roomOf = (model: string) => {
      const credential = credentials[providerOfModel(model)]
      return credential === undefined ? noRoom : roomOnCredential(reading({ "claude-a": 3, "claude-b": 80 }), quota, credential)
    }
    const pick = await Effect.runPromise(pickReviewer(defaultOnly, alone("opencode-go/kimi-k2"), reviewSlots[0], roomOf))
    expect(pick.model).toBe("openai/gpt-5.5")
    expect(pick.passed).toEqual([{ model: "anthropic/claude-opus-5-5", reason: "claude-a 3% left, floor 10%" }])
  })

  test("reads the token-file account that holds the provider's default token file, instead of its spare", () => {
    expect(roomOnCredential(reading({ "openai-main": 5, "openai-spare": 90 }), quota, openaiMain)).toEqual({ kind: "no-room", reason: "openai-main 5% left, floor 10%" })
    expect(roomOnCredential(reading({ "openai-main": 40, "openai-spare": 0 }), quota, openaiMain)).toEqual({ kind: "room" })
  })

  test("a default credential no quota account holds is no room, instead of borrowing another account's room", () => {
    const elsewhere: ReviewerCredential = { provider: "anthropic", credential: { kind: "claude-config", configDir: "/accounts/claude-c" } }
    expect(roomOnCredential(reading({}), quota, elsewhere)).toEqual({ kind: "no-room", reason: "no quota account on anthropic holds its default Claude config folder /accounts/claude-c" })
  })

  test("a provider with no credential to match counts its one account, and refuses to guess among several", () => {
    expect(roomOnCredential(reading({}), quota, { provider: "opencode-go", credential: { kind: "only-account" } })).toEqual({ kind: "room" })
    expect(roomOnCredential(reading({}), quota, { provider: "anthropic", credential: { kind: "only-account" } }).kind).toBe("no-room")
  })

  test("an unread quota is no room rather than room", () => {
    expect(roomOnCredential({ kind: "unread", cause: "timeout", reason: "the quota command timed out" }, quota, openaiMain).kind).toBe("no-room")
  })
})

describe("a reviewer's default credential", () => {
  test("is the token file its provider names, or the one its variable names, instead of none", () => {
    expect(defaultCredentialOf({ id: "openai", credential: "token-file", tokenFile: { path: "/tokens/openai" } }, {}, "config.json"))
      .toEqual({ kind: "token-file", tokenFile: "/tokens/openai", origin: "config.json" })
    expect(defaultCredentialOf({ id: "openai", credential: "token-file", tokenFile: { env: "OPENAI_TOKEN_FILE" } }, { OPENAI_TOKEN_FILE: "/tokens/env" }, "config.json"))
      .toEqual({ kind: "token-file", tokenFile: "/tokens/env", origin: "the variable OPENAI_TOKEN_FILE" })
  })

  test("is the Claude config folder a package provider's env names, and no folder without one", () => {
    expect(defaultCredentialOf({ id: "anthropic", credential: "package", packages: ["npm:pi-claude"], env: { CLAUDE_CONFIG_DIR: "/accounts/claude-a" } }, {}, "config.json"))
      .toEqual({ kind: "claude-config", configDir: "/accounts/claude-a" })
    expect(defaultCredentialOf({ id: "anthropic", credential: "package", packages: ["npm:pi-claude"] }, {}, "config.json")).toEqual({ kind: "only-account" })
  })
})

describe("the reviewers config", () => {
  const readWith = async (config: unknown) => {
    const home = await mkdtemp(join(tmpdir(), "orc-reviewers-"))
    try {
      await writeFile(join(home, "config.json"), JSON.stringify(config))
      return await Effect.runPromiseExit(readOrcConfig(home).pipe(Effect.provide(BunServices.layer)))
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  }
  const providers = [{ id: "anthropic", credential: "pi-login" }, { id: "openai", credential: "pi-login" }]

  test.each([{}, { review: {} }])("an omitted round limit defaults to two rather than remaining unset: %j", async (settings) => {
    const exit = await readWith({ providers, ...settings })
    expect(Exit.isSuccess(exit) ? exit.value : null).toMatchObject({ review: { maxFixRounds: 2 } })
  })

  test.each([1, 3])("keeps the configured round limit %s rather than replacing it with two", async (maxFixRounds) => {
    const exit = await readWith({ providers, review: { maxFixRounds } })
    expect(Exit.isSuccess(exit) ? exit.value : null).toMatchObject({ review: { maxFixRounds } })
  })

  test.each([0, -1, 1.5, "2", null])("refuses an invalid round limit rather than running an unbounded loop: %j", async (maxFixRounds) => {
    expect(Exit.isFailure(await readWith({ providers, review: { maxFixRounds } }))).toBe(true)
  })

  test("reads a map with a default entry and keeps each list in its written order", async () => {
    const reviewers = { "openai/gpt-5.5": { otherFamily: ["anthropic/claude-opus-5-5"], sameFamily: ["openai/gpt-5.5", "author"] }, default: { otherFamily: ["openai/gpt-5.5"], sameFamily: ["author"] } }
    const exit = await readWith({ providers, reviewers })
    expect(Exit.isSuccess(exit) ? exit.value.reviewers : null).toEqual(reviewers)
  })

  test.each([
    ["no default entry", { "openai/gpt-5.5": { otherFamily: ["anthropic/claude-opus-5-5"], sameFamily: ["author"] } }],
    ["an empty list", { default: { otherFamily: [], sameFamily: ["author"] } }],
    ["a model twice in one list", { default: { otherFamily: ["openai/gpt-5.5", "openai/gpt-5.5"], sameFamily: ["author"] } }],
    ["a third list", { default: { otherFamily: ["openai/gpt-5.5"], sameFamily: ["author"], thirdFamily: ["openai/gpt-5.5"] } }],
    ["a key that is no model", { Writer: { otherFamily: ["openai/gpt-5.5"], sameFamily: ["author"] }, default: { otherFamily: ["openai/gpt-5.5"], sameFamily: ["author"] } }],
    ["a reviewer that is no model", { default: { otherFamily: ["gpt-5.5"], sameFamily: ["author"] } }]
  ])("refuses a map with %s, instead of guessing", async (_case, reviewers) => {
    expect(Exit.isFailure(await readWith({ providers, reviewers }))).toBe(true)
  })
})

test("the shipped reviewers JSON schema is the one the config schema generates, instead of a copy that drifts", async () => {
  const shipped: unknown = await Bun.file(join(import.meta.dir, "../../packages/run/schemas/reviewers.schema.json")).json()
  expect(shipped).toEqual(reviewerMapJsonSchema())
})
