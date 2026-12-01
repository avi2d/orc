import { Effect, type FileSystem, JsonSchema, Schema } from "effect"
import { AbsolutePath, ConfigError, decodeJsonText, duplicateOf, readJsonFileIfPresent } from "./json-file"

export const ProviderId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._-]*$/))

const EnvVarName = Schema.String.check(Schema.isPattern(/^[A-Za-z_][A-Za-z0-9_]*$/))

export const ModelRef = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._-]*\/\S+$/))

const HeaderToken = Schema.String.check(Schema.makeFilter((value) => /^[A-Za-z0-9!#$%&'*+\-.^_`|~]+$/.test(value)))

const CredentialFormat = Schema.String.check(Schema.makeFilter((value) => value.length > 0 && value.indexOf("{}") !== -1 && value.indexOf("{}") === value.lastIndexOf("{}")))

const NonoEntry = Schema.Struct({
  upstream: Schema.String.check(Schema.isPattern(/^https:\/\/\S+$/)),
  injectHeader: Schema.optionalKey(HeaderToken),
  credentialFormat: Schema.optionalKey(CredentialFormat)
})

const LoginProvider = Schema.Struct({
  id: ProviderId,
  credential: Schema.Literal("pi-login"),
  nono: Schema.optional(NonoEntry)
})
export type LoginProvider = typeof LoginProvider.Type

const TokenFileLocation = Schema.Union([
  Schema.Struct({ env: EnvVarName }),
  Schema.Struct({ path: AbsolutePath })
])
export type TokenFileLocation = typeof TokenFileLocation.Type

// The nono sandbox captures a key only through a Pi login, so a token-file provider has no nono entry to name.
const TokenFileProvider = Schema.Struct({
  id: ProviderId,
  credential: Schema.Literal("token-file"),
  tokenFile: TokenFileLocation
})
export type TokenFileProvider = typeof TokenFileProvider.Type

// Pi resolves a relative local path against the settings file, which here sits in the run's own Pi folder.
const PiPackageSource = Schema.String.check(Schema.isPattern(/^(?:\/\S(?:.*\S)?|(?:npm:|git:|https?:\/\/|ssh:\/\/)\S+)$/))

const PackageProvider = Schema.Struct({
  id: ProviderId,
  credential: Schema.Literal("package"),
  packages: Schema.NonEmptyArray(PiPackageSource),
  env: Schema.optionalKey(Schema.Record(EnvVarName, Schema.String))
})
export type PackageProvider = typeof PackageProvider.Type

const Provider = Schema.Union([LoginProvider, TokenFileProvider, PackageProvider])
export type Provider = typeof Provider.Type

const HeavyConfig = Schema.Struct({
  group: Schema.optional(Schema.String.check(Schema.isNonEmpty())),
  commands: Schema.optional(Schema.Array(Schema.String.check(Schema.isNonEmpty()))),
  limit: Schema.optional(Schema.Literals(["auto", "none"])),
  through: Schema.optional(Schema.NonEmptyArray(Schema.String.check(Schema.isNonEmpty())))
})
export type HeavyConfig = typeof HeavyConfig.Type

const UpdateConfig = Schema.Struct({
  command: Schema.optional(Schema.NonEmptyArray(Schema.String.check(Schema.isNonEmpty())))
})

const reviewerModelPattern = "^[a-z0-9-]+/[a-z0-9.-]+$"

const ReviewerModelId = Schema.String.check(Schema.isPattern(new RegExp(reviewerModelPattern), {
  toJsonSchema: () => [{ pattern: reviewerModelPattern }, true]
})).annotate({ identifier: "modelId", description: "provider/model, as in the providers list" })

export const authorReviewer = "author"

const ReviewerName = Schema.Union([
  ReviewerModelId,
  Schema.Literal(authorReviewer).annotate({ description: "the model that wrote the change, in a new reviewer session" })
]).annotate({ identifier: "reviewer" })
export type ReviewerName = typeof ReviewerName.Type

const ReviewerList = Schema.Array(ReviewerName).check(Schema.isMinLength(1), Schema.isUnique()).annotate({
  identifier: "list",
  description: "Tried in order; a model out of quota or switched off is skipped"
})

const ReviewPlan = Schema.Struct({
  otherFamily: ReviewerList.annotateKey({ description: "Review 1: models from a family other than the writer's" }),
  sameFamily: ReviewerList.annotateKey({ description: "Review 2: models from the writer's family, may be the writer's own model" })
}).annotate({ identifier: "plan" })

export const ReviewerMap = Schema.StructWithRest(Schema.Struct({ default: ReviewPlan }), [Schema.Record(ReviewerModelId, ReviewPlan)]).annotate({
  title: "Orc reviewers",
  description: "Key: the model that wrote the change. Each change gets two reviews, each in its own reviewer session."
})
export type ReviewerMap = typeof ReviewerMap.Type

export const reviewerMapJsonSchema = (): JsonSchema.JsonSchema => {
  const document = Schema.toJsonSchemaDocument(ReviewerMap, { onExcessProperty: "error" })
  return { $schema: JsonSchema.META_SCHEMA_URI_DRAFT_2020_12, ...document.schema, $defs: document.definitions }
}

// The old chain names no review-2 list, so reading it as the map would invent a review the person never chose.
const ReviewerChain = Schema.Array(Schema.Unknown)
const isReviewerChain = Schema.is(ReviewerChain)

const ReviewConfig = Schema.Struct({
  maxFixRounds: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).pipe(Schema.withDecodingDefaultKey(Effect.succeed(2)))
})

const OrcConfigFile = Schema.Struct({
  providers: Schema.Array(Provider),
  reviewers: Schema.optional(Schema.Union([ReviewerChain, ReviewerMap])),
  review: ReviewConfig.pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
  heavy: Schema.optional(HeavyConfig),
  update: Schema.optional(UpdateConfig),
  models: Schema.optional(Schema.Struct({
    implementer: Schema.optional(ModelRef),
    fixer: Schema.optional(ModelRef),
    orchestrator: Schema.optional(ModelRef),
    decider: Schema.optional(ModelRef),
    planner: Schema.optional(ModelRef)
  }))
})
type OrcConfigFile = typeof OrcConfigFile.Type

export interface OrcConfig extends Omit<OrcConfigFile, "reviewers"> {
  readonly reviewers?: ReviewerMap | undefined
  readonly file: string
}

const orcConfigFile = (orcHome: string): string => orcHome + "/config.json"

const reviewerChainProblem = "reviewers is a list, which Orc no longer reads; make it a map from the model that wrote the change to its otherFamily and sameFamily lists, with a default entry, as docs/run/configuring-providers.md shows"

const strict = { onExcessProperty: "error" } as const

const checkedOrcConfig = (file: string, { reviewers, ...read }: OrcConfigFile): Effect.Effect<OrcConfig, ConfigError> => {
  const duplicate = duplicateOf(read.providers.map((provider) => provider.id))
  if (duplicate !== null) {
    return Effect.fail(new ConfigError({ file, detail: "the provider " + duplicate + " is named twice" }))
  }
  if (isReviewerChain(reviewers)) {
    return Effect.fail(new ConfigError({ file, detail: reviewerChainProblem }))
  }
  return Effect.succeed({ ...read, reviewers, file })
}

export const parseOrcConfig = (file: string, text: string): Effect.Effect<OrcConfig, ConfigError> =>
  decodeJsonText(file, text, OrcConfigFile, strict).pipe(Effect.flatMap((read) => checkedOrcConfig(file, read)))

export const readOrcConfig = (orcHome: string): Effect.Effect<OrcConfig, ConfigError, FileSystem.FileSystem> => {
  const file = orcConfigFile(orcHome)
  return readJsonFileIfPresent(file, OrcConfigFile, strict).pipe(
    Effect.flatMap((config) => config === null ? Schema.decodeUnknownEffect(OrcConfigFile)({ providers: [] }).pipe(Effect.orDie) : Effect.succeed(config)),
    Effect.flatMap((read) => checkedOrcConfig(file, read))
  )
}
