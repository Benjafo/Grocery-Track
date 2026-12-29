import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // Creates and migrates the test database once before any test file runs.
    globalSetup: ["./test/globalSetup.ts"],
    // Test files share one database and empty it between tests, so they run one at a time.
    fileParallelism: false,
  },
});
