import { defineConfig, devices } from "@playwright/test";

// Run through e2e/run.sh, which boots the server the specs talk to.
export default defineConfig({
  testDir: "e2e",
  timeout: 90_000,
  expect: { timeout: 10_000 },
  workers: 1,
  reporter: [["list"]],
  outputDir: "e2e/.results",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: process.env.ONEOFF_URL ?? "http://localhost:18080",
  },
});
