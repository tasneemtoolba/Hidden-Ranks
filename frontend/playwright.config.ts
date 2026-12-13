import { defineConfig } from "@playwright/test";

// Local end-to-end game: needs `npm run node:local` (repo root) running on :8545.
// The dev server (local mode) is started automatically.
export default defineConfig({
  testDir: "e2e",
  timeout: 180_000,
  expect: { timeout: 30_000 },
  use: { baseURL: "http://localhost:5173", trace: "retain-on-failure" },
  webServer: {
    command: "npm run dev:local -- --port 5173 --strictPort",
    url: "http://localhost:5173",
    reuseExistingServer: true,
  },
});
