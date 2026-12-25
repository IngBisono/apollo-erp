import { defineConfig } from "@playwright/test";

const port = Number(process.env.APOLLO_LAB_UI_PORT ?? 4173);
// One process unless asked for more: the laboratory shares this suite and its server.
const workers = Number(process.env.APOLLO_E2E_WORKERS ?? 1);
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: workers > 1,
  workers,
  use: { baseURL: `http://127.0.0.1:${port}`, browserName: "chromium", trace: "retain-on-failure" },
  webServer: {
    command: `npm run preview -- --port ${port}`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
  },
});
