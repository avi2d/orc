import { defineConfig } from "@avi2dg/mantis/oxlint";
import type { OxlintConfig, OxlintOverride } from "oxlint";
import { sourceLimits } from "./scripts/source-limits.ts";

const sources = ["**/*.ts", "**/*.tsx", "**/*.mts", "**/*.cts"];
const tests = ["tests/**", "**/*.test.ts", "**/*.test.tsx"];
const plugins = ["typescript", "oxc", "eslint", "import"] satisfies OxlintConfig["plugins"];
const testLimits = { ...sourceLimits, "max-lines": 600, "max-lines-per-function": "off", "max-statements": 50 } as const;

type Limits = Readonly<Record<keyof typeof sourceLimits, number | "off">>;

function sizeBudget(files: readonly string[], limits: Limits, excludeFiles: readonly string[] = []): OxlintOverride {
  const rules = Object.fromEntries(Object.entries(limits).map(([rule, max]) => {
    const setting: NonNullable<OxlintOverride["rules"]>[string] =
      max === "off" ? "off" : ["error", rule.startsWith("max-lines") ? { max, skipBlankLines: false, skipComments: false } : { max }];
    return [rule, setting];
  }));
  return { files: [...files], excludeFiles: [...excludeFiles], rules };
}

export default defineConfig({
  plugins,
  categories: { correctness: "error", suspicious: "error" },
  options: { typeAware: true },
  rules: {
    "typescript/no-explicit-any": "error",
    "typescript/ban-ts-comment": ["error", { "ts-expect-error": true }],
    "typescript/no-inferrable-types": "error",
    "typescript/explicit-module-boundary-types": "error",
    "typescript/switch-exhaustiveness-check": "error",
    "typescript/prefer-readonly": "error",
    "typescript/no-unnecessary-condition": ["error", { allowConstantLoopConditions: true }],
    "typescript/no-unnecessary-type-parameters": "error",
    "typescript/use-unknown-in-catch-callback-variable": "error",
    "eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", ignoreRestSiblings: true }],
    "typescript/no-unsafe-type-assertion": "error",
    "typescript/no-non-null-assertion": "error",
    "typescript/no-deprecated": "error",
    "typescript/consistent-return": "off",
    "oxc/no-accumulating-spread": "error",
  },
  overrides: [
    {
      files: [...sources, "**/*.vue", "**/*.astro", "**/*.js", "**/*.mjs", "**/*.cjs", "**/*.jsx"],
      rules: { "effect-channel/no-error-channel-escape": "error", "data-shape/no-reduce-accumulator-copy": "error" },
    },
    {
      files: ["**/*.ts", "**/*.tsx"],
      rules: { "data-shape/readonly-collection-param": "error", "data-shape/schema-twin": "error" },
    },
    { files: tests, rules: { "data-shape/no-shell-in-strings": "off", "bun-test/require-assertion": "error" } },
    {
      files: ["**/*.ts", "**/*.tsx"],
      excludeFiles: ["tests/**"],
      rules: {
        "typescript/no-unsafe-assignment": "error",
        "typescript/no-unsafe-member-access": "error",
        "typescript/no-unsafe-argument": "error",
        "typescript/no-unsafe-return": "error",
        "typescript/no-unsafe-call": "error",
      },
    },
    { files: ["**/*.astro"], rules: { "readability/thin-astro": "error", "import/no-unassigned-import": "off" } },
    sizeBudget(sources, sourceLimits, tests),
    sizeBudget(tests, testLimits),
    {
      files: sources,
      excludeFiles: [
        ...tests,
        // tsgo's include skips a hidden directory, so oxlint cannot scope Effect to this path alone.
        "docs/.vitepress/**",
        // Effect does not load in the Herdr App.
        "packages/herdr-app/**",
        // These files run before Orc or the stand-in parses its first argument.
        "packages/run/scripts/launch.ts",
        "packages/run/src/entities/agent/orc-ask-extension.ts",
        "packages/run/src/entities/heavy-queue/heavy-process-tree.ts",
        "packages/run/src/entities/heavy-queue/heavy-runner-entry.ts",
        "packages/run/src/entities/heavy-queue/heavy-pueue-task.ts",
        "packages/run/src/entities/heavy-queue/heavy-standin-exec.ts",
        "packages/run/src/entities/heavy-queue/heavy-standin-helper.ts",
        "packages/run/src/entities/heavy-queue/heavy-standin-main.ts",
        "packages/run/src/entities/heavy-queue/heavy-standin-runtime.ts",
      ],
      plugins: [...plugins, "node", "promise", "unicorn"],
      rules: {
        "node/no-sync": "error",
        "oxc/no-async-await": "error",
        "promise/avoid-new": "error",
        "unicorn/no-process-exit": "error",
        "effect-channel/no-throw": "error",
        "effect-channel/no-try-catch": "error",
      },
    },
    sizeBudget(["**/*.vue"], sourceLimits),
    { files: ["docs/.vitepress/theme/index.ts", "docs/map/MapFlow.vue"], rules: { "import/no-unassigned-import": "off" } },
    {
      files: ["packages/herdr-app/app-types/**/*.d.ts"],
      rules: {
        "typescript/no-explicit-any": "off",
        "max-lines": "off",
        "max-lines-per-function": "off",
        "max-statements": "off",
        "readability/cognitive-complexity": "off",
        "max-depth": "off",
      },
    },
  ],
});
