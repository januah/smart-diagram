import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    // Integration suites share one live Postgres; run files serially to avoid
    // cross-suite truncation races. Vitest 5 removed poolOptions.singleFork —
    // maxWorkers: 1 is the equivalent (one worker, files run in order).
    maxWorkers: 1,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    env: {
      // The settings store persists to a JSON file; keep the test suite off the
      // developer's live settings.json instead of leaving probe-gate values
      // (e.g. activeModel "gated-model") behind in the running API.
      SETTINGS_FILE: "tests/.tmp-settings.json",
    },
  },
});