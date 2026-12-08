import { unusedSymbols } from "@avi2dg/mantis/knip";
import type { KnipConfig } from "knip";
import appTypeScript from "./packages/herdr-app/tsconfig.json" with { type: "json" };

const rootEntry = [
  "docs/map/client.ts",
  "scripts/docs-commands.ts",
  "scripts/lint-all.ts",
  "scripts/lint-repo.ts",
  "scripts/check-shell.ts",
  "scripts/check-static.ts",
  "tests/fixtures/situations/herdr/marker.ts",
  "tests/fixtures/situations/herdr/fake-chat.ts",
  "tests/fixtures/situations/herdr/case-driver.ts",
  "tests/fixtures/situations/herdr/linux-frame.ts",
  "tests/fixtures/qase/preload.ts",
  "tests/e2e/herdr-app/publish-qase.ts",
  "tests/e2e/review-extraction/compare.ts",
  "tests/fixtures/situations/herdr/native-frame.ts",
  "tests/fixtures/situations/read-clock.ts",
  "tests/fixtures/situations/herdr/settings-reader.ts",
];

const appHostPaths = Object.fromEntries(
  Object.entries(appTypeScript.compilerOptions.paths).map(([name, files]) => [
    name,
    files.map((file) => `packages/herdr-app/${file}`),
  ]),
);

export default {
  include: ["files", ...unusedSymbols.include],
  workspaces: {
    ".": {
      entry: [...rootEntry, "tests/**/*.test.ts", "dependency-cruiser.config.ts", "checks.config.ts"],
      paths: appHostPaths,
      ignoreBinaries: ["flock"],
      ignoreDependencies: [/^@stryker-mutator\/\*$/, "@stryker-mutator/bun-runner"],
    },
    "packages/review": { entry: ["src/entities/review-agent/index.ts", "scripts/compile.ts", "scripts/fixtures/scripted-launch.ts"] },
    "packages/run": { entry: ["scripts/launch.ts", "scripts/build-heavy-standin.ts", "scripts/bundle.ts", "scripts/patch-knip-jiti.ts", "scripts/sync-run-version.ts"] },
  },
  ignoreIssues: {
    "packages/run/src/features/chat/chat-tools.ts": ["exports"],
  },
} satisfies KnipConfig;
