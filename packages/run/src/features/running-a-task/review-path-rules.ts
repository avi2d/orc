import { type PathRule, readReviewConfig as readReviewSection } from "@avi2dg/orc-schema"
import { Effect } from "effect"
import { runGit } from "../../shared/process/index"
import { OrcRunError } from "../../shared/lib/index"
import { readFailure } from "../../shared/config/index"
import type { HistoryRun } from "./run-record"

export type { PathRule }

const configFile = ".no-mistakes.yaml"

const readReviewConfig = (yamlText: string, source: string) =>
  readReviewSection(yamlText).pipe(
    Effect.mapError((error) =>
      new OrcRunError({
        message: error.stage === "yaml"
          ? "orc: " + source + " is no YAML orc can read"
          : "orc: " + source + " holds review config orc cannot read: " + error.detail
      })
    )
  )

const rulesForChangedFiles = (rules: ReadonlyArray<PathRule>, changedFiles: ReadonlyArray<string>): ReadonlyArray<PathRule> =>
  rules.filter((rule) => {
    const glob = new Bun.Glob(rule.path)
    return changedFiles.some((file) => glob.match(file))
  })

export const pathRulesSection = (rules: ReadonlyArray<PathRule>): string =>
  rules.length === 0
    ? ""
    : [
      "",
      "The project's path rules follow, each for the changed files its glob matches.",
      "Apply each rule to those files, and name the rule's glob in the description of each finding it raises.",
      ...rules.flatMap((rule) => ["", "Rule for " + rule.path + ":", rule.instructions.trim()])
    ].join("\n")

const readChangedFiles = (
  run: Pick<HistoryRun, "spawner" | "git" | "projectDir" | "branch">
): Effect.Effect<ReadonlyArray<string>, OrcRunError> =>
  Effect.gen(function*() {
    const listed = yield* runGit(run.spawner, run.git, ["diff", "--name-only", "-z", "--no-renames", "HEAD..." + run.branch, "--"], run.projectDir)
    if (listed.exitCode !== 0) {
      return yield* new OrcRunError({ message: "orc cannot list the branch's changed files: " + listed.stderr.trim() })
    }
    return listed.stdout.split("\0").filter((line) => line !== "")
  })

export const projectPathRules = (
  run: Pick<HistoryRun, "fs" | "path" | "spawner" | "git" | "projectDir" | "worktreeDir" | "branch">
): Effect.Effect<ReadonlyArray<PathRule>, OrcRunError> =>
  Effect.gen(function*() {
    const text = yield* run.fs.readFileString(run.path.join(run.worktreeDir, configFile)).pipe(
      Effect.mapError((cause) => new OrcRunError({ message: "orc: cannot read the review path rules in " + configFile + ": " + readFailure(cause) }))
    )
    const review = yield* readReviewConfig(text, configFile)
    const rules = review?.path_instructions ?? []
    return rules.length === 0 ? [] : rulesForChangedFiles(rules, yield* readChangedFiles(run))
  })
