import { Data, Effect, Schema } from "effect";

const PathRule = Schema.Struct({ path: Schema.String, instructions: Schema.String });
export type PathRule = typeof PathRule.Type;

const ReviewConfig = Schema.Struct({
  review: Schema.optional(Schema.NullOr(Schema.Struct({
    path_instructions: Schema.optional(Schema.NullOr(Schema.Array(PathRule))),
  }))),
});
const decodeReviewConfig = Schema.decodeUnknownEffect(ReviewConfig);

export class ReviewConfigRefused extends Data.TaggedError("ReviewConfigRefused")<{
  readonly stage: "yaml" | "config";
  readonly detail: string;
}> {}

// The review section of a .no-mistakes.yaml text, with malformed YAML told apart from a section that does not decode.
export const readReviewConfig = (yamlText: string): Effect.Effect<(typeof ReviewConfig.Type)["review"], ReviewConfigRefused> =>
  Effect.gen(function* () {
    const parsed: unknown = yield* Effect.try({
      try: () => Bun.YAML.parse(yamlText),
      catch: () => new ReviewConfigRefused({ stage: "yaml", detail: "it is not YAML." }),
    });
    const config = yield* decodeReviewConfig(parsed).pipe(
      Effect.mapError((error) => new ReviewConfigRefused({ stage: "config", detail: error.message })),
    );
    return config.review;
  });
