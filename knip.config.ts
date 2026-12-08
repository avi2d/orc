import { unusedSymbols } from "@avi2dg/mantis/knip";
import type { KnipConfig } from "knip";

const rootEntry = [
  "packages/run/src/bin.ts",
  "packages/schema/src/index.ts",
  "packages/ui/src/index.ts",
  "packages/quota/src/index.ts",
  "packages/session-quota/src/index.ts",
  "packages/session-quota/src/capture-bin.ts",
  "packages/resources/src/index.ts",
  "packages/queues/src/index.ts",
  "packages/alerts/src/index.ts",
  "packages/tasks/src/index.ts",
  "packages/dashboard/src/index.ts",
  "packages/cli/src/index.ts",
  "packages/cli/src/bin.ts",
  "docs/.vitepress/config.ts",
  "docs/.vitepress/theme/index.ts",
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

export default {
  include: ["files", ...unusedSymbols.include],
  workspaces: {
    ".": { entry: [...rootEntry, "tests/**/*.test.ts", "dependency-cruiser.config.ts", "checks.config.ts"] },
    "packages/review": { entry: ["src/entities/review-agent/index.ts", "scripts/compile.ts", "scripts/fixtures/scripted-launch.ts"] },
    "packages/run": { entry: ["scripts/launch.ts", "scripts/build-heavy-standin.ts", "scripts/bundle.ts", "scripts/patch-knip-jiti.ts", "scripts/sync-run-version.ts"] },
  },
  ignoreIssues: {
    "packages/run/src/features/chat/chat-tools.ts": ["exports"],
  },
} satisfies KnipConfig;
