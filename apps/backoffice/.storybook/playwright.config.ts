import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.e2e.ts",
  workers: 1,
  fullyParallel: false,
  outputDir: "../test-results-catalog",
  use: { baseURL: "http://127.0.0.1:6006", browserName: "chromium", trace: "retain-on-failure" },
  webServer: {
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    command:
      "node node_modules/vite/bin/vite.js preview --config .storybook/vite.config.ts --outDir .storybook-static --host 127.0.0.1 --port 6006 --strictPort",
    url: "http://127.0.0.1:6006",
    reuseExistingServer: false,
  },
});
